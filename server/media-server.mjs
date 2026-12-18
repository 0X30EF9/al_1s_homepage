import { timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzip } from 'node:zlib';
import { createConnectors } from './connectors.mjs';
import { createDiscover } from './discover.mjs';
import { createLibrary, newRemote } from './media-library.mjs';
import { createUploads } from './uploads.mjs';
import {
  checkedDir, decode, digest, extension, fail, fileInfo, json, metadata, mimeTypes, readJson, vaultPath,
} from './media-utils.mjs';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,X-Admin-Key,X-File-Name,X-Media-Title,X-Media-Subtitle,X-Media-Category,X-Media-Artist,X-Media-Album,Range,If-Range,If-None-Match',
  'Access-Control-Expose-Headers': 'Content-Range,Accept-Ranges,ETag',
};

function sendLyrics(res, text) {
  if (text == null) fail(404, '歌词不存在');
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(text);
}

function sendLibrary(req, res, listing) {
  const body = Buffer.from(JSON.stringify({ ok: true, ...listing }));
  const tag = 'W/"' + digest(body).toString('hex') + '"';
  res.setHeader('ETag', tag);
  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('Cache-Control', 'no-cache');
  if (req.headers['if-none-match'] === tag) {
    res.writeHead(304);
    return res.end();
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  // Waveforms and repeated variant URLs compress well even at the fastest level.
  const acceptsGzip = req.headers['accept-encoding']?.toLowerCase().split(',').some(value => {
    const [encoding, weight = '1'] = value.trim().split(/\s*;\s*q=/);
    return encoding === 'gzip' && Number(weight) > 0;
  });
  if (!acceptsGzip || body.length < 1024) return res.end(body);
  gzip(body, { level: 1 }, (error, compressed) => {
    if (res.destroyed) return;
    if (error) return res.end(body);
    res.setHeader('Content-Encoding', 'gzip');
    res.end(compressed);
  });
}

function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || !size || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return start <= end ? { start, end } : null;
}

async function streamFile(req, res, file, mimeType, redirect) {
  await fileInfo(file);
  if (redirect) {
    res.writeHead(200, {
      'Content-Type': mimeType, 'Content-Disposition': 'inline', 'Cache-Control': 'public, max-age=3600',
      'X-Accel-Redirect': redirect,
    });
    return res.end();
  }
  // Refuse symlinks even if the directory entry changes after lstat on Linux.
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const handle = await open(file, flags).catch(error => {
    if (error.code === 'ENOENT') fail(404, '媒体不存在');
    if (error.code === 'ELOOP') fail(403, '禁止访问符号链接');
    throw error;
  });
  let stream;
  try {
    const info = await handle.stat();
    if (!info.isFile()) fail(404, '媒体不存在');
    if (res.destroyed) return;
    const { size } = info;
    const range = req.headers.range;
    const headers = {
      'Accept-Ranges': 'bytes', 'Content-Type': mimeType,
      'Cache-Control': 'public, max-age=3600',
      ETag: '"' + info.ino + '-' + size + '-' + info.mtimeMs + '"',
    };
    const bounds = range === undefined ? { start: 0, end: size - 1 } : byteRange(range, size);
    if (!bounds) {
      res.writeHead(416, { 'Accept-Ranges': 'bytes', 'Content-Range': 'bytes */' + size, 'Content-Length': 0 });
      return res.end();
    }
    const { start, end } = bounds;
    headers['Content-Length'] = end - start + 1;
    if (range !== undefined) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
    res.writeHead(range === undefined ? 200 : 206, headers);
    if (req.method === 'HEAD' || !size) return res.end();

    stream = handle.createReadStream(bounds);
    stream.on('error', () => res.destroy());
    res.once('close', () => stream.destroy());
    stream.pipe(res);
  } finally {
    // createReadStream owns the descriptor once streaming starts.
    if (!stream) await handle.close();
  }
}

const cacheTypes = {
  webp: 'image/webp', m4a: 'audio/mp4', m3u8: 'application/vnd.apple.mpegurl', ts: 'video/mp2t',
};

async function serveCache(req, res, cacheDir, group, resource) {
  const patterns = {
    thumbs: /^[a-f0-9]{32}\.webp$/,
    audio: /^[a-f0-9]{32}\/(?:96k|192k)\.m4a$/,
    hls: /^[a-f0-9]{32}\/(?:master\.m3u8|(?:360|480|720)p(?:\.m3u8|-\d{5,}\.ts))$/,
  };
  if (!patterns[group].test(resource)) fail(400, '无效的缓存路径');
  let dir = await checkedDir(cacheDir, group);
  const parts = resource.split('/');
  if (parts.length === 2) dir = await checkedDir(dir, parts[0]);
  return streamFile(req, res, path.join(dir, parts.at(-1)), cacheTypes[extension(resource)]);
}

