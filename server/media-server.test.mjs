import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, rmdir, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { canonicalCjk, hasScriptDiff, toSimplified, toTraditional } from './cjk-variants.mjs';
import { canAutoApply } from './discover.mjs';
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

test('Chinese character conversion covers common music terms and preserves unrelated characters', () => {
  for (const [simple, traditional] of [
    ['飞车', '飛車'], ['罗大佑', '羅大佑'], ['周杰伦', '周杰倫'], ['叶惠美', '葉惠美'],
    ['爱色', '愛色'], ['只要是爱', '只要是愛'], ['新闻报导', '新聞報導'], ['新闻报道', '新聞報道'],
    ['张学友 · 音乐专辑 🎵 Live', '張學友 · 音樂專輯 🎵 Live'],
  ]) {
    assert.equal(toSimplified(traditional), simple);
    assert.equal(toTraditional(simple), traditional);
    assert.equal(canonicalCjk(traditional), canonicalCjk(simple));
    assert.equal(hasScriptDiff(simple, traditional), true);
  }
  assert.equal(toSimplified('裡裏'), '里里');
  assert.equal(hasScriptDiff('飞车', '飞车'), false);
  assert.equal(hasScriptDiff('飞车', '晴天'), false);

  const ideographs = Array.from({ length: 0xA000 - 0x4E00 }, (_, i) => String.fromCharCode(0x4E00 + i));
  const converted = [...toSimplified(ideographs.join(''))];
  assert.equal(converted.length, ideographs.length);
  assert.ok(converted.filter((char, i) => char !== ideographs[i]).length >= 1200);
  assert.equal(toSimplified(toTraditional(ideographs.join(''))), converted.join(''));
});

test('canonical Chinese song names unify Roman, ASCII and full-width volume numbers', () => {
  assert.equal(canonicalCjk('I Will Survive (LIVE)'), 'I Will Survive (LIVE)');
  assert.equal(canonicalCjk('母親II (Live)'), '母亲2 (Live)');
  for (const [index, roman] of [...'ⅠⅡⅢⅣⅤ'].entries()) {
    const expected = '母亲' + (index + 1);
    assert.equal(canonicalCjk('母親' + roman), expected);
    assert.equal(canonicalCjk('母亲' + roman.normalize('NFKC')), expected);
    assert.equal(canonicalCjk('母親' + '１２３４５'[index]), expected);
  }
});

test('music filenames recognize track numbers, artist separators and trailing albums', () => {
  for (const [filename, title, artist, album] of [
    ['01 飞车.flac', '飞车', '', ''],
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
    ['/metadata/lookup', 'POST'], ['/items/remote:mux-bbb/enrich', 'POST'], ['/library/enrich', 'POST'],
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
  const { dir, request, json, restart } = await musicFixture(t);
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
  for (const overrides of [{ kind: 'radio' }, { format: '../audio' }, { format: 3 }]) {
    await json('/streams', 400, admin('POST', { title: 'Invalid', url: 'https://example.org/live', ...overrides }));
  }
  await json('/streams', 400, { ...admin('POST'), body: '{' });
  await json('/streams', 413, admin('POST', { title: 'x'.repeat(65536), url: 'https://example.org/large.mp4' }));
  assert.equal((await json('/health')).remoteCount, 2);
});

async function listenLoopback(t, server) {
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, resolve);
  });
  return 'http://' + host + ':' + server.address().port;
}

async function musicFixture(t, routes = {}) {
  const calls = [];
  const responses = { '/lrc/search': [], ...routes };
  const base = await listenLoopback(t, createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://localhost');
    const params = Object.fromEntries(searchParams);
    calls.push({ pathname, params, headers: req.headers });
    const route = responses[pathname] ?? 404;
    const body = typeof route === 'function' ? await route(params) : route;
    const status = typeof body === 'number' ? body : 200;
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(status === 200 ? body : {}));
  }));
  t.after(() => {
    for (const { headers } of calls) {
      assert.equal(headers['user-agent'], 'AL1S-Cinema/1.0 (https://al-1s.top)');
      assert.equal(headers['x-admin-key'], undefined);
    }
  });
  const app = await fixture(t, {
    audiusBase: base + '/audius', deezerBase: base + '/deezer', radioBases: [base + '/bad', base + '/radio'],
    lrclibBase: base + '/lrc', itunesBase: base + '/itunes',
    musicbrainzBase: base + '/mb', coverArtBase: base + '/covers',
  });
  return { ...app, base, calls };
}

function deezerTrack(id, title, artist) {
  return { id, title, artist: { name: artist }, preview: 'https://audio.example/' + id + '.mp3' };
}

function itunesTrack(trackId, trackName, artistName) {
  return { trackId, trackName, artistName, previewUrl: 'https://audio.example/' + trackId + '.m4a' };
}

