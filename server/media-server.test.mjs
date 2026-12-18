import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, rmdir, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createMediaServer } from './media-server.mjs';
import { parseMediaName } from './media-utils.mjs';
import { extractTags, repairMojibake } from './transcoder.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const host = '127.0.0.1';
const key = 'test-admin-key';
const auth = { 'X-Admin-Key': key };
const sample = Buffer.from(Array.from({ length: 64 }, (_, i) => i));

async function fixture(t, options = {}) {
  const dir = await mkdtemp(path.join(here, '.media-test-'));
  const dataFile = path.join(dir, '.catalog.json');
  const cacheDir = path.join(dir, '.cache');
  let server;
  let origin;

  function stop() {
    if (!server?.listening) return;
    return new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  }

  t.after(async () => {
    await stop();
    assert.equal(path.dirname(dir), path.resolve(here));
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });

  async function restart() {
    await stop();
    server = await createMediaServer({
      HOST: host, PORT: 0, MEDIA_DIR: dir, DATA_FILE: dataFile,
      CACHE_DIR: cacheDir, CONNECTORS_FILE: path.join(dir, '.connectors.json'),
      FFMPEG_PATH: false, FFPROBE_PATH: false, USE_X_ACCEL: '0',
      ADMIN_KEY: key, API_PREFIX: '/media-api', MAX_UPLOAD_MB: 1,
      ...options,
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.start(resolve);
    });
    origin = `http://${host}:${server.address().port}`;
  }

  await restart();
  const request = (route, init) => fetch(`${origin}/api${route}`, init);
  async function json(route, expected = 200, init) {
    const response = await request(route, init);
    const result = await response.json();
    assert.equal(response.status, expected, `${route} returned ${JSON.stringify(result)}`);
    assert.equal(result.ok, expected < 400);
    return result;
  }
  return { dir, dataFile, cacheDir, request, json, restart, origin };
}

