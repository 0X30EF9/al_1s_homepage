import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, unlink } from 'node:fs/promises';
import path from 'node:path';
import { createTranscoder, PROBE_VERSION } from './transcoder.mjs';
import {
  atomicWrite, checkedDir, digest, extension, fail, fileInfo, fingerprint, json, limitedBody,
  metadata, mimeTypes, nonEmpty, parseMediaName, validName, vaultPath,
} from './media-utils.mjs';

const LYRICS_LIMIT = 256 * 1024;
const hlsMime = 'application/vnd.apple.mpegurl';

function defaults() {
  const now = new Date().toISOString();
  return {
    vaultMeta: {
      'teleop-demo.mp4': {
        title: 'VR 6DoF 机械臂遥操作实录', subtitle: '实机拍摄 · 1280×720 · C++ 高频位姿映射',
        category: '实拍', poster: '', updatedAt: now,
      },
    },
    remoteItems: [
      {
        id: 'remote:outfoxing', kind: 'audio', format: 'mp3', title: 'Outfoxing the Fox',
        artist: 'Kevin MacLeod', album: 'Miami Nights', category: '音乐',
        subtitle: 'Kevin MacLeod (incompetech.com) · CC BY 4.0 · https://creativecommons.org/licenses/by/4.0/',
        streamUrl: 'https://mdn.github.io/webaudio-examples/audio-basics/outfoxing.mp3',
        poster: '', live: false, createdAt: now,
      },
      {
        kind: 'video', format: 'hls', category: 'HLS 影院', poster: '', live: false, createdAt: now,
        id: 'remote:mux-bbb', title: 'Big Buck Bunny · 多码率 HLS 测试流',
        subtitle: 'Mux 公开自适应码率演示流 (ABR)',
        streamUrl: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
      },
    ],
  };
}

function createCatalog(mediaDir, dataFile) {
  let current;
  let pending = Promise.resolve();
  const readers = new Set();

  async function load() {
    await mkdir(mediaDir, { recursive: true });
    await mkdir(path.dirname(dataFile), { recursive: true });
    try {
      const data = JSON.parse(await readFile(dataFile, 'utf8'));
      if (!data?.vaultMeta || typeof data.vaultMeta !== 'object' ||
          Array.isArray(data.vaultMeta) || !Array.isArray(data.remoteItems)) {
        throw new Error('Invalid media catalog');
      }
      return data;
    } catch (error) {
      if (error.code === 'ENOENT') return defaults();
      throw error;
    }
  }

  function read() {
    current ??= load().catch(error => {
      current = undefined;
      throw error;
    });
    return current;
  }

  async function save(data) {
    await atomicWrite(dataFile, JSON.stringify(data) + '\n');
    current = Promise.resolve(data);
  }

  // Readers can scan or open files concurrently. Keep name reservations and
  // catalog changes invisible to them. Streaming from an open fd holds no lock.
  async function inspect(operation) {
    const task = pending.then(operation);
    readers.add(task);
    try {
      return await task;
    } finally {
      readers.delete(task);
    }
  }

  function update(change) {
    const task = Promise.allSettled([pending, ...readers]).then(async () => {
      const draft = structuredClone(await read());
      const { result, rollback, cleanup } = await change(draft);
      try {
        await save(draft);
      } catch (error) {
        await rollback?.();
        throw error;
      }
      await cleanup?.();
      return result;
    });
    pending = task.catch(() => {});
    return task;
  }

  return { read, inspect, update };
}

export function newRemote(data) {
  const fields = metadata(data);
  if (!fields.title) fail(400, '需要媒体标题');
  const url = typeof data.url === 'string' ? data.url.trim() : '';
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    fail(400, '无效的媒体地址');
  }
  if (!/^https?:\/\//i.test(url) || !['http:', 'https:'].includes(parsed.protocol)) {
    fail(400, '仅支持 HTTP 或 HTTPS 地址');
  }
  const format = /\.m3u8/i.test(url) ? 'hls' : extension(parsed.pathname) || 'stream';
  const kind = mimeTypes.get(format)?.startsWith('audio/') ? 'audio' : 'video';
  return {
    id: 'remote:' + randomUUID(), kind, format, streamUrl: url, subtitle: '', poster: '',
    category: format === 'hls' ? 'HLS 影院' : '网络流', live: false, ...fields,
    createdAt: new Date().toISOString(),
  };
}