function prefix(value) {
  return value.replace(/\/+$/, '');
}

/** Returns an unbound http.Server. Use start() for configured binding or listen() for tests. */
export function createMediaServer(options = {}) {
  const {
    HOST = process.env.HOST || '127.0.0.1',
    PORT = Number(process.env.PORT || 8090),
    MEDIA_DIR = process.env.MEDIA_DIR || '/var/www/media-vault',
    DATA_FILE = process.env.DATA_FILE || path.join(MEDIA_DIR, '.catalog.json'),
    CONNECTORS_FILE = process.env.CONNECTORS_FILE || path.join(MEDIA_DIR, '.connectors.json'),
    CACHE_DIR = process.env.CACHE_DIR || '/var/www/media-cache',
    ADMIN_KEY = process.env.MEDIA_ADMIN_KEY || 'al1s-cinema',
    MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 1024),
    API_PREFIX = process.env.API_PREFIX || '/media-api',
    HLS_PREFIX = process.env.HLS_PREFIX || '/media-hls',
    AUDIO_PREFIX = process.env.AUDIO_PREFIX || '/media-audio',
    THUMB_PREFIX = process.env.THUMB_PREFIX || '/media-thumbs',
    USE_X_ACCEL = process.env.USE_X_ACCEL,
    X_ACCEL_VAULT_PREFIX = process.env.X_ACCEL_VAULT_PREFIX || '/media-vault-internal',
    FFMPEG_PATH = process.env.FFMPEG_PATH,
    FFPROBE_PATH = process.env.FFPROBE_PATH,
  } = options;
  const mediaDir = path.resolve(MEDIA_DIR);
  const cacheDir = path.resolve(CACHE_DIR);
  const apiPrefix = prefix(API_PREFIX);
  const useXAccel = USE_X_ACCEL === '1';
  const maxBytes = Math.floor(MAX_UPLOAD_MB * 1024 * 1024);
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new Error('Invalid MAX_UPLOAD_MB');
  if (!ADMIN_KEY) throw new Error('Empty ADMIN_KEY');
  const adminDigest = digest(ADMIN_KEY);
  const routes = { hls: prefix(HLS_PREFIX), audio: prefix(AUDIO_PREFIX), thumbs: prefix(THUMB_PREFIX) };

  const discover = createDiscover(options);
  const library = createLibrary({
    discover, mediaDir, cacheDir, apiPrefix, dataFile: path.resolve(DATA_FILE),
    hlsPrefix: routes.hls, audioPrefix: routes.audio, thumbPrefix: routes.thumbs,
    ffmpegPath: FFMPEG_PATH, ffprobePath: FFPROBE_PATH,
  });
  const { catalog, transcoder, describe, mount, isMounted } = library;
  const uploads = createUploads({
    mediaDir, cacheDir, catalog, maxBytes, describe, probeUpload: transcoder.probeUpload,
  });
  const connectors = createConnectors({
    connectorsFile: path.resolve(CONNECTORS_FILE), apiPrefix, maxBytes, mount, isMounted,
    download: uploads.ingest,
  });

  async function dispatch(req, res) {
    const { method } = req;
    if (method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }
    // Inspect the original path before any URL parser can collapse dot segments.
    const route = req.url.split('?', 1)[0];
    if (method === 'GET' && ['/api/discover/tracks', '/api/discover/radio', '/api/lyrics/search'].includes(route)) {
      const query = Object.fromEntries(new URLSearchParams(req.url.slice(route.length)));
      if (route === '/api/lyrics/search') {
        const result = await discover.lookupLyrics(query);
        return sendLyrics(res, result?.text);
      }
      if (route === '/api/discover/radio') return json(res, 200, { ok: true, ...await discover.searchRadio(query) });
      const localItems = query.q?.trim()
        ? (await library.scan()).items.filter(item => item.kind === 'audio') : [];
      const result = await discover.searchTracks({ ...query, localItems });
      return json(res, 200, { ok: true, ...result });
    }
    if (method === 'GET' && ['/api/health', '/api/library', '/api/system/status'].includes(route)) {
      const listing = await library.scan();
      const { vaultCount, remoteCount, total, totalVaultBytes } = listing.stats;
      if (route === '/api/health') {
        return json(res, 200, { ok: true, mediaDir, vaultCount, remoteCount, uptimeSec: Math.floor(process.uptime()) });
      }
      if (route === '/api/system/status') {
        const audioCount = listing.items.filter(item => item.kind === 'audio').length;
        return json(res, 200, {
          ok: true, ffmpegAvailable: transcoder.available, bandwidthProfile: '3Mbps ABR', useXAccel,
          transcode: transcoder.stats(),
          stats: { total, audioCount, videoCount: total - audioCount, vaultBytes: totalVaultBytes },
        });
      }
      return sendLibrary(req, res, listing);
    }
    if (method === 'GET' || method === 'HEAD') {
      if (route.startsWith('/api/stream/')) {
        const name = decode(route.slice('/api/stream/'.length));
        const file = vaultPath(mediaDir, name);
        const redirect = useXAccel && prefix(X_ACCEL_VAULT_PREFIX) + '/' + encodeURIComponent(name);
        return catalog.inspect(() => streamFile(req, res, file, mimeTypes.get(extension(name)), redirect));
      }
      if (!useXAccel) {
        for (const [group, location] of Object.entries(routes)) {
          for (const base of ['/api/cache/' + group + '/', location + '/']) {
            if (route.startsWith(base)) return serveCache(req, res, cacheDir, group, decode(route.slice(base.length)));
          }
        }
      }
    }
    const admin = timingSafeEqual(digest(req.headers['x-admin-key'] ?? ''), adminDigest);
    if (route === '/api/import-url' || route === '/api/connectors' || route.startsWith('/api/connectors/')) {
      return connectors(req, res, route, admin);
    }
    if (route.startsWith('/api/lyrics/') && (method === 'GET' || method === 'POST')) {
      if (method === 'POST' && !admin) fail(401, '管理员口令错误或未提供');
      const id = decode(route.slice('/api/lyrics/'.length));
      if (method === 'GET') return sendLyrics(res, await library.getLyrics(id));
      await library.saveLyrics(id, req);
      return json(res, 200, { ok: true });
    }

    const enrich = method === 'POST' && /^\/api\/items\/([^/]+)\/enrich$/.exec(route);
    const isPost = method === 'POST' && (enrich || [
      '/api/auth/verify', '/api/streams', '/api/metadata/lookup', '/api/library/enrich',
    ].includes(route));
    const isUpload = (method === 'POST' || method === 'PUT') &&
      (route === '/api/upload' || route.startsWith('/api/upload/'));
    const isEdit = (method === 'PATCH' || method === 'DELETE') && route.startsWith('/api/items/');
    if (!isPost && !isUpload && !isEdit) fail(404, '接口不存在');
    if (!admin) fail(401, '管理员口令错误或未提供');
    if (route === '/api/auth/verify') return json(res, 200, { ok: true });
    if (isUpload) return uploads.handle(req, res, route);
    if (route === '/api/metadata/lookup') {
      const candidates = await discover.lookupMetadata(await readJson(req));
      return json(res, 200, { ok: true, candidates });
    }
    if (enrich || route === '/api/library/enrich') {
      const body = await readJson(req);
      const result = enrich ? await library.enrich(decode(enrich[1]), body) : await library.enrichMany(body);
      return json(res, 200, { ok: true, ...result });
    }
    if (route === '/api/streams') {
      const item = await library.addRemote(newRemote(await readJson(req)));
      return json(res, 201, { ok: true, item });
    }
    const id = decode(route.slice('/api/items/'.length));
    const edits = method === 'PATCH' ? metadata(await readJson(req)) : null;
    const result = await library.change(id, edits);
    return json(res, 200, { ok: true, ...result });
  }

  const server = createServer((req, res) => {
    for (const [name, value] of Object.entries(cors)) res.setHeader(name, value);
    dispatch(req, res).catch(error => {
      if (res.destroyed) return;
      if (res.headersSent) return res.destroy();
      // Discard unconsumed input without closing TCP on a still-writing client.
      if (!req.complete) req.resume();
      if (!error.status) console.error('Media server error:', error);
      json(res, error.status ?? 500, { ok: false, error: error.status ? error.message : '服务器内部错误' });
    });
  });
  server.once('close', () => transcoder.close());
  server.start = callback => server.listen(Number(PORT), HOST, callback);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createMediaServer();
  server.start(() => {
    const { address, port } = server.address();
    console.log('AL-1S Cinema listening on %s:%d', address, port);
  });
  function stop() {
    server.close();
    setTimeout(() => server.closeAllConnections(), 10000).unref();
  }
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}