function admin(method, body) {
  return { method, headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

async function* chunks(...parts) {
  for (const part of parts) yield part;
}

function upload(filename, body, headers) {
  return {
    method: 'POST', duplex: 'half', body,
    headers: { ...auth, 'X-File-Name': encodeURIComponent(filename), ...headers },
  };
}

function musicFields({ title, artist, album }) {
  return { title, artist, album };
}

test('music filenames recognize track numbers, artist separators and trailing albums', () => {
  for (const [filename, title, artist, album] of [
    ['周杰伦 - 晴天.flac', '晴天', '周杰伦', ''],
    ['01. 周杰伦 - 叶惠美 - 晴天.flac', '晴天', '周杰伦', '叶惠美'],
    ['Artist - Song《Album》.mp3', 'Song', 'Artist', 'Album'],
    ['01 - Artist — Song [Album].ogg', 'Song', 'Artist', 'Album'],
    ['02_Artist – Song (Album).m4a', 'Song', 'Artist', 'Album'],
    ['[01] Artist - Song (Remix).mp3', 'Song (Remix)', 'Artist', ''],
    ['03. Just a Song.wav', 'Just a Song', '', ''],
  ]) {
    assert.deepEqual(parseMediaName(filename), { title, artist, album }, filename);
  }
  for (const label of ['Live', 'Remix', 'Instrumental', '伴奏', '无损', 'Hi-Res', 'FLAC', '320k', 'feat. Guest']) {
    const title = 'Song (' + label + ')';
    assert.deepEqual(parseMediaName('Artist - ' + title + '.mp3'), { title, artist: 'Artist', album: '' });
  }
});

test('cloud paths fill missing names without overriding filenames or using generic roots', () => {
  assert.deepEqual(parseMediaName('江南.flac', '/Music/林俊杰/江南/江南.flac'),
    { title: '江南', artist: '林俊杰', album: '江南' });
  assert.deepEqual(parseMediaName('01. 晴天.flac', '/Music/周杰伦/叶惠美/01. 晴天.flac'),
    { title: '晴天', artist: '周杰伦', album: '叶惠美' });
  assert.deepEqual(parseMediaName('Artist - Song.mp3', 'D:\\Music\\Various\\Record\\Artist - Song.mp3'),
    { title: 'Song', artist: 'Artist', album: 'Record' });
  for (const root of ['Music', 'AUDIO', 'media', 'downloads', '音乐', '网盘', '云盘', 'share', 'public']) {
    assert.deepEqual(parseMediaName('Song.mp3', '/' + root + '/' + root + '/Song.mp3'),
      { title: 'Song', artist: '', album: '' }, root);
  }
});

test('embedded tags use case-insensitive alias priority across stream and format metadata', () => {
  assert.deepEqual(musicFields(extractTags(
    { TITLE: ' Song ', Artist: 'Artist', ALBUM: 'Record' },
    { title: '   ', TIT2: 'Alt', TPE1: 'Alt', TALB: 'Alt' },
  )), { title: 'Song', artist: 'Artist', album: 'Record' });
  assert.deepEqual(musicFields(extractTags(
    { TrAcK: 'Fallback', ALBUM_TITLE: 'Fallback', composer: 'Fallback' },
    { TiT2: 'Title', TPE1: 'Artist', TALB: 'Record' },
  )), { title: 'Title', artist: 'Artist', album: 'Record' });
  const aliases = ['artist', 'TPE1', 'album_artist', 'ALBUMARTIST', 'TPE2', 'performer', 'AUTHOR', 'composer'];
  for (let i = 0; i < aliases.length; i++) {
    const tags = Object.fromEntries(aliases.slice(i).reverse().map(key => [key, key]));
    assert.equal(extractTags(tags, {}).artist, aliases[i]);
  }
  assert.equal(extractTags({}, { track: 'Non-numeric' }).title, 'Non-numeric');
  assert.equal(extractTags({ TRACK: 'Named' }, { track: '03/12' }).title, 'Named');
  for (const value of ['07', '07/12', '7 of 12']) assert.ok(!extractTags({ TRACK: value }, {}).title);
  assert.equal(extractTags({}, { album_title: 'Record' }).album, 'Record');
});

test('GB18030 repair restores Chinese tags and preserves intact or undecodable text', () => {
  const artist = Buffer.from('d6dcbddcc2d7', 'hex').toString('latin1');
  assert.equal(repairMojibake(artist), '周杰伦');
  assert.equal(extractTags({ TPE1: artist }, {}).artist, '周杰伦');
  assert.equal(repairMojibake(Buffer.from('8139ee39', 'hex').toString('latin1')), '㐀');
  for (const intact of ['ASCII', 'Björk', 'Édith Piaf', 'Beyoncé', 'Zoë', '晴天', '晴天 ' + artist, 'invalid\xff']) {
    assert.equal(repairMojibake(intact), intact);
  }
});

test('health and library scan visible media, merge seed metadata and order vault files first', async t => {
  const { dir, json } = await fixture(t);
  const demo = path.join(dir, 'teleop-demo.mp4');
  await writeFile(demo, sample);
  await utimes(demo, 1, 1);
  await Promise.all(['录音 1.flac', '.hidden.mp4', 'bad.exe', 'clip.mp4.part'].map(name =>
    writeFile(path.join(dir, name), 'abc')));

  const health = await json('/health');
  assert.equal(health.mediaDir, dir);
  assert.equal(health.vaultCount, 2);
  assert.equal(health.remoteCount, 2);
  assert.ok(health.uptimeSec >= 0);

  const { items, stats, categories } = await json('/library');
  assert.deepEqual(stats, { total: 4, vaultCount: 2, remoteCount: 2, totalVaultBytes: sample.length + 3 });
  assert.deepEqual(items.map(item => item.source), ['vault', 'vault', 'remote', 'remote']);
  const [audio, video] = items;
  assert.equal(audio.id, 'vault:录音 1.flac');
  assert.equal(audio.streamUrl, `/media-api/stream/${encodeURIComponent(audio.filename)}`);
  assert.equal(audio.mimeType, 'audio/flac');
  assert.equal(audio.kind, 'audio');
  assert.equal(video.id, 'vault:teleop-demo.mp4');
  assert.equal(video.title, 'VR 6DoF 机械臂遥操作实录');
  assert.equal(video.subtitle, '实机拍摄 · 1280×720 · C++ 高频位姿映射');
  assert.equal(video.category, '实拍');
  assert.equal(video.sizeBytes, sample.length);
  assert.equal(video.kind, 'video');
  assert.ok(categories.includes('实拍'));
  assert.ok(categories.includes('HLS 影院'));
  const mux = items.find(item => item.id === 'remote:mux-bbb');
  assert.equal(mux.streamUrl, 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8');
  assert.equal(mux.format, 'hls');
  assert.equal(mux.kind, 'video');
  const music = items.find(item => item.source === 'remote' && item.kind === 'audio');
  assert.match(music.streamUrl, /^https:\/\//);
  for (const item of items) {
    for (const field of [
      'id', 'source', 'filename', 'kind', 'format', 'title', 'artist', 'album', 'subtitle',
      'category', 'streamUrl', 'variants', 'hlsUrl', 'poster', 'waveform', 'hasLyrics', 'lyricsUrl',
      'duration', 'width', 'height', 'bitrateKbps', 'sampleRate', 'codec', 'sizeBytes', 'mimeType',
      'transcodeStatus', 'live', 'createdAt',
    ]) assert.ok(Object.hasOwn(item, field), item.id + ' missing ' + field);
  }
  assert.equal(audio.transcodeStatus, 'skipped');
  assert.equal(video.transcodeStatus, 'skipped');
  assert.equal(audio.variants.find(v => v.id === 'original').url, audio.streamUrl);
});

test('system status reports the 3 Mbps profile, library counts and disabled transcoder', async t => {
  const { dir, json } = await fixture(t);
  await writeFile(path.join(dir, 'track.mp3'), sample);
  const status = await json('/system/status');
  assert.equal(status.bandwidthProfile, '3Mbps ABR');
  assert.equal(status.ffmpegAvailable, false);
  assert.equal(status.useXAccel, false);
  assert.deepEqual(status.transcode, { active: 0, queued: 0, completed: 0, failed: 0 });
  assert.deepEqual(status.stats, { total: 3, audioCount: 2, videoCount: 1, vaultBytes: sample.length });
});

test('library compresses metadata and revalidates without downloading unchanged waveforms', async t => {
  const { request, dir } = await fixture(t);
  const first = await request('/library', { headers: { 'Accept-Encoding': 'gzip' } });
  assert.equal(first.headers.get('content-encoding'), 'gzip');
  assert.ok((await first.json()).ok);
  const tag = first.headers.get('etag');
  assert.ok(tag);
  const headers = { 'If-None-Match': tag, 'Accept-Encoding': 'gzip;q=0' };
  const unchanged = await request('/library', { headers });
  assert.equal(unchanged.status, 304);
  assert.equal(await unchanged.text(), '');
  await writeFile(path.join(dir, 'new.mp3'), sample);
  const changed = await request('/library', { headers });
  assert.equal(changed.status, 200);
  assert.equal(changed.headers.get('content-encoding'), null);
  assert.notEqual(changed.headers.get('etag'), tag);
  assert.equal((await changed.json()).stats.vaultCount, 1);
});

test('cached probes survive restart, edits preserve tags and a changed source invalidates its variants', async t => {
  const { dir, dataFile, cacheDir, json, request, restart, origin } = await fixture(t);
  const name = 'track.flac';
  const file = path.join(dir, name);
  await writeFile(file, sample);
  const info = await stat(file);
  const signature = info.size + ':' + info.mtimeMs;
  const hash = createHash('sha256').update(name + '\0' + signature).digest('hex').slice(0, 32);
  const probe = {
    signature, hash, probeVersion: 2, title: 'Title', artist: 'Artist', album: 'Album', duration: 6.1,
    bitrateKbps: 512, sampleRate: 44100, codec: 'flac', waveform: Array(96).fill(0.65),
    transcodeStatus: 'ready', hasAudio: true, hasThumb: true,
  };
  const vaultMeta = { [name]: { probe, title: ' ', artist: '', album: '  ' } };
  await writeFile(dataFile, JSON.stringify({ vaultMeta, remoteItems: [] }));
  await mkdir(path.join(cacheDir, 'audio', hash), { recursive: true });
  await mkdir(path.join(cacheDir, 'thumbs'), { recursive: true });
  await writeFile(path.join(cacheDir, 'thumbs', hash + '.webp'), sample);
  await writeFile(path.join(cacheDir, 'audio', hash, '96k.m4a'), sample);
  await writeFile(path.join(cacheDir, 'audio', hash, '192k.m4a'), sample);
  const [item] = (await json('/library')).items;
  assert.deepEqual(musicFields(item), musicFields(probe));
  assert.equal(item.sampleRate, 44100);
  assert.equal(item.codec, 'flac');
  assert.deepEqual(item.waveform, probe.waveform);
  assert.deepEqual(item.variants.map(v => v.id), ['96k', '192k', 'original']);
  assert.equal(item.transcodeStatus, 'ready');
  const local = await fetch(origin + item.variants[0].url, { headers: { Range: 'bytes=1-8' } });
  assert.equal(local.status, 206);
  assert.equal(local.headers.get('content-type'), 'audio/mp4');
  assert.deepEqual(Buffer.from(await local.arrayBuffer()), sample.subarray(1, 9));
  const art = await request('/cache/thumbs/' + hash + '.webp');
  assert.equal(art.headers.get('content-type'), 'image/webp');
  await art.arrayBuffer();
  await json('/items/' + encodeURIComponent(item.id), 200, admin('PATCH', { artist: 'Override' }));
  await restart();
  const edited = (await json('/library')).items;
  assert.deepEqual(edited, [{ ...item, artist: 'Override' }]);
  await writeFile(file, 'replacement');
  const [replacement] = (await json('/library')).items;
  assert.equal(replacement.artist, 'Override');
  assert.equal(replacement.transcodeStatus, 'skipped');
  assert.equal(replacement.variants.length, 1);
  assert.deepEqual(replacement.waveform, []);
  await json('/items/' + encodeURIComponent(item.id), 200, admin('DELETE'));
  await assert.rejects(readdir(path.join(cacheDir, 'audio', hash)), { code: 'ENOENT' });
});

test('development cache exposes only published renditions and playlists', async t => {
  const { cacheDir, request, json } = await fixture(t);
  const hash = 'b'.repeat(32);
  const dir = path.join(cacheDir, 'hls', hash);
  await mkdir(dir, { recursive: true });
  for (const name of ['master.m3u8', '360p.m3u8', '360p-00000.ts']) {
    await writeFile(path.join(dir, name), sample);
    const response = await request('/cache/hls/' + hash + '/' + name);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), name.endsWith('.ts') ? 'video/mp2t' : 'application/vnd.apple.mpegurl');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), sample);
  }
  await json('/cache/hls/' + hash + '/%2e%2e%2fsecret', 400);
  await json('/cache/audio/.work-dir/96k.m4a', 400);
  await json('/cache/uploads/session.json', 404);
});