function hashOf(key) {
  return digest(key).toString('hex').slice(0, 32);
}

function applyVaultEdits(meta, edits) {
  // Old upload forms stored unintentional blanks. Only PATCH records a clear.
  const cleared = new Set(meta.clearedFields);
  for (const [key, value] of Object.entries(edits)) {
    if (value === '') cleared.add(key);
    else cleared.delete(key);
  }
  if (cleared.size) meta.clearedFields = [...cleared];
  else delete meta.clearedFields;
  Object.assign(meta, edits, { updatedAt: new Date().toISOString() });
}

function siblingName(filename) {
  return path.parse(filename).name + '.lrc';
}

async function regularFile(file) {
  try {
    return await fileInfo(file);
  } catch (error) {
    if (error.status === 404 || error.status === 403) return null;
    throw error;
  }
}

async function uploadedLyrics(cacheDir, id) {
  const dir = await checkedDir(cacheDir, 'lyrics').catch(error => {
    if (error.status !== 404) throw error;
  });
  if (!dir) return null;
  const file = path.join(dir, hashOf(id) + '.lrc');
  return await regularFile(file) ? file : null;
}

async function purgeOutputs(cacheDir, hash) {
  if (!/^[0-9a-f]{32}$/.test(hash)) return;
  for (const group of ['audio', 'hls', 'thumbs']) {
    try {
      const dir = await checkedDir(cacheDir, group);
      const target = path.join(dir, hash + (group === 'thumbs' ? '.webp' : ''));
      await rm(target, { recursive: group !== 'thumbs', force: true });
    } catch (error) {
      if (error.status !== 404) throw error;
    }
  }
}