test('Audius trending and search cache results and save direct playback as remote audio', async t => {
  const track = {
    id: 'abc', title: 'Daylight', user: { name: 'June' }, genre: 'House', duration: '205',
    artwork: { '480x480': 'https://cdn.example/cover.jpg' },
  };
  const { json, base, calls, restart } = await musicFixture(t, {
    '/deezer/search': { data: [] },
    '/itunes/search': { results: [] },
    '/audius/tracks/trending': { data: [{ id: 'blocked', is_streamable: false }, track, { id: 'extra' }] },
    '/audius/tracks/search': { data: [{ id: 'def', user: { handle: 'singer' }, artwork: { '150x150': 'http://cdn.example/cover' } }] },
  });
  const route = '/discover/tracks?genre=House&limit=1';
  const { items } = await json(route);
  assert.deepEqual((await json(route)).items, items);
  const trending = calls.filter(c => c.pathname === '/audius/tracks/trending');
  assert.equal(trending.length, 1);
  assert.deepEqual(trending[0].params, { app_name: 'AL1S_CINEMA', genre: 'House' });
  assert.equal(items.length, 1);
  const [item] = items;
  assert.equal(item.id, 'audius:abc');
  assert.equal(item.source, 'discover');
  assert.equal(item.provider, 'audius');
  assert.equal(item.preview, false);
  assert.deepEqual(musicFields(item), { title: 'Daylight', artist: 'June', album: 'House' });
  assert.equal(item.poster, track.artwork['480x480']);
  assert.equal(item.duration, 205);
  assert.equal(item.streamUrl, base + '/audius/tracks/abc/stream?app_name=AL1S_CINEMA');
  assert.deepEqual(item.variants, [
    { id: 'original', label: '标准', url: item.streamUrl, mimeType: 'audio/mpeg', bitrateKbps: 320 },
  ]);
  const [hit] = (await json('/discover/tracks?q=R%26B')).items;
  assert.deepEqual(calls.find(c => c.pathname === '/audius/tracks/search').params,
    { app_name: 'AL1S_CINEMA', query: 'R&B' });
  assert.equal(hit.artist, 'singer');
  assert.equal(hit.poster, '');
  const saved = await json('/streams', 201, admin('POST', { ...item, url: item.streamUrl }));
  assert.equal(saved.item.kind, 'audio');
  assert.equal(saved.item.format, 'mp3');
  assert.equal(saved.item.duration, 205);
  assert.equal(saved.item.live, false);
  await restart();
  assert.deepEqual((await json('/library')).items.find(i => i.id === saved.item.id), saved.item);
});

test('track search ranks the current audio library first and deduplicates Simplified and Traditional results', async t => {
  const { dir, dataFile, json, calls } = await musicFixture(t, {
    '/deezer/search': { data: [
      deezerTrack(1, '晴天', '周杰伦'), deezerTrack(2, '简单爱', '周杰伦'),
      { ...deezerTrack(3, '稻香', '周杰伦'), album: { cover_medium: 'https://art.example/rice.jpg' } },
      deezerTrack(4, '东风破', '周杰伦'),
    ] },
    '/itunes/search': { results: [
      { ...itunesTrack(5, '东风破', '周杰伦'), artworkUrl100: 'https://art.example/100x100bb.jpg' },
      itunesTrack(6, '七里香', '周杰伦'),
    ] },
    '/audius/tracks/search': { data: [
      { id: 'jay1', title: '晴天', user: { name: '周杰伦' } },
      { id: 'jay2', title: '簡單愛', user: { name: '周杰倫' } },
    ] },
  });
  const name = '01. 晴天.flac';
  const file = path.join(dir, name);
  await writeFile(file, sample);
  await writeFile(path.join(dir, '周杰伦 - MV.mp4'), sample);
  const info = await stat(file);
  const signature = info.size + ':' + info.mtimeMs;
  const hash = createHash('sha256').update(name + '\0' + signature).digest('hex').slice(0, 32);
  const probe = { signature, hash, probeVersion: 2, hasAudio: true, hasThumb: true, transcodeStatus: 'ready' };
  await writeFile(dataFile, JSON.stringify({ vaultMeta: { [name]: { artist: '周杰倫', probe } }, remoteItems: [] }));
  const local = (await json('/library')).items.find(i => i.kind === 'audio');
  const route = '/discover/tracks?q=周杰伦';
  const { items } = await json(route);
  assert.deepEqual(items[0], { ...local, preview: false });
  assert.deepEqual(items[0].variants.map(v => v.id), ['96k', '192k', 'original']);
  assert.equal(items[0].poster, '/media-thumbs/' + hash + '.webp');
  assert.deepEqual(items.slice(1).map(i => i.id).sort(), ['audius:jay2', 'deezer:3', 'itunes:5', 'itunes:6']);
  assert.equal(items.find(i => i.id === 'audius:jay2').preview, false);
  assert.equal(items.find(i => i.id === 'deezer:3').poster, 'https://art.example/rice.jpg');
  assert.equal(items.find(i => i.id === 'itunes:6').category, '流行');
  assert.ok(items.filter(i => i.provider === 'deezer' || i.provider === 'itunes').every(i => i.preview));
  assert.deepEqual(calls.find(c => c.pathname === '/deezer/search').params, { q: '周杰伦', limit: '16' });
  assert.deepEqual(calls.find(c => c.pathname === '/itunes/search').params,
    { term: '周杰伦', country: 'cn', entity: 'song', limit: '16' });
  assert.deepEqual(calls.find(c => c.pathname === '/audius/tracks/search').params,
    { query: '周杰伦', app_name: 'AL1S_CINEMA' });

  const { item: saved } = await json('/streams', 201, admin('POST', {
    title: '稻香', artist: '周杰倫', url: 'https://library.example/rice.mp3',
  }));
  const refreshed = (await json(route)).items;
  assert.deepEqual(refreshed.slice(0, 2).map(i => i.id).sort(), [saved.id, local.id].sort());
  assert.deepEqual(refreshed.find(i => i.id === saved.id), { ...saved, preview: false });
  assert.ok(!refreshed.some(i => i.id === 'deezer:3'));
  assert.equal(calls.length, 3);
});