test('OPTIONS allows cross-origin range and admin requests without authentication', async t => {
  const { request } = await fixture(t);
  const response = await request('/upload', { method: 'OPTIONS' });
  assert.ok(response.ok);
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  const methods = response.headers.get('access-control-allow-methods').split(/,\s*/);
  for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) assert.ok(methods.includes(method));
  const headers = response.headers.get('access-control-allow-headers').split(/,\s*/);
  for (const name of ['Content-Type', 'X-Admin-Key', 'X-File-Name', 'X-Media-Title', 'X-Media-Subtitle', 'X-Media-Category', 'Range']) {
    assert.ok(headers.includes(name), name);
  }
});

test('all allowed extensions have matching library and stream MIME types', async t => {
  const { dir, json, request } = await fixture(t);
  const types = {
    mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska',
    mp3: 'audio/mpeg', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac',
  };
  await Promise.all(Object.keys(types).map(ext => writeFile(path.join(dir, `demo.${ext}`), sample)));
  const { items, stats } = await json('/library');
  assert.equal(stats.vaultCount, Object.keys(types).length);
  for (const [ext, mime] of Object.entries(types)) {
    const item = items.find(entry => entry.filename === `demo.${ext}`);
    assert.equal(item.mimeType, mime);
    assert.equal(item.kind, mime.split('/')[0]);
    const response = await request(`/stream/${item.filename}`, { method: 'HEAD' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), mime);
  }
});

test('GET and HEAD serve full files and inclusive, open-ended, suffix and clamped byte ranges', async t => {
  const { dir, request } = await fixture(t);
  await writeFile(path.join(dir, 'demo.mp4'), sample);
  for (const [range, start, end] of [
    [undefined, 0, 63], ['bytes=0-15', 0, 15], ['bytes=10-', 10, 63],
    ['bytes=-8', 56, 63], ['bytes=62-999', 62, 63], ['bytes=-100', 0, 63],
  ]) {
    for (const method of ['GET', 'HEAD']) {
      const response = await request('/stream/demo.mp4', { method, headers: range ? { Range: range } : {} });
      assert.equal(response.status, range ? 206 : 200, `${method} ${range}`);
      const headers = response.headers;
      assert.equal(headers.get('accept-ranges'), 'bytes');
      assert.equal(headers.get('content-type'), 'video/mp4');
      assert.equal(headers.get('content-length'), String(end - start + 1));
      if (range) {
        assert.equal(headers.get('content-range'), `bytes ${start}-${end}/64`);
        assert.equal(headers.get('cache-control'), 'public, max-age=3600');
        assert.ok(headers.get('etag'));
      }
      const body = Buffer.from(await response.arrayBuffer());
      assert.deepEqual(body, method === 'HEAD' ? Buffer.alloc(0) : sample.subarray(start, end + 1));
    }
  }
});

test('unsatisfiable and malformed ranges return 416, including ranges on empty files', async t => {
  const { dir, request } = await fixture(t);
  await writeFile(path.join(dir, 'sound.wav'), sample);
  await writeFile(path.join(dir, 'empty.wav'), '');
  for (const range of ['bytes=99999-', 'bytes=64-', 'bytes=5-3', 'bytes=-0', 'bytes=-', 'bytes=abc', 'bytes=1-3,5-7']) {
    const response = await request('/stream/sound.wav', { headers: { Range: range } });
    assert.equal(response.status, 416, range);
    assert.equal(response.headers.get('content-range'), 'bytes */64');
    await response.arrayBuffer();
  }
  const empty = await request('/stream/empty.wav', { headers: { Range: 'bytes=0-' } });
  assert.equal(empty.status, 416);
  assert.equal(empty.headers.get('content-range'), 'bytes */0');
  await empty.arrayBuffer();
});