export function createLibrary({
  mediaDir, dataFile, cacheDir, apiPrefix, audioPrefix, hlsPrefix, thumbPrefix,
  ffmpegPath, ffprobePath,
}) {
  const catalog = createCatalog(mediaDir, dataFile);

  const transcoder = createTranscoder({
    cacheDir, ffmpegPath, ffprobePath,
    async onResult({ file, filename, signature, hash }, result) {
      await catalog.update(async draft => {
        const info = await regularFile(file);
        // A replacement or deletion may have happened while FFmpeg was running.
        if (!info || fingerprint(filename, info).signature !== signature) {
          return { cleanup: () => purgeOutputs(cacheDir, hash) };
        }
        const meta = draft.vaultMeta[filename] ??= {};
        const previous = meta.probe?.hash;
        meta.probe = { ...result, signature, hash };
        return { cleanup: previous && previous !== hash ? () => purgeOutputs(cacheDir, previous) : undefined };
      });
    },
  });

  async function lyricsFile(id, filename) {
    const uploaded = await uploadedLyrics(cacheDir, id);
    if (uploaded || !filename) return uploaded;
    const sibling = path.join(mediaDir, siblingName(filename));
    return await regularFile(sibling) ? sibling : null;
  }

  async function lyrics(req, res, id) {
    const chunks = [];
    if (req.method === 'POST') {
      for await (const chunk of limitedBody(req, LYRICS_LIMIT)) chunks.push(chunk);
    }
    return catalog.inspect(async () => {
      let filename;
      if (id.startsWith('vault:')) {
        filename = id.slice('vault:'.length);
        await fileInfo(vaultPath(mediaDir, filename));
      } else if (!(await catalog.read()).remoteItems.some(entry => entry.id === id)) {
        fail(404, '媒体不存在');
      }
      if (req.method === 'POST') {
        await mkdir(path.join(cacheDir, 'lyrics'), { recursive: true });
        const dir = await checkedDir(cacheDir, 'lyrics');
        await atomicWrite(path.join(dir, hashOf(id) + '.lrc'), Buffer.concat(chunks));
        return json(res, 200, { ok: true });
      }
      const file = await lyricsFile(id, filename);
      if (!file) fail(404, '歌词不存在');
      if ((await fileInfo(file)).size > LYRICS_LIMIT) fail(413, '歌词文件过大');
      const data = await readFile(file);
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  }

  function present(item, probe, hasLyrics) {
    const { id, kind, mimeType, streamUrl } = item;
    const { hash, duration = 0, width = 0, height = 0, bitrateKbps = 0, sampleRate = 0, codec = '' } = probe;
    const variants = [];
    if (probe.hasAudio) {
      for (const rate of [96, 192]) {
        variants.push({
          id: rate + 'k', label: rate === 96 ? '流畅 96k' : '高音质 192k',
          url: audioPrefix + '/' + hash + '/' + rate + 'k.m4a',
          bitrateKbps: rate, mimeType: 'audio/mp4',
        });
      }
    }
    const hlsUrl = probe.hasHls ? hlsPrefix + '/' + hash + '/master.m3u8'
      : item.format === 'hls' ? streamUrl : '';
    if (probe.hasHls) variants.push({ id: 'hls', label: '自适应画质', url: hlsUrl, mimeType: hlsMime });
    variants.push({
      id: 'original', label: kind === 'audio' && ['flac', 'wav'].includes(item.format) ? '无损原音' : '原始流',
      url: streamUrl, mimeType, bitrateKbps,
    });
    return {
      artist: '', album: '', filename: '', subtitle: '', category: '', live: false, sizeBytes: 0,
      ...item, duration, width, height, bitrateKbps, sampleRate, codec, variants, hlsUrl,
      poster: item.poster || (probe.hasThumb ? thumbPrefix + '/' + hash + '.webp' : ''),
      waveform: probe.waveform ?? [], hasLyrics, lyricsUrl: apiPrefix + '/lyrics/' + encodeURIComponent(id),
      transcodeStatus: probe.transcodeStatus ?? 'skipped',
    };
  }

  async function describe(filename, info, meta = {}, lyricsIndex) {
    await transcoder.ready;
    const { hash, signature } = fingerprint(filename, info);
    const format = extension(filename);
    const mimeType = mimeTypes.get(format);
    const kind = mimeType.split('/')[0];
    const id = 'vault:' + filename;
    const cached = meta.probe?.signature === signature && meta.probe.hash === hash ? meta.probe : null;
    const job = { filename, file: vaultPath(mediaDir, filename), hash, signature, kind };
    let probe = cached;
    if (!cached?.transcodeStatus) {
      // A successful upload probe is already usable, even before encoding starts.
      const prepared = cached?.probeVersion === PROBE_VERSION && cached.streams ? cached : undefined;
      probe = { ...cached, transcodeStatus: transcoder.enqueue({ ...job, prepared }) };
    } else if ((cached.probeVersion ?? 0) < PROBE_VERSION) {
      transcoder.enqueue({ ...job, refresh: cached });
    }
    const parsed = parseMediaName(filename, meta.connectorPath);
    function field(key, fallback) {
      const explicit = nonEmpty(meta[key]);
      if (explicit || meta.clearedFields?.includes(key)) return explicit;
      return nonEmpty(probe[key]) || fallback;
    }
    const hasLyrics = lyricsIndex ? lyricsIndex(id, filename) : Boolean(await lyricsFile(id, filename));
    return present({
      id, source: 'vault', filename, kind, format, mimeType, sizeBytes: info.size,
      title: field('title', parsed.title), artist: field('artist', parsed.artist), album: field('album', parsed.album),
      subtitle: meta.subtitle ?? '', category: field('category', kind === 'audio' ? '音频' : '视频'),
      streamUrl: apiPrefix + '/stream/' + encodeURIComponent(filename),
      poster: meta.poster, live: meta.live ?? false, createdAt: info.mtime.toISOString(),
    }, probe, hasLyrics);
  }

  async function remoteItem(entry, lyricsIndex) {
    const mimeType = entry.format === 'hls' ? hlsMime : mimeTypes.get(entry.format) ?? 'application/octet-stream';
    const hasLyrics = lyricsIndex ? lyricsIndex(entry.id) : Boolean(await lyricsFile(entry.id));
    return present({ ...entry, source: 'remote', mimeType }, {}, hasLyrics);
  }

  async function scan() {
    await transcoder.ready;
    return catalog.inspect(async () => {
      const data = await catalog.read();
      const entries = await readdir(mediaDir, { withFileTypes: true });
      const names = entries.filter(e => e.isFile()).map(e => e.name);
      const siblings = new Set(names.filter(name => name.endsWith('.lrc')));
      const lyricDir = await checkedDir(cacheDir, 'lyrics').catch(error => {
        if (error.status !== 404) throw error;
      });
      const lyrics = lyricDir ? await readdir(lyricDir, { withFileTypes: true }) : [];
      const uploaded = new Set(lyrics.filter(e => e.isFile()).map(e => e.name));
      const hasLyrics = (id, filename) => Boolean(
        (uploaded.size && uploaded.has(hashOf(id) + '.lrc')) || (filename && siblings.has(siblingName(filename)))
      );
      const files = [];
      const media = names.filter(validName);
      // Bound outstanding stat calls, so a large vault doesn't crowd out playback.
      for (let offset = 0; offset < media.length; offset += 32) {
        const batch = await Promise.all(media.slice(offset, offset + 32).map(async name => {
          const info = await regularFile(vaultPath(mediaDir, name));
          if (info) return describe(name, info, data.vaultMeta[name], hasLyrics);
        }));
        files.push(...batch.filter(Boolean));
      }
      files.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const remotes = await Promise.all(data.remoteItems.map(entry => remoteItem(entry, hasLyrics)));
      const items = [...files, ...remotes];
      return {
        items, categories: [...new Set(items.map(item => item.category).filter(Boolean))],
        stats: {
          total: items.length, vaultCount: files.length, remoteCount: remotes.length,
          totalVaultBytes: files.reduce((sum, item) => sum + item.sizeBytes, 0),
        },
      };
    });
  }

  function addRemote(entry) {
    return catalog.update(async draft => {
      draft.remoteItems.unshift(entry);
      return { result: await remoteItem(entry) };
    });
  }

  function mount({ filename, connectorId, connectorPath, streamUrl, sizeBytes, ...fields }) {
    const format = extension(filename);
    const kind = mimeTypes.get(format).split('/')[0];
    return addRemote({
      id: 'remote:' + randomUUID(), kind, format, filename, connectorId, connectorPath,
      streamUrl, sizeBytes: sizeBytes ?? 0, category: '云盘',
      ...parseMediaName(filename, connectorPath), ...metadata(fields, { omitBlank: true }),
      createdAt: new Date().toISOString(),
    });
  }

  async function isMounted(connectorId, connectorPath) {
    const data = await catalog.read();
    return data.remoteItems.some(item => item.connectorId === connectorId && item.connectorPath === connectorPath);
  }

  async function removeLyrics(id) {
    const file = await uploadedLyrics(cacheDir, id);
    if (file) await unlink(file);
  }

  function change(id, edits) {
    return catalog.update(async draft => {
      if (id.startsWith('vault:')) {
        const filename = id.slice('vault:'.length);
        const file = vaultPath(mediaDir, filename);
        const info = await fileInfo(file);
        if (edits) {
          const meta = draft.vaultMeta[filename] ??= {};
          applyVaultEdits(meta, edits);
          return { result: { item: await describe(filename, info, meta) } };
        }
        // Keep the bytes recoverable until the catalog rename succeeds.
        const trash = path.join(mediaDir, '.' + randomUUID() + '.part');
        await rename(file, trash);
        const hash = draft.vaultMeta[filename]?.probe?.hash;
        delete draft.vaultMeta[filename];
        return {
          result: { deletedId: id }, rollback: () => rename(trash, file),
          async cleanup() {
            transcoder.cancel(filename);
            await unlink(trash);
            await removeLyrics(id);
            if (hash) await purgeOutputs(cacheDir, hash);
          },
        };
      }
      const index = draft.remoteItems.findIndex(entry => entry.id === id);
      if (index < 0) fail(404, '媒体不存在');
      if (!edits) {
        draft.remoteItems.splice(index, 1);
        return { result: { deletedId: id }, cleanup: () => removeLyrics(id) };
      }
      const entry = Object.assign(draft.remoteItems[index], edits);
      return { result: { item: await remoteItem(entry) } };
    });
  }

  return { catalog, transcoder, describe, scan, change, lyrics, addRemote, mount, isMounted };
}