test('pop previews require HTTPS and rank exact matches ahead of unrelated full tracks', async t => {
  const deezer = {
    ...deezerTrack(7, '飛車', '羅大佑'),
    album: { title: '首都', cover_big: 'https://art.example/7.jpg', cover_medium: 'https://art.example/7-small.jpg' },
  };
  const itunes = {
    ...itunesTrack(8, '飞车', '歌手'), collectionName: '专辑', primaryGenreName: 'Mandopop',
    artworkUrl100: 'https://art.example/100x100bb.jpg',
  };
  const { json } = await musicFixture(t, {
    '/deezer/search': { data: [deezer, { id: 9, title: '飞车', preview: 'http://audio.example/9.mp3' }, { id: 10 }] },
    '/itunes/search': { results: [itunes, { trackId: 11, trackName: '飞车', previewUrl: 'https://' }, { trackId: 12 }] },
    '/audius/tracks/search': { data: [{ id: 'other', title: 'Another song' }] },
  });
  const { items } = await json('/discover/tracks?q=飞车');
  assert.deepEqual(items.slice(0, 2).map(i => i.id), ['itunes:8', 'deezer:7']);
  assert.ok(items.every(i => ['itunes:8', 'deezer:7', 'audius:other'].includes(i.id)));
  const [apple, dz] = items;
  assert.deepEqual(musicFields(apple), { title: '飞车', artist: '歌手', album: '专辑' });
  assert.deepEqual(musicFields(dz), { title: '飛車', artist: '羅大佑', album: '首都' });
  assert.equal(apple.category, 'Mandopop');
  assert.equal(apple.poster, 'https://art.example/600x600bb.jpg');
  assert.equal(dz.category, '流行');
  assert.equal(dz.poster, deezer.album.cover_big);
  for (const [item, provider, format, mimeType, bitrateKbps, url] of [
    [apple, 'itunes', 'm4a', 'audio/mp4', 256, itunes.previewUrl],
    [dz, 'deezer', 'mp3', 'audio/mpeg', 128, deezer.preview],
  ]) {
    assert.equal(item.provider, provider);
    assert.equal(item.source, 'discover');
    assert.equal(item.kind, 'audio');
    assert.equal(item.format, format);
    assert.equal(item.mimeType, mimeType);
    assert.equal(item.preview, true);
    assert.equal(item.streamUrl, url);
    assert.equal(item.duration, 30);
    assert.equal(item.live, false);
    assert.equal(item.hasLyrics, false);
    assert.equal(item.lyricsUrl, '');
    assert.deepEqual(item.variants, [{ id: 'original', label: '试听', url, mimeType, bitrateKbps }]);
  }
});

test('default browsing interleaves the Deezer chart and Audius trending tracks', async t => {
  const { json, calls } = await musicFixture(t, {
    '/deezer/chart/0/tracks': { data: [deezerTrack(1, 'Hit one', 'A'), deezerTrack(2, 'Hit two', 'B')] },
    '/audius/tracks/trending': { data: [{ id: 'a', title: 'Indie one' }, { id: 'b', title: 'Indie two' }] },
  });
  const { items } = await json('/discover/tracks');
  assert.deepEqual(items.map(i => i.provider), ['deezer', 'audius', 'deezer', 'audius']);
  assert.deepEqual(items.map(i => i.preview), [true, false, true, false]);
  assert.deepEqual(calls.find(c => c.pathname === '/deezer/chart/0/tracks').params, { limit: '14' });
  assert.deepEqual(calls.find(c => c.pathname === '/audius/tracks/trending').params, { app_name: 'AL1S_CINEMA' });
  assert.equal(calls.length, 2);
  assert.deepEqual((await json('/discover/tracks?genre=热门')).items, items);
});

test('trending keeps the full version of a chart duplicate before applying the limit', async t => {
  const { json } = await musicFixture(t, {
    '/deezer/chart/0/tracks': { data: [
      deezerTrack(1, '飞车', '罗大佑'),
      { ...deezerTrack(2, 'Other', 'Group'), album: { cover_medium: 'https://art.example/medium.jpg' } },
    ] },
    '/audius/tracks/trending': { data: [
      { id: 'first', title: 'Indie' },
      { id: 'full', title: '飛車', user: { name: '羅大佑' } },
    ] },
  });
  const { items } = await json('/discover/tracks?limit=3');
  assert.deepEqual(items.map(i => i.id), ['audius:full', 'audius:first', 'deezer:2']);
  assert.equal(items.at(-1).poster, 'https://art.example/medium.jpg');
  assert.equal((await json('/discover/tracks?limit=1')).items[0].id, 'audius:full');
});

test('artist and title can be searched together across scripts and in either order', async t => {
  const { dir, json } = await musicFixture(t, {
    '/deezer/search': { data: [deezerTrack(9, '晴天', '周杰伦')] },
    '/itunes/search': { results: [] },
    '/audius/tracks/search': { data: [] },
  });
  const name = '周杰倫 - 晴天.flac';
  await writeFile(path.join(dir, name), sample);
  await writeFile(path.join(dir, '周杰倫 - 稻香.mp3'), sample);
  for (const q of ['周杰伦 晴天', '晴天 - 周杰伦', '周杰倫晴天']) {
    const { items } = await json('/discover/tracks?q=' + encodeURIComponent(q));
    assert.deepEqual(items.map(i => i.id), ['vault:' + name]);
  }
});

test('genre browsing searches the pop catalogs and supported Audius genres', async t => {
  const { json, calls } = await musicFixture(t, {
    '/deezer/search': { data: [deezerTrack(1, 'Hit', 'A')] },
    '/itunes/search': { results: [itunesTrack(2, 'Another', 'B')] },
    '/audius/tracks/trending': { data: [{ id: 'a', title: 'Indie' }] },
  });
  const pop = await json('/discover/tracks?genre=Pop');
  assert.deepEqual(pop.items.map(i => i.provider).sort(), ['audius', 'deezer', 'itunes']);
  assert.equal(calls.find(c => c.pathname === '/audius/tracks/trending').params.genre, 'Pop');
  const chinese = await json('/discover/tracks?genre=华语');
  assert.deepEqual(chinese.items.map(i => i.provider).sort(), ['deezer', 'itunes']);
  assert.deepEqual(calls.filter(c => c.pathname === '/deezer/search').map(c => c.params.q), ['Pop', 'Mandopop']);
  assert.deepEqual(calls.filter(c => c.pathname === '/itunes/search').map(c => c.params.term), ['Pop', '华语流行']);
  assert.deepEqual((await json('/discover/tracks?genre=Mandopop')).items, chinese.items);
});