test('X-Accel hands valid originals to Nginx without reading a body or resolving ranges', async t => {
  const { dir, request, json } = await fixture(t, { USE_X_ACCEL: '1', X_ACCEL_VAULT_PREFIX: '/private-vault' });
  const filename = '原音 #1.flac';
  await writeFile(path.join(dir, filename), sample);
  assert.equal((await json('/system/status')).useXAccel, true);
  for (const method of ['GET', 'HEAD']) {
    const response = await request('/stream/' + encodeURIComponent(filename), { method, headers: { Range: 'bytes=4-12' } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-accel-redirect'), '/private-vault/' + encodeURIComponent(filename));
    assert.equal(response.headers.get('content-disposition'), 'inline');
    assert.equal(response.headers.get('content-type'), 'audio/flac');
    assert.equal(response.headers.get('cache-control'), 'public, max-age=3600');
    assert.equal((await response.arrayBuffer()).byteLength, 0);
  }
  for (const rejected of ['missing.mp3', '%2e%2e%2Fhidden.mp3']) {
    const response = await request('/stream/' + rejected);
    assert.ok([400, 403, 404].includes(response.status));
    assert.equal(response.headers.get('x-accel-redirect'), null);
    await response.arrayBuffer();
  }
});

test('stream and delete reject traversal, separators, hidden files and malformed names', async t => {
  const { request, json } = await fixture(t);
  // Encode separators too, so the client cannot normalize dot segments before sending.
  for (const name of ['%2E%2E%2Fdemo.mp4', 'a..b.mp4', 'a%5Cb.mp4', '.hidden.mp4', 'a%00.mp4', 'bad%ZZ.mp4', 'a.txt']) {
    for (const response of [
      await request(`/stream/${name}`),
      await request(`/items/vault%3A${name}`, admin('DELETE')),
    ]) {
      assert.ok([400, 403].includes(response.status), `${name} returned ${response.status}`);
      await response.arrayBuffer();
    }
  }
  await json('/stream/missing.mp4', 404);
});

test('symlinks cannot be listed, streamed, edited or deleted through the vault', async t => {
  const { dir, json } = await fixture(t);
  const windows = process.platform === 'win32';
  const target = path.join(dir, '.private');
  if (windows) await mkdir(target);
  else await writeFile(target, sample);
  await symlink(target, path.join(dir, 'linked.mp4'), windows ? 'junction' : 'file');
  assert.equal((await json('/library')).stats.vaultCount, 0);
  await json('/stream/linked.mp4', 403);
  await json('/items/vault:linked.mp4', 403, admin('PATCH', { title: 'no' }));
  await json('/items/vault:linked.mp4', 403, admin('DELETE'));
  assert.ok((await readdir(dir)).includes('linked.mp4'));
});

test('admin verification and all mutations require the correct key', async t => {
  const { json } = await fixture(t);
  for (const [route, method] of [
    ['/auth/verify', 'POST'], ['/upload', 'POST'], ['/streams', 'POST'],
    ['/items/remote:mux-bbb', 'PATCH'], ['/items/remote:mux-bbb', 'DELETE'],
    ['/upload/init', 'POST'], ['/upload/chunk/session/0', 'PUT'], ['/upload/complete/session', 'POST'],
    ['/lyrics/remote:mux-bbb', 'POST'], ['/import-url', 'POST'], ['/connectors', 'POST'],
    ['/connectors/no-id', 'DELETE'], ['/connectors/no-id/test', 'POST'],
    ['/connectors/no-id/browse', 'GET'], ['/connectors/no-id/import', 'POST'],
  ]) {
    for (const headers of [{}, { 'X-Admin-Key': 'wrong' }, { 'X-Admin-Key': 'test-admin-kex' }]) {
      assert.deepEqual(await json(route, 401, { method, headers }), { ok: false, error: '管理员口令错误或未提供' });
    }
  }
  assert.deepEqual(await json('/auth/verify', 200, admin('POST')), { ok: true });
});

test('streamed upload is playable immediately and vault edits and deletion persist across restarts', async t => {
  const { dir, dataFile, json, request, restart } = await fixture(t, { API_PREFIX: '/cinema' });
  const filename = '测试 音频.mp3';
  const { item } = await json('/upload', 201, upload(filename, chunks(sample.subarray(0, 17), sample.subarray(17)), {
    'X-Media-Title': encodeURIComponent('音频 1'),
    'X-Media-Subtitle': encodeURIComponent('片段 · 试听'),
    'X-Media-Category': encodeURIComponent('音频'),
  }));
  assert.equal(item.id, `vault:${filename}`);
  assert.equal(item.streamUrl, `/cinema/stream/${encodeURIComponent(filename)}`);
  assert.equal(item.title, '音频 1');
  assert.equal(item.subtitle, '片段 · 试听');
  assert.equal(item.category, '音频');
  assert.equal(item.mimeType, 'audio/mpeg');
  assert.equal(item.sizeBytes, sample.length);
  const stream = await request(`/stream/${encodeURIComponent(filename)}`);
  assert.equal(stream.status, 200);
  assert.deepEqual(Buffer.from(await stream.arrayBuffer()), sample);
  assert.deepEqual((await json('/library')).items[0], item);

  const route = `/items/${encodeURIComponent(item.id)}`;
  const edits = { title: 'New', subtitle: 'Edited', category: 'Music', poster: 'https://example.org/poster.jpg', live: true };
  const edited = await json(route, 200, admin('PATCH', edits));
  assert.deepEqual(edited.item, { ...item, ...edits });
  await restart();
  assert.deepEqual((await json('/library')).items[0], edited.item);
  assert.deepEqual(await json(route, 200, admin('DELETE')), { ok: true, deletedId: item.id });
  await assert.rejects(readFile(path.join(dir, filename)), { code: 'ENOENT' });
  const catalog = JSON.parse(await readFile(dataFile, 'utf8'));
  assert.ok(!Object.hasOwn(catalog.vaultMeta, filename));
  await json(route, 404, admin('DELETE'));
  await json(route, 404, admin('PATCH', edits));
  await restart();
  assert.equal((await json('/health')).vaultCount, 0);
});

test('blank upload headers allow filename fallback but deliberate PATCH clears survive restart', async t => {
  const { json, restart } = await fixture(t);
  const { item } = await json('/upload', 201, upload('01. 周杰伦 - 叶惠美 - 晴天.flac', sample, {
    'X-Media-Title': '%20', 'X-Media-Artist': '', 'X-Media-Album': '',
    'X-Media-Subtitle': '', 'X-Media-Category': '%20%20',
  }));
  assert.deepEqual(musicFields(item), { title: '晴天', artist: '周杰伦', album: '叶惠美' });
  assert.equal(item.category, '音频');
  assert.deepEqual((await json('/library')).items[0], item);
  const route = '/items/' + encodeURIComponent(item.id);
  const cleared = { title: '', artist: '', album: '' };
  const edited = await json(route, 200, admin('PATCH', cleared));
  assert.deepEqual(musicFields(edited.item), cleared);
  await restart();
  assert.deepEqual(musicFields((await json('/library')).items[0]), cleared);
});

test('simultaneous duplicate uploads keep the original file and all new metadata', async t => {
  const { dir, json } = await fixture(t);
  await writeFile(path.join(dir, 'clip.mp4'), 'original');
  const results = await Promise.all(['one', 'two', 'three'].map(title =>
    json('/upload', 201, upload('clip.mp4', title, { 'X-Media-Title': title }))));
  assert.equal(new Set(results.map(({ item }) => item.id)).size, 3);
  const { items, stats } = await json('/library');
  assert.equal(stats.vaultCount, 4);
  assert.equal(await readFile(path.join(dir, 'clip.mp4'), 'utf8'), 'original');
  for (const { item } of results) {
    assert.equal(path.extname(item.filename), '.mp4');
    assert.equal(await readFile(path.join(dir, item.filename), 'utf8'), item.title);
    assert.deepEqual(items.find(entry => entry.id === item.id), item);
  }
});

test('chunk upload resumes after restart, accepts retries and publishes one complete track', async t => {
  const { dir, cacheDir, json, request, restart } = await fixture(t, { MAX_UPLOAD_MB: 2 });
  const first = Buffer.alloc(1048576, 0x51);
  const fields = { title: 'Song', artist: 'Composer', album: 'Live', category: 'Music', subtitle: 'Session' };
  const init = { filename: 'session.mp3', sizeBytes: first.length + sample.length, totalChunks: 2, ...fields };
  const { uploadId, chunkSize } = await json('/upload/init', 201, admin('POST', init));
  assert.equal(chunkSize, first.length);
  assert.ok(uploadId);
  const chunk = '/upload/chunk/' + uploadId + '/';
  const complete = '/upload/complete/' + uploadId;
  const put = body => ({ method: 'PUT', headers: auth, body });
  assert.deepEqual(await json(chunk + '0', 200, put(first)), { ok: true, index: 0, receivedBytes: first.length });
  const early = await request(complete, admin('POST'));
  assert.ok([400, 409].includes(early.status));
  await early.arrayBuffer();
  assert.equal((await json('/library')).stats.vaultCount, 0);
  await restart();
  await json(chunk + '0', 200, put(first));
  assert.deepEqual(await json(chunk + '1', 200, put(sample)), { ok: true, index: 1, receivedBytes: sample.length });
  const { item } = await json(complete, 201, admin('POST'));
  for (const [key, value] of Object.entries(fields)) assert.equal(item[key], value);
  assert.equal(item.sizeBytes, init.sizeBytes);
  assert.equal(item.filename, init.filename);
  assert.deepEqual(await readFile(path.join(dir, init.filename)), Buffer.concat([first, sample]));
  assert.deepEqual((await json('/library')).items[0], item);
  await assert.rejects(readdir(path.join(cacheDir, 'uploads', uploadId)), { code: 'ENOENT' });
});

test('resumed uploads ignore whitespace and retain explicit per-field overrides', async t => {
  const { json, restart } = await fixture(t);
  const data = {
    filename: '02_Artist — Song [Record].ogg', sizeBytes: sample.length, totalChunks: 1,
    title: '  ', artist: '', album: ' Custom ', category: '\t', subtitle: '',
  };
  const { uploadId } = await json('/upload/init', 201, admin('POST', data));
  await restart();
  await json('/upload/chunk/' + uploadId + '/0', 200, { method: 'PUT', headers: auth, body: sample });
  const { item } = await json('/upload/complete/' + uploadId, 201, admin('POST'));
  assert.deepEqual(musicFields(item), { title: 'Song', artist: 'Artist', album: 'Custom' });
  assert.equal(item.category, '音频');
  assert.deepEqual((await json('/library')).items[0], item);
});

test('chunk sessions reject invalid declarations, indexes and incomplete byte counts', async t => {
  const { request, json } = await fixture(t);
  const init = { filename: 'track.wav', sizeBytes: 128, totalChunks: 1 };
  await json('/upload/init', 400, admin('POST', { ...init, filename: 'bad.exe' }));
  await json('/upload/init', 413, admin('POST', { ...init, sizeBytes: 1048577, totalChunks: 2 }));
  const { uploadId } = await json('/upload/init', 201, admin('POST', init));
  const chunk = '/upload/chunk/' + uploadId + '/';
  const put = { method: 'PUT', headers: auth, body: sample };
  await json(chunk + '1', 400, put);
  const short = await request(chunk + '0', put);
  assert.ok([200, 400, 409].includes(short.status));
  await short.arrayBuffer();
  const complete = await request('/upload/complete/' + uploadId, admin('POST'));
  assert.ok([400, 409].includes(complete.status));
  await complete.arrayBuffer();
  assert.equal((await json('/library')).stats.vaultCount, 0);
});

test('sibling LRC is discoverable, uploaded lyrics override it and survive restart', async t => {
  const { dir, request, json, restart } = await fixture(t);
  const filename = '夜曲 1.mp3';
  const route = '/lyrics/' + encodeURIComponent('vault:' + filename);
  const sibling = '[00:00.10]First line\n';
  const text = '[00:01.20]新的歌词\n[00:02.80]Line two\n';
  const post = body => ({ method: 'POST', headers: { ...auth, 'Content-Type': 'text/plain; charset=utf-8' }, body });
  await writeFile(path.join(dir, filename), sample);
  assert.equal((await json('/library')).items[0].hasLyrics, false);
  await json(route, 404);
  await writeFile(path.join(dir, '夜曲 1.lrc'), sibling);
  assert.equal(await (await request(route)).text(), sibling);
  const [track] = (await json('/library')).items;
  assert.equal(track.hasLyrics, true);
  assert.equal(track.lyricsUrl, '/media-api' + route);
  await json(route, 200, post(text));
  await json(route, 413, post('x'.repeat(256 * 1024 + 1)));
  await restart();
  const response = await request(route);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/plain;\s*charset=utf-8/i);
  assert.equal(await response.text(), text);
  assert.equal(await readFile(path.join(dir, '夜曲 1.lrc'), 'utf8'), sibling);
});

test('uploads strip client paths, decode headers safely and accept exactly the byte limit', async t => {
  const { dir, json, request } = await fixture(t);
  await json('/upload', 400, upload('bad.mp4', sample, { 'X-Media-Title': 'bad%ZZ' }));
  await json('/upload', 400, upload('bad.mp4', sample, { 'X-File-Name': '%ZZ' }));
  const data = Buffer.alloc(1024 * 1024, 0x5a);
  const { item } = await json('/upload', 201, upload('../folder\\movie 1.MP4', chunks(data)));
  assert.equal(item.filename, 'movie 1.MP4');
  assert.equal(item.sizeBytes, data.length);
  assert.equal(item.mimeType, 'video/mp4');
  assert.deepEqual(await readFile(path.join(dir, item.filename)), data);
  const response = await request('/stream/movie%201.MP4');
  await response.body.cancel();
  assert.equal((await json('/library')).stats.vaultCount, 1);
});

test('concurrent library reads see only finished files with their committed metadata', async t => {
  const { json } = await fixture(t);
  const writes = Array.from({ length: 8 }, (_, i) =>
    json('/upload', 201, upload('file-' + i + '.mp4', sample, { 'X-Media-Title': 'published' })));
  const snapshots = [];
  await Promise.all([Promise.all(writes), (async () => {
    for (let i = 0; i < 8; i++) snapshots.push(await json('/library'));
  })()]);
  snapshots.push(await json('/library'));
  assert.equal(snapshots.at(-1).stats.vaultCount, writes.length);
  for (const { items } of snapshots) {
    for (const item of items.filter(entry => entry.source === 'vault')) {
      assert.equal(item.sizeBytes, sample.length);
      assert.equal(item.title, 'published');
    }
  }
});

test('invalid uploads and both fixed-size and chunked overflows leave no media or partial files', async t => {
  const { dir, json } = await fixture(t);
  await json('/upload', 400, upload('invalid.exe', sample));
  const limit = Buffer.alloc(1024 * 1024);
  await json('/upload', 413, upload('big.mp4', Buffer.concat([limit, sample])));
  await json('/upload', 413, upload('big.mp4', chunks(limit, sample)));
  assert.equal((await json('/health')).vaultCount, 0);
  assert.deepEqual((await readdir(dir)).filter(name => !['.catalog.json', '.cache'].includes(name)), []);
});

test('a failed catalog rename rolls back file changes and leaves the next edit usable', async t => {
  const { dir, dataFile, json, restart } = await fixture(t);
  const demo = path.join(dir, 'teleop-demo.mp4');
  await writeFile(demo, sample);
  await json('/health');
  // An existing directory blocks replacing the catalog even when running as root.
  await mkdir(dataFile);
  const log = t.mock.method(console, 'error', () => {});
  await json('/upload', 500, upload('rollback.mp4', sample));
  await json('/items/vault:teleop-demo.mp4', 500, admin('DELETE'));
  assert.equal(log.mock.callCount(), 2);
  log.mock.restore();
  assert.deepEqual(await readFile(demo), sample);
  assert.deepEqual((await readdir(dir)).filter(name => name !== '.cache').sort(), ['.catalog.json', 'teleop-demo.mp4']);
  await rmdir(dataFile);
  await json('/items/vault:teleop-demo.mp4', 200, admin('PATCH', { title: 'Recovered' }));
  await restart();
  assert.equal((await json('/library')).items[0].title, 'Recovered');
  const { vaultMeta } = JSON.parse(await readFile(dataFile, 'utf8'));
  assert.deepEqual(Object.keys(vaultMeta), ['teleop-demo.mp4']);
});

test('aborting an in-progress upload removes its partial file', async t => {
  const { dir, origin } = await fixture(t);
  const request = httpRequest(`${origin}/api/upload`, {
    method: 'POST', headers: { ...auth, 'X-File-Name': 'interrupted.mp4' },
  });
  request.on('error', error => assert.equal(error.code, 'ECONNRESET'));
  t.after(() => request.destroy());
  async function waitForPartial(expected) {
    for (let attempt = 0; attempt < 150; attempt++) {
      if ((await readdir(dir)).some(name => name.endsWith('.part')) === expected) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(`Timed out waiting for .part file to ${expected ? 'appear' : 'disappear'}`);
  }
  request.write(sample);
  await waitForPartial(true);
  request.destroy();
  await waitForPartial(false);
  assert.ok(!(await readdir(dir)).includes('interrupted.mp4'));
});

test('remote streams infer media types and persist creation, edits and deletion', async t => {
  const { json, restart, dataFile } = await fixture(t);
  const url = 'https://example.org/live/channel.m3u8?token=1';
  const { item } = await json('/streams', 201, admin('POST', { title: 'Live', url, live: true }));
  assert.match(item.id, /^remote:.+/);
  assert.equal(item.source, 'remote');
  assert.equal(item.kind, 'video');
  assert.equal(item.format, 'hls');
  assert.equal(item.streamUrl, url);
  assert.equal(item.live, true);
  const audio = await json('/streams', 201, admin('POST', { title: 'Radio', url: 'https://example.org/radio.aac?v=1' }));
  assert.equal(audio.item.kind, 'audio');
  assert.equal(audio.item.format, 'aac');
  const route = `/items/${encodeURIComponent(item.id)}`;
  const edits = { title: 'Film', subtitle: 'Edited', category: 'Films', poster: 'https://example.org/art.jpg', live: false };
  const edited = await json(route, 200, admin('PATCH', edits));
  assert.deepEqual(edited.item, { ...item, ...edits });
  await restart();
  assert.deepEqual((await json('/library')).items.find(entry => entry.id === item.id), edited.item);
  assert.deepEqual(await json(route, 200, admin('DELETE')), { ok: true, deletedId: item.id });
  await json(route, 404, admin('DELETE'));
  await json(route, 404, admin('PATCH', edits));
  const catalog = JSON.parse(await readFile(dataFile, 'utf8'));
  assert.equal(catalog.remoteItems.length, 3);
  assert.ok(!catalog.remoteItems.some(entry => entry.id === item.id));
});

test('remote stream validation rejects invalid URLs, malformed JSON and bodies above 64 KiB', async t => {
  const { json } = await fixture(t);
  for (const url of ['file:///tmp/clip.mp4', 'ftp://example.org/clip.mp4', 'https://', 'relative.mp4']) {
    await json('/streams', 400, admin('POST', { title: 'Invalid', url }));
  }
  await json('/streams', 400, { ...admin('POST'), body: '{' });
  await json('/streams', 413, admin('POST', { title: 'x'.repeat(65536), url: 'https://example.org/large.mp4' }));
  assert.equal((await json('/health')).remoteCount, 2);
});

async function mockDrive(t, { alist = false, redirect } = {}) {
  const calls = [];
  const username = 'fixture-user';
  const password = 'fixture-password';
  const basic = 'Basic ' + Buffer.from(username + ':' + password).toString('base64');
  const dav = '/dav/music/';
  const listing = '<d:multistatus xmlns:d="DAV:">' + [
    ['', true], ['Albums/', true], ['Track%201.mp3'], ['Clip.mp4'], ['notes.txt'],
  ].map(([name, dir]) =>
    '<d:response><d:href>' + dav + name + '</d:href><d:propstat><d:prop>' +
    (dir ? '<d:resourcetype><d:collection/></d:resourcetype>'
      : '<d:resourcetype/><d:getcontentlength>64</d:getcontentlength>') +
    '</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>'
  ).join('') + '</d:multistatus>';

  const server = createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const { depth, authorization, range } = req.headers;
    calls.push({ method: req.method, pathname, depth, range, authenticated: Boolean(authorization) });
    req.resume();
    if (pathname === '/public/song.flac') return res.writeHead(200, { 'Content-Type': 'audio/flac' }).end(sample);
    if (pathname === '/public/huge.mp3') {
      res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
      res.write(Buffer.alloc(1024 * 1024));
      return res.end(sample);
    }
    if (authorization !== basic) return res.writeHead(401).end();
    if (alist && req.method === 'OPTIONS') return res.writeHead(204).end();
    if (req.method === 'PROPFIND' && (pathname === dav || pathname + '/' === dav)) {
      if (alist && depth === '0') return res.writeHead(405).end();
      const xml = alist ? listing.replaceAll('d:', '').replace('xmlns:d=', 'xmlns=') : listing;
      return res.writeHead(207, { 'Content-Type': 'application/xml' }).end(xml);
    }
    if (pathname !== dav + 'Track%201.mp3') return res.writeHead(404).end();
    if (redirect) return res.writeHead(302, { Location: redirect }).end();
    const headers = { 'Content-Type': 'audio/mpeg', 'Accept-Ranges': 'bytes' };
    if (range === 'bytes=8-15') {
      return res.writeHead(206, { ...headers, 'Content-Range': 'bytes 8-15/64', 'Content-Length': 8 })
        .end(sample.subarray(8, 16));
    }
    res.writeHead(200, { ...headers, 'Content-Length': sample.length }).end(sample);
  });
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, resolve);
  });
  const url = 'http://' + host + ':' + server.address().port;
  return { calls, url, config: { name: 'NAS', type: 'webdav', baseUrl: url + '/dav', rootPath: '/music', username, password } };
}

