import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, unlink } from 'node:fs/promises';
import path from 'node:path';
import { canAutoApply } from './discover.mjs';
import { createTranscoder, PROBE_VERSION } from './transcoder.mjs';
import {
  atomicWrite, checkedDir, digest, extension, fail, fileInfo, fingerprint, limitedBody,
  LYRICS_LIMIT, metadata, mimeTypes, nonEmpty, parseMediaName, validName, vaultPath,
} from './media-utils.mjs';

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

  function exclusive(operation) {
    const task = Promise.allSettled([pending, ...readers]).then(operation);
    pending = task.catch(() => {});
    return task;
  }

  function update(change) {
    return exclusive(async () => {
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
  }

  return { read, inspect, exclusive, update };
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
  if (data.kind !== undefined && !['audio', 'video'].includes(data.kind)) fail(400, '无效的媒体类型');
  const explicit = nonEmpty(data.format).toLowerCase();
  if (data.format !== undefined && !/^[a-z0-9][a-z0-9.+_-]{0,31}$/.test(explicit)) fail(400, '无效的媒体格式');
  const inferred = /\.m3u8/i.test(url) ? 'hls' : extension(parsed.pathname) || 'stream';
  const format = explicit === 'm3u8' ? 'hls' : explicit || inferred;
  const kind = data.kind ?? (mimeTypes.get(format)?.startsWith('audio/') ? 'audio' : 'video');
  const duration = Number.isFinite(data.duration) && data.duration > 0 ? data.duration : 0;
  return {
    id: 'remote:' + randomUUID(), kind, format, duration, streamUrl: url, subtitle: '', poster: '',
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
  discover, mediaDir, dataFile, cacheDir, apiPrefix, audioPrefix, hlsPrefix, thumbPrefix,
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

  async function resolveItem(data, id) {
    if (id.startsWith('vault:')) {
      const filename = id.slice('vault:'.length);
      const info = await fileInfo(vaultPath(mediaDir, filename));
      const meta = data.vaultMeta[filename];
      const item = await describe(filename, info, meta);
      return { item, hash: fingerprint(filename, info).hash };
    }
    const entry = data.remoteItems.find(item => item.id === id);
    if (!entry) fail(404, '媒体不存在');
    return { item: await remoteItem(entry) };
  }

  function snapshot(id) {
    return catalog.inspect(async () => resolveItem(await catalog.read(), id));
  }

  function sameTrack(before, after) {
    return before.hash === after.hash && ['title', 'artist', 'album'].every(key =>
      before.item[key] === after.item[key]);
  }

  async function writeLyrics(id, text) {
    await mkdir(path.join(cacheDir, 'lyrics'), { recursive: true });
    const dir = await checkedDir(cacheDir, 'lyrics');
    await atomicWrite(path.join(dir, hashOf(id) + '.lrc'), text);
  }

  async function saveLyrics(id, req) {
    const chunks = [];
    for await (const chunk of limitedBody(req, LYRICS_LIMIT)) chunks.push(chunk);
    await catalog.exclusive(async () => {
      await resolveItem(await catalog.read(), id);
      await writeLyrics(id, Buffer.concat(chunks));
    });
  }

  async function ensureLyrics(state) {
    const { item } = state;
    if (item.hasLyrics || item.kind !== 'audio') return item;
    // Keep network waits outside the catalog lock. A manual upload, sibling
    // file or changed song must take precedence when a slow lookup returns.
    const { title, artist, album, duration } = item;
    const result = await discover.lookupLyrics({ title, artist, album, duration });
    if (!result) return item;
    return catalog.exclusive(async () => {
      const current = await resolveItem(await catalog.read(), item.id);
      if (current.item.hasLyrics || !sameTrack(state, current)) return current.item;
      await writeLyrics(item.id, result.text);
      return { ...current.item, hasLyrics: true };
    });
  }

  async function getLyrics(id) {
    const item = await ensureLyrics(await snapshot(id));
    return catalog.inspect(async () => {
      const file = await lyricsFile(id, item.source === 'vault' ? item.filename : undefined);
      if (!file) return null;
      if ((await fileInfo(file)).size > LYRICS_LIMIT) fail(413, '歌词文件过大');
      return readFile(file);
    });
  }

  function present(item, probe, hasLyrics) {
    const { id, kind, mimeType, streamUrl } = item;
    const { hash, duration = item.duration ?? 0, width = 0, height = 0, bitrateKbps = 0, sampleRate = 0, codec = '' } = probe;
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
    const mimeType = entry.format === 'hls' ? hlsMime : mimeTypes.get(entry.format) ??
      (entry.kind === 'audio' ? 'audio/mpeg' : 'application/octet-stream');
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

  function change(id, edits, expected) {
    return catalog.update(async draft => {
      if (expected) {
        const current = await resolveItem(draft, id);
        if (!sameTrack(expected, current) || (edits.poster && expected.item.poster !== current.item.poster)) {
          fail(409, '媒体信息已更改，请重新匹配');
        }
      }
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

  async function enrichTrack(id, { candidate, auto = true, overwritePoster = false }, onlyMissing = false) {
    if (typeof auto !== 'boolean' || typeof overwritePoster !== 'boolean' ||
        (candidate != null && (typeof candidate !== 'object' || Array.isArray(candidate)))) {
      fail(400, '无效的匹配参数');
    }
    const state = await snapshot(id);
    const original = state.item;
    if (!candidate && auto) {
      const [best] = await discover.lookupMetadata(original);
      if (canAutoApply(best)) candidate = best;
    }

    // Never copy provider-specific fields, arbitrary keys or blanks into the catalog.
    const fields = {};
    for (const key of ['title', 'artist', 'album', 'poster']) {
      if (candidate && Object.hasOwn(candidate, key)) fields[key] = candidate[key];
    }
    const edits = metadata(fields, { omitBlank: true });
    const matched = Object.keys(edits).length > 0;
    for (const key of Object.keys(edits)) {
      const preserve = key === 'poster' ? !overwritePoster : onlyMissing;
      if (edits[key] === original[key] || (preserve && original[key])) delete edits[key];
    }
    const changed = Object.keys(edits).length > 0;
    if (changed) {
      const { item } = await change(id, edits, state);
      state.item = item;
    }
    const item = await ensureLyrics(state);
    return {
      result: { item, matched, lyricsFound: item.hasLyrics },
      updated: changed || (!original.hasLyrics && item.hasLyrics),
    };
  }

  async function enrich(id, body) {
    return (await enrichTrack(id, body)).result;
  }

  async function enrichMany({ ids, onlyMissing = ids === undefined }) {
    if (typeof onlyMissing !== 'boolean' || (ids !== undefined &&
        (!Array.isArray(ids) || ids.some(id => !nonEmpty(id))))) fail(400, '无效的批量匹配参数');
    const selected = ids && new Set(ids);
    const { items } = await scan();
    const targets = items.filter(item => item.kind === 'audio' &&
      (selected ? selected.has(item.id) : item.source === 'vault') &&
      (!onlyMissing || !item.artist || !item.album));
    const updatedIds = [];
    for (const { id } of targets.slice(0, 30)) {
      try {
        const { updated } = await enrichTrack(id, {}, onlyMissing);
        if (updated) updatedIds.push(id);
      } catch (error) {
        // A concurrent removal or manual edit skips just that track.
        if (error.status !== 404 && error.status !== 409) throw error;
      }
    }
    return { updatedCount: updatedIds.length, updatedIds, skippedCount: targets.length - updatedIds.length };
  }

  return {
    catalog, transcoder, describe, scan, change, getLyrics, saveLyrics, enrich, enrichMany,
    addRemote, mount, isMounted,
  };
}