test('an iTunes outage keeps Deezer, Audius and matching local audio playable', async t => {
  const { dir, json } = await musicFixture(t, {
    '/itunes/search': 503,
    '/deezer/search': { data: [deezerTrack(1, 'Flying', 'A')] },
    '/audius/tracks/search': { data: [{ id: 'a', title: 'Flying High' }] },
  });
  await writeFile(path.join(dir, 'Flying Home.mp3'), sample);
  const result = await json('/discover/tracks?q=Flying');
  assert.equal(result.items[0].id, 'vault:Flying Home.mp3');
  assert.deepEqual(result.items.slice(1).map(i => i.provider).sort(), ['audius', 'deezer']);
  assert.notEqual(result.degraded, true);
});

test('an online outage still returns library matches by title, album and filename in either script', async t => {
  const { dir, json } = await musicFixture(t);
  const name = '錄音.flac';
  await writeFile(path.join(dir, name), sample);
  const id = 'vault:' + name;
  await json('/items/' + encodeURIComponent(id), 200, admin('PATCH', { title: '飛車', album: '音乐' }));
  for (const q of ['飞车', '音樂', '录音']) {
    const result = await json('/discover/tracks?q=' + encodeURIComponent(q));
    assert.equal(result.degraded, true);
    assert.deepEqual(result.items.map(i => i.id), [id]);
    assert.equal(result.items[0].preview, false);
  }
});

test('an empty search is distinct from failed or malformed upstream responses', async t => {
  const { json, calls } = await musicFixture(t, {
    '/deezer/search': { error: { message: 'Unavailable' } },
    '/audius/tracks/search': { data: null },
    '/itunes/search': ({ term }) => term === 'Missing' ? { results: [] } : 503,
  });
  const empty = await json('/discover/tracks?q=Missing');
  assert.deepEqual(empty.items, []);
  assert.notEqual(empty.degraded, true);
  assert.deepEqual(await json('/discover/tracks?q=Offline'), { ok: true, items: [], degraded: true });
  assert.equal(calls.length, 6);
});

test('Radio Browser fails over, filters insecure and malformed URLs and recognizes live HLS', async t => {
  const hls = 'https://example.org/radio.m3u8?id=1';
  const { json, calls } = await musicFixture(t, {
    '/bad/json/stations/search': 503,
    '/radio/json/stations/search': [
      { stationuuid: 'bad', url_resolved: 'http://example.org/plain', url: 'https://example.org/other' },
      { stationuuid: 'invalid', url: 'https://' },
      { stationuuid: 'a', name: ' FM One ', url_resolved: hls, countrycode: 'CN', tags: 'pop,jazz', bitrate: 128 },
      { stationuuid: 'b', name: 'FM Two', url: 'https://example.org/stream', codec: 'AAC', favicon: 'http://img.example/logo' },
    ],
  });
  const { items } = await json('/discover/radio?q=FM&tag=pop&country=CN&limit=2');
  assert.deepEqual(calls.map(c => c.pathname), ['/bad/json/stations/search', '/radio/json/stations/search']);
  assert.deepEqual(calls[1].params, {
    hidebroken: 'true', order: 'clickcount', reverse: 'true', limit: '4', name: 'FM', tag: 'pop', countrycode: 'CN',
  });
  assert.deepEqual(items.map(i => i.id), ['radio:a', 'radio:b']);
  const [first, second] = items;
  assert.equal(first.title, 'FM One');
  assert.equal(first.artist, 'CN · pop');
  assert.equal(first.format, 'hls');
  assert.equal(first.hlsUrl, hls);
  assert.equal(first.variants[0].mimeType, 'application/vnd.apple.mpegurl');
  assert.equal(first.variants[0].bitrateKbps, 128);
  assert.equal(second.format, 'aac');
  assert.equal(second.poster, '');
  const saved = await json('/streams', 201, admin('POST', { ...second, url: second.streamUrl }));
  assert.equal(saved.item.live, true);
  assert.equal(saved.item.kind, 'audio');
  assert.equal(saved.item.format, 'aac');
});

test('discovery outages degrade gracefully, retry on recovery and keep the 40 item limit', async t => {
  const ids = Array.from({ length: 45 }, (_, index) => index + 1);
  let offline = true;
  const { json } = await musicFixture(t, {
    '/audius/tracks/search': () => offline ? 503 : { data: ids.map(id => ({ id, title: 'Song A' + id })) },
    '/itunes/search': () => offline ? 503 : { results: ids.map(id => itunesTrack(id, 'Song I' + id, 'I')) },
    '/deezer/search': () => offline ? 503 : { data: ids.map(id => deezerTrack(id, 'Song D' + id, 'D')) },
    '/bad/json/stations/search': 503,
    '/radio/json/stations/search': 503,
  });
  const search = '/discover/tracks?q=Song&limit=100';
  for (const route of [search, '/discover/radio']) {
    const result = await json(route);
    assert.equal(result.degraded, true);
    assert.deepEqual(result.items, []);
  }
  offline = false;
  const { items } = await json(search);
  assert.equal(items.length, 40);
  for (const [provider, max] of [['audius', 12], ['deezer', 16], ['itunes', 16]]) {
    assert.ok(items.filter(i => i.provider === provider).length <= max);
  }
  assert.equal((await json('/discover/tracks?q=Song')).items.length, 24);
});