test('connector configuration persists, redacts secrets and supports updates without resending passwords', async t => {
  const { json, restart } = await fixture(t);
  const { config, calls } = await mockDrive(t);
  const { connector } = await json('/connectors', 201, admin('POST', config));
  assert.ok(connector.id);
  assert.equal(connector.hasSecret, true);
  assert.ok(!JSON.stringify(connector).includes(config.password));
  const route = '/connectors/' + encodeURIComponent(connector.id);
  await json('/connectors', 201, admin('POST', { ...config, id: connector.id, name: 'Renamed', password: undefined }));
  await restart();
  const visible = await json('/connectors');
  assert.deepEqual(visible.templates.map(template => template.type).sort(), ['alist', 'custom_webhook', 's3', 'webdav']);
  assert.equal(visible.connectors.length, 1);
  assert.equal(visible.connectors[0].name, 'Renamed');
  assert.equal(visible.connectors[0].hasSecret, true);
  for (const value of [config.username, config.password, config.baseUrl]) assert.ok(!JSON.stringify(visible).includes(value));
  const full = await json('/connectors', 200, admin('GET'));
  assert.equal(full.connectors[0].username, config.username);
  assert.equal(full.connectors[0].rootPath, config.rootPath);
  assert.ok(!JSON.stringify(full).includes(config.password));
  const result = await json(route + '/test', 200, admin('POST'));
  assert.equal(result.status, 207);
  assert.ok(result.latencyMs >= 0);
  assert.ok(result.message);
  assert.ok(calls.some(call => call.method === 'PROPFIND' && call.depth === '0'));
  await json(route, 200, admin('DELETE'));
  await restart();
  assert.deepEqual((await json('/connectors')).connectors, []);
});