test('public lyrics search cleans numbered titles and prefers synced results near the track duration', async t => {
  const lyrics = '[00:01.00]Line';
  const { request, calls } = await musicFixture(t, {
    '/lrc/get': { syncedLyrics: ' ' + lyrics + '\n', plainLyrics: 'Other' },
    '/lrc/search': [
      { trackName: 'Song', duration: 80, syncedLyrics: 'Short' },
      { trackName: 'Song', duration: 199, plainLyrics: 'Plain' },
      { trackName: 'Song', duration: 201, syncedLyrics: lyrics },
    ],
  });
  for (const query of ['title=01%20飞车&artist=A&album=B&duration=198.6', 'q=Song&duration=199']) {
    const response = await request('/lyrics/search?' + query);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/plain;\s*charset=utf-8/i);
    assert.equal(await response.text(), lyrics);
  }
  assert.deepEqual(calls[0].params, { track_name: '飞车', artist_name: 'A', album_name: 'B', duration: '199' });
  assert.deepEqual(calls[1].params, { q: 'Song' });
});

test('LRCLIB retries a nonmatching Simplified search once in Traditional and keeps the lyric text', async t => {
  const lyrics = '[00:01.00]測試';
  const { request, calls } = await musicFixture(t, {
    '/lrc/search': ({ q }) => q === '飛車 羅大佑'
      ? [{ trackName: '飛車', artistName: '羅大佑', syncedLyrics: lyrics }]
      : [{ trackName: '其他歌曲', artistName: '罗大佑', syncedLyrics: 'Wrong song' }],
  });
  const route = '/lyrics/search?title=01%20飞车&artist=罗大佑';
  assert.equal(await (await request(route)).text(), lyrics);
  assert.equal(await (await request(route)).text(), lyrics);
  assert.deepEqual(calls.map(c => c.pathname), ['/lrc/get', '/lrc/search', '/lrc/search']);
  assert.deepEqual(calls.slice(1).map(c => c.params.q), ['飞车 罗大佑', '飛車 羅大佑']);
});

test('LRCLIB prefers the original script on ties but an exact album outweighs that bonus', async t => {
  const { request, calls } = await musicFixture(t, {
    '/lrc/search': [
      { trackName: '飛車', artistName: '羅大佑', albumName: '音樂', syncedLyrics: 'Traditional' },
      { trackName: '飞车', artistName: '罗大佑', syncedLyrics: 'Simplified' },
    ],
  });
  const route = '/lyrics/search?title=飞车&artist=罗大佑';
  assert.equal(await (await request(route)).text(), 'Simplified');
  assert.equal(await (await request(route + '&album=音乐')).text(), 'Traditional');
  assert.deepEqual(calls.filter(c => c.pathname === '/lrc/search').map(c => c.params.q), ['飞车 罗大佑', '飞车 罗大佑']);
});

test('missing audio lyrics fall back to LRCLIB search and persist across restarts', async t => {
  const lyrics = '[00:03.00]First';
  const { dir, cacheDir, request, json, calls, restart } = await musicFixture(t, {
    '/lrc/search': [{ trackName: 'Song', artistName: 'Artist', syncedLyrics: lyrics }],
  });
  const name = 'Artist - Song.flac';
  await writeFile(path.join(dir, name), sample);
  const id = 'vault:' + name;
  const route = '/lyrics/' + encodeURIComponent(id);
  assert.equal(await (await request(route)).text(), lyrics);
  assert.deepEqual(calls.map(c => c.pathname), ['/lrc/get', '/lrc/search']);
  assert.deepEqual(calls[1].params, { q: 'Song Artist' });
  const hash = createHash('sha256').update(id).digest('hex').slice(0, 32);
  assert.equal(await readFile(path.join(cacheDir, 'lyrics', hash + '.lrc'), 'utf8'), lyrics);
  await restart();
  assert.equal((await json('/library')).items[0].hasLyrics, true);
  assert.equal(await (await request(route)).text(), lyrics);
  assert.equal(calls.length, 2);
});

test('manual lyrics submitted during a slow LRCLIB fetch take precedence', { timeout: 5000 }, async t => {
  let signalLookup, releaseLookup;
  const started = new Promise(resolve => { signalLookup = resolve; });
  const paused = new Promise(resolve => { releaseLookup = resolve; });
  const { dir, request, json, restart } = await musicFixture(t, {
    '/lrc/search': async () => {
      signalLookup();
      await paused;
      return [{ trackName: 'Song', syncedLyrics: '[00:01.00]Automatic' }];
    },
  });
  await writeFile(path.join(dir, 'Song.mp3'), sample);
  const route = '/lyrics/vault:Song.mp3';
  const manual = '[00:00.50]Manual';
  const pending = request(route).then(response => response.text());
  let timer, received;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Manual lyrics blocked by upstream lookup')), 3000);
  });
  try {
    await Promise.race([started, deadline]);
    await Promise.race([json(route, 200, { method: 'POST', headers: auth, body: manual }), deadline]);
  } finally {
    clearTimeout(timer);
    releaseLookup();
    received = await pending;
  }
  assert.equal(received, manual);
  await restart();
  assert.equal(await (await request(route)).text(), manual);
});