test('authenticated WebDAV browse, mount, range proxy and download share a rooted media path', async t => {
  const { dir, json, request } = await fixture(t);
  const { config, calls } = await mockDrive(t);
  const { connector } = await json('/connectors', 201, admin('POST', config));
  const route = '/connectors/' + encodeURIComponent(connector.id);
  const listing = await json(route + '/browse?path=/', 200, admin('GET'));
  assert.equal(listing.path, '/');
  assert.ok(calls.some(call => call.method === 'PROPFIND' && call.depth === '1'));
  assert.deepEqual(listing.dirs.map(dir => dir.name), ['Albums']);
  assert.deepEqual(listing.files.map(file => file.name).sort(), ['Clip.mp4', 'Track 1.mp3']);
  const track = listing.files.find(file => file.kind === 'audio');
  assert.equal(track.path, '/Track 1.mp3');
  assert.equal(track.format, 'mp3');
  assert.equal(track.sizeBytes, sample.length);
  const proxy = route + '/stream?path=' + encodeURIComponent(track.path);
  const blocked = await request(proxy);
  assert.ok([403, 404].includes(blocked.status));
  await blocked.arrayBuffer();
  const fields = { path: track.path, title: 'Song', artist: 'Band', album: 'Album', category: 'Jazz' };
  const { item } = await json(route + '/import', 201, admin('POST', { ...fields, mode: 'mount' }));
  assert.equal(item.source, 'remote');
  assert.equal(item.artist, fields.artist);
  assert.equal(item.album, fields.album);
  const mounted = new URL(item.streamUrl, 'http://localhost');
  assert.equal(mounted.pathname, '/media-api' + route + '/stream');
  assert.equal(mounted.searchParams.get('path'), track.path);
  assert.equal((await json('/library')).stats.vaultCount, 0);
  const response = await request(proxy, { headers: { Range: 'bytes=8-15' } });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 8-15/64');
  assert.equal(response.headers.get('content-length'), '8');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), sample.subarray(8, 16));
  assert.ok(calls.some(call => call.method === 'GET' && call.range === 'bytes=8-15'));
  const download = await json(route + '/import', 201, admin('POST', { ...fields, mode: 'download' }));
  assert.equal(download.item.source, 'vault');
  assert.equal(download.item.artist, fields.artist);
  assert.deepEqual(await readFile(path.join(dir, download.item.filename)), sample);
  assert.equal((await json('/library')).stats.vaultCount, 1);
});

test('WebDAV mounts derive missing music metadata from decoded folder names', async t => {
  const { json, restart } = await fixture(t);
  const { config } = await mockDrive(t);
  const { connector } = await json('/connectors', 201, admin('POST', config));
  const route = '/connectors/' + connector.id + '/import';
  const { item } = await json(route, 201, admin('POST', { path: '/Music/林俊杰/江南/江南.flac', mode: 'mount' }));
  assert.deepEqual(musicFields(item), { title: '江南', artist: '林俊杰', album: '江南' });
  const imported = await json(route, 201, admin('POST', {
    path: '/Music/周杰伦/叶惠美/01. 晴天.flac', mode: 'mount', title: ' ', artist: 'Override', album: '',
  }));
  assert.deepEqual(musicFields(imported.item), { title: '晴天', artist: 'Override', album: '叶惠美' });
  await restart();
  const { items } = await json('/library');
  assert.deepEqual(items.find(entry => entry.id === item.id), item);
});

test('S3 public mounts encode object keys and never expose stored credentials', async t => {
  const { json } = await fixture(t);
  const config = {
    name: 'Storage', type: 's3', bucket: 'music', endpoint: 'https://storage.example.org',
    publicBaseUrl: 'https://cdn.example.org/music/', prefix: 'audio', region: 'auto',
    accessKeyId: 'test-access', secretAccessKey: 'test-secret',
  };
  const { connector } = await json('/connectors', 201, admin('POST', config));
  assert.equal(connector.hasSecret, true);
  const route = '/connectors/' + encodeURIComponent(connector.id) + '/import';
  const { item } = await json(route, 201, admin('POST', { path: '/one song.flac', mode: 'mount' }));
  assert.equal(item.source, 'remote');
  assert.equal(item.kind, 'audio');
  assert.equal(item.streamUrl, 'https://cdn.example.org/music/audio/one%20song.flac');
  const listing = await json('/connectors', 200, admin('GET'));
  assert.ok(!JSON.stringify({ listing, item, connector }).includes(config.secretAccessKey));
});

test('Alist handles OPTIONS fallback, default XML namespaces and credential-free CDN redirects', async t => {
  const { json, request } = await fixture(t);
  const cdn = await mockDrive(t);
  const { config } = await mockDrive(t, { alist: true, redirect: cdn.url + '/public/song.flac' });
  const { connector } = await json('/connectors', 201, admin('POST', { ...config, type: 'alist' }));
  const route = '/connectors/' + connector.id;
  assert.equal((await json(route + '/test', 200, admin('POST'))).status, 204);
  await json(route + '/browse?path=%2F..%2F', 400, admin('GET'));
  const { files } = await json(route + '/browse', 200, admin('GET'));
  const file = files.find(f => f.name === 'Track 1.mp3');
  const { item } = await json(route + '/import', 201, admin('POST', { path: file.path, mode: 'mount' }));
  const proxy = route + '/stream?path=' + encodeURIComponent(file.path);
  const response = await request(proxy);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), sample);
  assert.equal(cdn.calls[0].authenticated, false);
  await json('/items/' + encodeURIComponent(item.id), 200, admin('DELETE'));
  await json(proxy, 404);
  assert.equal(cdn.calls.length, 1);
});

test('custom webhook tests the configured token without including it in listings', async t => {
  const { json } = await fixture(t);
  const { config, url } = await mockDrive(t);
  const token = 'Basic ' + Buffer.from(config.username + ':' + config.password).toString('base64');
  const { connector } = await json('/connectors', 201, admin('POST', {
    name: 'NAS', type: 'custom_webhook', endpoint: url + '/dav/music/Track%201.mp3',
    tokenHeader: 'Authorization', token,
  }));
  const route = '/connectors/' + connector.id;
  assert.equal((await json(route + '/test', 200, admin('POST'))).status, 200);
  const listing = await json('/connectors', 200, admin('GET'));
  assert.equal(listing.connectors[0].hasSecret, true);
  assert.ok(!JSON.stringify({ connector, listing }).includes(token));
  await json(route + '/browse', 400, admin('GET'));
});

test('URL pull streams into the vault and cleans partial files on chunked upstream overflow', async t => {
  const { dir, json } = await fixture(t);
  const { url } = await mockDrive(t);
  const body = { url: url + '/public/song.flac?version=1', title: 'Track', artist: 'Artist', album: 'Album' };
  const { item } = await json('/import-url', 201, admin('POST', body));
  assert.equal(item.source, 'vault');
  assert.equal(item.artist, body.artist);
  assert.equal(item.album, body.album);
  assert.equal(item.format, 'flac');
  assert.deepEqual(await readFile(path.join(dir, item.filename)), sample);
  await json('/import-url', 413, admin('POST', { url: url + '/public/huge.mp3' }));
  await json('/import-url', 400, admin('POST', { url: 'file:///tmp/track.mp3' }));
  assert.equal((await json('/library')).stats.vaultCount, 1);
  assert.ok(!(await readdir(dir)).some(name => name.endsWith('.part')));
});