test('LRCLIB misses are cached and videos never trigger a lyric lookup', async t => {
  const { dir, json, calls } = await musicFixture(t);
  await writeFile(path.join(dir, 'Unknown.mp3'), sample);
  await writeFile(path.join(dir, 'Film.mp4'), sample);
  await json('/lyrics/vault:Unknown.mp3', 404);
  await json('/lyrics/vault:Unknown.mp3', 404);
  await json('/lyrics/search?title=Unknown', 404);
  await json('/lyrics/vault:Film.mp4', 404);
  assert.deepEqual(calls.map(c => c.pathname), ['/lrc/search']);
});

test('metadata lookup merges, deduplicates and ranks same-title recordings by duration', async t => {
  const long = {
    trackName: '飞车', artistName: 'Group', collectionName: 'Concert', trackTimeMillis: 412690,
    releaseDate: '2016-08-12T00:00:00Z', artworkUrl100: 'http://art.example/100x100bb.jpg',
  };
  const close = {
    title: '飞车', length: 201000, 'artist-credit': [{ artist: { name: 'Singer' } }],
    releases: [{ id: 'release-id', title: 'Record', date: '2021-11-02' }],
  };
  const { json, calls, base } = await musicFixture(t, {
    '/itunes/search': { results: [{ ...long, artworkUrl100: '' }, long] },
    '/mb/recording/': { recordings: [close] },
  });
  const lookup = () => json('/metadata/lookup', 200, admin('POST', { filename: '01 飞车.flac', duration: 200 }));
  const { candidates } = await lookup();
  assert.deepEqual((await lookup()).candidates, candidates);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.find(c => c.pathname === '/itunes/search').params,
    { term: '飞车', entity: 'song', limit: '8', country: 'cn' });
  assert.deepEqual(calls.find(c => c.pathname === '/mb/recording/').params,
    { query: '(recording:"飞车" OR recording:"飛車")', fmt: 'json', limit: '6' });
  assert.deepEqual(candidates.map(c => c.source), ['musicbrainz', 'itunes']);
  const [first, second] = candidates;
  assert.ok(first.score > second.score);
  assert.deepEqual(musicFields(first), { title: '飞车', artist: 'Singer', album: 'Record' });
  assert.equal(first.durationSec, 201);
  assert.equal(first.poster, base + '/covers/release/release-id/front-500');
  assert.equal(first.releaseYear, 2021);
  assert.equal(second.durationSec, 413);
  assert.equal(second.poster, 'https://art.example/600x600bb.jpg');
  assert.equal(second.releaseYear, 2016);
});

test('01 飞车 at 261.7 seconds auto-matches the 262-second MusicBrainz recording 飛車', async t => {
  const { json, calls } = await musicFixture(t, {
    '/itunes/search': 503,
    '/mb/recording/': { recordings: [{
      title: '飛車', length: 262000, 'artist-credit': [{ name: '羅大佑' }],
      releases: [{ title: '首都', date: '1992' }],
    }] },
  });
  const { candidates: [top] } = await json('/metadata/lookup', 200, admin('POST', { title: '01 飞车', duration: 261.7 }));
  assert.deepEqual(musicFields(top), { title: '飛車', artist: '羅大佑', album: '首都' });
  assert.equal(top.source, 'musicbrainz');
  assert.equal(top.releaseYear, 1992);
  assert.equal(top.score, 80);
  assert.equal(canAutoApply(top), true);
  assert.equal(calls.length, 2);
});

test('metadata scoring distinguishes cross-script exact matches, original script and substrings', async t => {
  const { json } = await musicFixture(t, {
    '/itunes/search': { results: [
      { trackName: '飛車', artistName: '羅大佑', collectionName: '音樂' },
      { trackName: '飞车', artistName: '羅大佑', collectionName: 'A' },
      { trackName: '飛車', artistName: '罗大佑', collectionName: 'B' },
      { trackName: '飛車 (Live)', artistName: '羅大佑 & Friends', collectionName: '音樂精選' },
    ] },
    '/mb/recording/': { recordings: [] },
  });
  const body = { title: '飞车', artist: '罗大佑', album: '音乐' };
  const { candidates } = await json('/metadata/lookup', 200, admin('POST', body));
  assert.deepEqual(candidates.map(c => [c.album, c.score]), [
    ['音樂', 50 + 24 + 9], ['A', 50 + 4 + 24], ['B', 50 + 24 + 2], ['音樂精選', 32 + 12 + 5],
  ]);
});

test('canonical metadata duplicates prefer the query script in both directions even at 100 points', async t => {
  const simple = { title: '飞车', artist: '罗大佑', album: '音乐' };
  const traditional = { title: '飛車', artist: '羅大佑', album: '音樂' };
  const { json, calls } = await musicFixture(t, {
    '/itunes/search': { results: [
      { trackName: simple.title, artistName: simple.artist, collectionName: simple.album, trackTimeMillis: 262000 },
    ] },
    '/mb/recording/': { recordings: [{
      title: traditional.title, 'artist-credit': [{ name: traditional.artist }], length: 262000,
      releases: [{ title: traditional.album, id: 'cover-id' }],
    }] },
  });
  for (const song of [simple, traditional]) {
    for (const duration of [0, 262]) {
      const { candidates } = await json('/metadata/lookup', 200, admin('POST', { ...song, duration }));
      assert.equal(candidates.length, 1);
      assert.deepEqual(musicFields(candidates[0]), song);
      assert.equal(candidates[0].score, duration ? 100 : 89);
    }
  }
  assert.equal(calls.some(c => c.pathname === '/lrc/search'), false);
  const queries = calls.filter(c => c.pathname === '/mb/recording/').map(c => c.params.query);
  assert.equal(queries[0], '(recording:"飞车" OR recording:"飛車") AND (artist:"罗大佑" OR artist:"羅大佑")');
  assert.ok(queries.includes('(recording:"飛車" OR recording:"飞车") AND (artist:"羅大佑" OR artist:"罗大佑")'));
});

test('a weak MusicBrainz hit for 晴天 triggers LRCLIB fallback even when iTunes is offline', async t => {
  const { json, calls } = await musicFixture(t, {
    '/itunes/search': 503,
    '/mb/recording/': { recordings: [{ title: '周杰倫', 'artist-credit': [{ name: '周杰倫' }] }] },
    '/lrc/search': ({ q }) => q === '晴天 周杰倫'
      ? [{ trackName: '晴天', artistName: '周杰倫', albumName: '葉惠美', duration: 269 }] : [],
  });
  const body = { title: '晴天', artist: '周杰伦' };
  const { candidates } = await json('/metadata/lookup', 200, admin('POST', body));
  assert.deepEqual(candidates.map(c => c.source), ['lrclib', 'musicbrainz']);
  assert.deepEqual(musicFields(candidates[0]), { title: '晴天', artist: '周杰倫', album: '葉惠美' });
  assert.equal(canAutoApply(candidates[0]), true);
  assert.equal(canAutoApply(candidates[1]), false);
  assert.deepEqual(calls.filter(c => c.pathname === '/mb/recording/').map(c => c.params.query),
    ['recording:"晴天" AND (artist:"周杰伦" OR artist:"周杰倫")']);
  assert.deepEqual(calls.filter(c => c.pathname === '/lrc/search').map(c => c.params.q), ['晴天 周杰伦', '晴天 周杰倫']);
});

test('metadata keeps weak primary results when LRCLIB is unavailable', async t => {
  const { json, calls } = await musicFixture(t, {
    '/itunes/search': 503,
    '/mb/recording/': { recordings: [{ title: '飛車' }] },
    '/lrc/search': 503,
  });
  const { candidates } = await json('/metadata/lookup', 200, admin('POST', { title: '飞车' }));
  assert.deepEqual(candidates.map(c => [c.source, c.title, c.score]), [['musicbrainz', '飛車', 50]]);
  assert.equal(canAutoApply(candidates[0]), false);
  assert.equal(calls.filter(c => c.pathname === '/lrc/search').length, 1);
});

test('LRCLIB metadata matches Chinese volume numbers and stops at the first successful search', async t => {
  const { json, calls } = await musicFixture(t, {
    '/itunes/search': { results: [] },
    '/mb/recording/': { recordings: [] },
    '/lrc/search': [{ trackName: '母親Ⅰ', artistName: '羅大佑', albumName: '首都' }],
  });
  const { candidates: [top] } = await json('/metadata/lookup', 200, admin('POST', { title: '母亲1', artist: '罗大佑' }));
  assert.equal(top.title, '母親Ⅰ');
  assert.equal(top.score, 74);
  assert.equal(canAutoApply(top), true);
  assert.deepEqual(calls.filter(c => c.pathname === '/lrc/search').map(c => c.params.q), ['母亲1 罗大佑']);
});

test('MusicBrainz quotes and escapes Lucene syntax inside each original field', async t => {
  const { json, calls } = await musicFixture(t, {
    '/itunes/search': { results: [] },
    '/mb/recording/': { recordings: [] },
  });
  await json('/metadata/lookup', 200, admin('POST', { title: 'A/B "B": C + *', artist: 'Jane\\Doe' }));
  assert.equal(calls.find(c => c.pathname === '/mb/recording/').params.query,
    'recording:"A\\/B \\"B\\"\\: C \\+ \\*" AND artist:"Jane\\\\Doe"');
});

test('auto enrichment uses one available source, saves lyrics and protects local album art', async t => {
  const song = { title: '飞车', artist: 'Singer', album: 'Record' };
  const lyrics = '[00:01.00]First';
  const { dir, cacheDir, dataFile, json, request, calls, restart } = await musicFixture(t, {
    '/itunes/search': { results: [{
      trackName: song.title, artistName: song.artist, collectionName: song.album,
      trackTimeMillis: 201000, artworkUrl100: 'https://art.example/100x100bb.jpg',
    }] },
    '/mb/recording/': 503,
    '/lrc/get': { syncedLyrics: lyrics },
  });
  const name = '01 飞车.flac';
  const file = path.join(dir, name);
  await writeFile(file, sample);
  const info = await stat(file);
  const signature = info.size + ':' + info.mtimeMs;
  const hash = createHash('sha256').update(name + '\0' + signature).digest('hex').slice(0, 32);
  const probe = { signature, hash, probeVersion: 2, duration: 200, hasThumb: true, transcodeStatus: 'ready' };
  await mkdir(path.join(cacheDir, 'thumbs'), { recursive: true });
  await writeFile(path.join(cacheDir, 'thumbs', hash + '.webp'), sample);
  await writeFile(dataFile, JSON.stringify({ vaultMeta: { [name]: { probe } }, remoteItems: [] }));
  const id = encodeURIComponent('vault:' + name);
  const enrich = body => json('/items/' + id + '/enrich', 200, admin('POST', body));
  const result = await enrich({});
  assert.equal(result.matched, true);
  assert.deepEqual(musicFields(result.item), song);
  assert.equal(result.item.poster, '/media-thumbs/' + hash + '.webp');
  assert.equal(result.lyricsFound, true);
  assert.equal(result.item.hasLyrics, true);
  assert.deepEqual(calls.find(c => c.pathname === '/lrc/get').params,
    { track_name: song.title, artist_name: song.artist, album_name: song.album, duration: '200' });
  await restart();
  assert.deepEqual((await json('/library')).items[0], result.item);
  assert.equal(await (await request('/lyrics/' + id)).text(), lyrics);
  const candidate = { ...song, title: 'Revised', poster: 'https://art.example/other.jpg' };
  const edited = await enrich({ candidate, overwritePoster: true });
  assert.equal(edited.matched, true);
  assert.equal(edited.item.title, candidate.title);
  assert.equal(edited.item.poster, candidate.poster);
  assert.equal(calls.length, 3);
});