// Set AL1S_TEST_FFMPEG=1 on an encoder host to exercise real AAC, WebP and HLS.
if (process.env.AL1S_TEST_FFMPEG === '1') {
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
  const ffprobe = process.env.FFPROBE_PATH || 'ffprobe';

  function generateFixture(dir, ...args) {
    return new Promise((resolve, reject) => {
      const child = spawn(ffmpeg, ['-v', 'error', '-nostdin', '-filter_threads', '1', ...args], {
        cwd: dir, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'], timeout: 20000,
      });
      child.once('error', reject);
      child.once('close', code => code === 0 ? resolve() : reject(new Error('Fixture encoder exit ' + code)));
    });
  }

  test('real FFprobe returns MP3, OGG and WAV tags on chunk completion with encoding disabled', async t => {
    const { dir, json, restart } = await fixture(t, { FFPROBE_PATH: ffprobe });
    for (const ext of ['mp3', 'ogg', 'wav']) {
      const source = '.input.' + ext;
      await generateFixture(dir, '-f', 'lavfi', '-i', 'sine=duration=1',
        '-metadata', 'title=晴天', '-metadata', 'album=叶惠美',
        '-metadata', ext === 'ogg' ? 'ALBUMARTIST=周杰伦' : 'artist=周杰伦', source);
      const bytes = await readFile(path.join(dir, source));
      const { uploadId } = await json('/upload/init', 201, admin('POST', {
        filename: 'Wrong - Disc - Fallback.' + ext, sizeBytes: bytes.length, totalChunks: 1,
        artist: ' ', album: '', title: ext === 'wav' ? 'Custom' : '',
      }));
      await json('/upload/chunk/' + uploadId + '/0', 200, { method: 'PUT', headers: auth, body: bytes });
      const { item } = await json('/upload/complete/' + uploadId, 201, admin('POST'));
      assert.deepEqual(musicFields(item), {
        title: ext === 'wav' ? 'Custom' : '晴天', artist: '周杰伦', album: '叶惠美',
      }, ext);
      assert.equal(item.sampleRate, ext === 'ogg' && item.codec === 'opus' ? 48000 : 44100);
      assert.ok(item.duration > 0 && item.bitrateKbps > 0 && item.codec);
      assert.equal(item.transcodeStatus, 'skipped');
      await restart();
      assert.deepEqual((await json('/library')).items.find(entry => entry.id === item.id), item);
    }
  });

  test('real FFprobe preserves raw GBK ID3v1 bytes on MP3 upload', async t => {
    const { dir, json } = await fixture(t, { FFPROBE_PATH: ffprobe });
    await generateFixture(dir, '-f', 'lavfi', '-i', 'sine=duration=1',
      '-id3v2_version', '0', '-write_id3v1', '0', '.id3.mp3');
    const tag = Buffer.alloc(128);
    tag.write('TAG');
    tag.write('c7e7ccec', 3, 'hex');
    tag.write('d6dcbddcc2d7', 33, 'hex');
    tag.write('d2b6bbddc3c0', 63, 'hex');
    const bytes = Buffer.concat([await readFile(path.join(dir, '.id3.mp3')), tag]);
    const { item } = await json('/upload', 201, upload('legacy.mp3', bytes));
    assert.deepEqual(musicFields(item), { title: '晴天', artist: '周杰伦', album: '叶惠美' });
    assert.deepEqual((await json('/library')).items[0], item);
  });

  test('real FFprobe refreshes a legacy cache once, retaining waveform, variants and user edits', async t => {
    const { dir, dataFile, json, restart } = await fixture(t, { FFPROBE_PATH: ffprobe });
    const name = 'Artist - Album - Song.flac';
    await generateFixture(dir, '-f', 'lavfi', '-i', 'sine=duration=1',
      '-metadata', 'TITLE=Tagged', '-metadata', 'ARTIST=Singer', '-metadata', 'ALBUM=Record', name);
    const info = await stat(path.join(dir, name));
    const signature = info.size + ':' + info.mtimeMs;
    const hash = createHash('sha256').update(name + '\0' + signature).digest('hex').slice(0, 32);
    const probe = { hash, signature, transcodeStatus: 'ready', hasAudio: true, waveform: Array(96).fill(0.5) };
    const vaultMeta = { [name]: { probe, title: 'Custom', artist: ' ', album: '' } };
    await writeFile(dataFile, JSON.stringify({ vaultMeta, remoteItems: [] }));
    const [before] = (await json('/library')).items;
    assert.equal(before.transcodeStatus, 'ready');
    for (let i = 0; i < 100; i++) {
      const { transcode } = await json('/system/status');
      if (!transcode.active && !transcode.queued) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    const [after] = (await json('/library')).items;
    assert.deepEqual(musicFields(after), { title: 'Custom', artist: 'Singer', album: 'Record' });
    assert.deepEqual(after.waveform, probe.waveform);
    assert.deepEqual(after.variants.map(v => v.url), before.variants.map(v => v.url));
    const saved = JSON.parse(await readFile(dataFile, 'utf8')).vaultMeta[name];
    assert.equal(saved.probe.probeVersion, 2);
    assert.equal(saved.probe.title, 'Tagged');
    const modified = (await stat(dataFile)).mtimeMs;
    await restart();
    assert.deepEqual((await json('/system/status')).transcode, { active: 0, queued: 0, completed: 0, failed: 0 });
    assert.equal((await stat(dataFile)).mtimeMs, modified);
  });

  test('real encodes return immediate upload tags, seekable music, cover art, waveforms and aligned HLS playlists', { timeout: 90000 }, async t => {
    const { dir, json, restart, request } = await fixture(t, {
      FFMPEG_PATH: ffmpeg, FFPROBE_PATH: ffprobe,
      AUDIO_PREFIX: '/api/cache/audio', HLS_PREFIX: '/api/cache/hls', THUMB_PREFIX: '/api/cache/thumbs',
    });
    const generate = (...args) => generateFixture(dir, ...args);
    await generate('-f', 'lavfi', '-i', 'color=c=blue:s=120x120', '-frames:v', '1', '-threads', '1', 'art.png');
    // Keep the generated inputs hidden. Only the API uploads should be discovered by the scanner.
    await generate('-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-i', 'art.png',
      '-map', '0:a', '-map', '1:v', '-c:a', 'flac', '-c:v', 'copy', '-disposition:v', 'attached_pic',
      '-metadata', 'TITLE=Tone', '-metadata', 'ARTIST=Artist', '-metadata', 'ALBUM=Album', '.tagged.flac');
    await generate('-f', 'lavfi', '-i', 'sine=frequency=220:duration=2', '-c:a', 'aac',
      '-metadata', 'title=Track', '-metadata', 'album_artist=Group', '-metadata', 'album=Record', '.group.m4a');
    const uploaded = [];
    for (const [source, name, codec, expected] of [
      ['.tagged.flac', 'Unknown - Disc - Fallback.flac', 'flac', { title: 'Tone', artist: 'Artist', album: 'Album' }],
      ['.group.m4a', 'Other - Disc - Demo.m4a', 'aac', { title: 'Track', artist: 'Group', album: 'Record' }],
    ]) {
      const bytes = await readFile(path.join(dir, source));
      const { item } = await json('/upload', 201, upload(name, bytes, {
        'X-Media-Title': '%20', 'X-Media-Artist': '', 'X-Media-Album': '',
      }));
      assert.deepEqual(musicFields(item), expected, '201 ' + name);
      assert.equal(item.codec, codec);
      assert.equal(item.sampleRate, 44100);
      assert.ok(Math.abs(item.duration - 2) < 0.1);
      assert.ok(item.bitrateKbps > 0);
      const listed = (await json('/library')).items.find(entry => entry.id === item.id);
      assert.deepEqual(musicFields(listed), expected, 'library ' + name);
      uploaded.push(item);
    }
    await generate('-f', 'lavfi', '-i', 'testsrc2=size=800x600:rate=24:duration=5',
      '-f', 'lavfi', '-i', 'sine=frequency=880:duration=5', '-c:v', 'libx264', '-threads', '1',
      '-preset', 'ultrafast', '-c:a', 'aac', 'clip.mp4');
    await generate('-f', 'lavfi', '-i', 'color=size=640x360:rate=24:duration=1',
      '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast', 'silent.mp4');
    const status = await json('/system/status');
    assert.ok(status.ffmpegAvailable, 'FFmpeg and FFprobe must be executable with stdout pipes');
    let stats = status.transcode;
    for (let i = 0; i < 600 && (stats.active || stats.queued); i++) {
      assert.ok(stats.active <= 1);
      await new Promise(resolve => setTimeout(resolve, 100));
      stats = (await json('/system/status')).transcode;
    }
    assert.deepEqual(stats, { active: 0, queued: 0, completed: 4, failed: 0 });
    const { items } = await json('/library');
    for (const before of uploaded) {
      const after = items.find(item => item.id === before.id);
      assert.deepEqual(musicFields(after), musicFields(before));
      assert.equal(after.transcodeStatus, 'ready');
    }
    const song = items.find(item => item.id === uploaded[0].id);
    const clip = items.find(item => item.filename === 'clip.mp4');
    assert.equal(song.duration, 2);
    assert.equal(song.waveform.length, 96);
    assert.equal(Math.max(...song.waveform), 1);
    assert.ok(song.waveform.every(value => value >= 0.06 && value <= 1));
    assert.deepEqual(song.variants.map(v => v.id), ['96k', '192k', 'original']);
    const get = async url => {
      const response = await request(url.slice('/api'.length));
      assert.equal(response.status, 200, url);
      return Buffer.from(await response.arrayBuffer());
    };
    for (const variant of song.variants.slice(0, 2)) {
      const bytes = await get(variant.url);
      assert.ok(bytes.indexOf('moov') >= 0 && bytes.indexOf('moov') < bytes.indexOf('mdat'));
    }
    for (const item of [song, clip]) assert.equal((await get(item.poster)).toString('ascii', 8, 12), 'WEBP');
    const silent = items.find(item => item.filename === 'silent.mp4');
    const lowMaster = (await get(silent.hlsUrl)).toString();
    assert.ok(lowMaster.includes('360p.m3u8') && lowMaster.includes('480p.m3u8'));
    assert.ok(!lowMaster.includes('720p.m3u8'));
    assert.equal(clip.height, 600);
    const master = (await get(clip.hlsUrl)).toString();
    const folder = clip.hlsUrl.slice(0, -'master.m3u8'.length);
    for (const tier of ['360p', '480p', '720p']) {
      assert.ok(master.includes(tier + '.m3u8'));
      const list = (await get(folder + tier + '.m3u8')).toString();
      assert.match(list, /#EXTINF:4\.0+,/);
      assert.match(list, /#EXT-X-ENDLIST/);
      assert.ok((await get(folder + tier + '-00000.ts')).length > 0);
    }
    await restart();
    assert.deepEqual((await json('/system/status')).transcode, { active: 0, queued: 0, completed: 0, failed: 0 });
    assert.deepEqual((await json('/library')).items, items);
  });
}