test('weak matches leave remote items intact and explicit candidates persist', async t => {
  const { json, restart } = await musicFixture(t, {
    '/itunes/search': { results: [{ trackName: 'Unrelated', artistName: 'Someone' }] },
    '/mb/recording/': { recordings: [] },
  });
  const { item } = await json('/streams', 201, admin('POST', { title: 'Untitled', url: 'https://cdn.example/clip.mp3' }));
  const route = '/items/' + encodeURIComponent(item.id) + '/enrich';
  const weak = await json(route, 200, admin('POST', { auto: true }));
  assert.equal(weak.matched, false);
  assert.deepEqual(musicFields(weak.item), musicFields(item));
  const candidate = { title: 'Song', artist: 'Artist', album: 'Album', poster: 'https://art.example/manual.jpg' };
  const edited = await json(route, 200, admin('POST', { candidate }));
  assert.deepEqual(musicFields(edited.item), musicFields(candidate));
  assert.equal(edited.item.poster, candidate.poster);
  await restart();
  assert.deepEqual((await json('/library')).items.find(i => i.id === item.id), edited.item);
});

test('a manual metadata edit during lookup cannot be overwritten by a stale result', { timeout: 5000 }, async t => {
  const route = '/items/vault:Artist%20-%20Song.mp3';
  let editStatus;
  const { dir, request, json, restart } = await musicFixture(t, {
    '/itunes/search': async () => {
      const edit = await request(route, { ...admin('PATCH', { artist: 'Manual' }), signal: AbortSignal.timeout(2000) })
        .catch(() => null);
      editStatus = edit?.status;
      await edit?.text();
      return { results: [{ trackName: 'Song', artistName: 'Artist', collectionName: 'Record' }] };
    },
    '/mb/recording/': { recordings: [] },
  });
  await writeFile(path.join(dir, 'Artist - Song.mp3'), sample);
  await json(route + '/enrich', 409, admin('POST', {}));
  assert.equal(editStatus, 200);
  await restart();
  assert.deepEqual(musicFields((await json('/library')).items[0]), { title: 'Song', artist: 'Manual', album: '' });
});

test('lyrics-only enrichment uses the saved remote duration and skips metadata providers', async t => {
  const { json, request, calls } = await musicFixture(t, { '/lrc/get': { plainLyrics: 'A line' } });
  const { item } = await json('/streams', 201, admin('POST', {
    title: 'Song', artist: 'Artist', duration: 209.6, kind: 'audio', url: 'https://example.org/stream',
  }));
  const result = await json('/items/' + item.id + '/enrich', 200, admin('POST', { auto: false }));
  assert.equal(result.matched, false);
  assert.equal(result.lyricsFound, true);
  assert.equal(await (await request('/lyrics/' + item.id)).text(), 'A line');
  assert.deepEqual(calls.map(c => [c.pathname, c.params.duration]), [['/lrc/get', '210']]);
});

test('batch enrichment defaults to incomplete vault audio and stores metadata and lyrics', async t => {
  const { json, dir, calls, restart, request } = await musicFixture(t, {
    '/itunes/search': { results: [{ trackName: 'Song', artistName: 'Artist', collectionName: 'Record' }] },
    '/mb/recording/': { recordings: [] },
    '/lrc/get': { plainLyrics: 'First line' },
  });
  const name = 'Artist - Song.mp3';
  for (const file of [name, 'Artist - Album - Other.flac', 'Film.mp4']) await writeFile(path.join(dir, file), sample);
  const result = await json('/library/enrich', 200, admin('POST', {}));
  assert.deepEqual(result.updatedIds, ['vault:' + name]);
  assert.equal(result.updatedCount, 1);
  assert.ok(Number.isInteger(result.skippedCount));
  await restart();
  const track = (await json('/library')).items.find(i => i.filename === name);
  assert.deepEqual(musicFields(track), { title: 'Song', artist: 'Artist', album: 'Record' });
  assert.equal(track.hasLyrics, true);
  assert.equal(await (await request('/lyrics/' + encodeURIComponent(track.id))).text(), 'First line');
  assert.equal(calls.length, 3);
});

test('batch enrichment respects selected IDs, limits work to 30 and can resume with onlyMissing', async t => {
  const { json, dir } = await musicFixture(t, {
    '/itunes/search': { results: [{ trackName: 'Song', artistName: 'Artist', collectionName: 'Record' }] },
    '/mb/recording/': { recordings: [] },
  });
  const names = Array.from({ length: 32 }, (_, index) => (index + 1) + ' Artist - Song.mp3');
  await Promise.all(names.map(name => writeFile(path.join(dir, name), sample)));
  const ids = names.slice(1).map(name => 'vault:' + name);
  const batch = () => json('/library/enrich', 200, admin('POST', { ids, onlyMissing: true }));
  const first = await batch();
  assert.equal(first.updatedCount, 30);
  assert.equal(first.skippedCount, 1);
  assert.equal(new Set(first.updatedIds).size, 30);
  assert.ok(first.updatedIds.every(id => ids.includes(id)));
  const next = await batch();
  assert.deepEqual(next.updatedIds, ids.filter(id => !first.updatedIds.includes(id)));
  const { items } = await json('/library');
  assert.equal(items.find(i => i.filename === names[0]).album, '');
  assert.equal(items.filter(i => ids.includes(i.id) && i.album === 'Record').length, 31);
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
  const url = await listenLoopback(t, server);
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
