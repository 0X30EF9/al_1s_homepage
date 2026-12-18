import { constants } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm, unlink } from 'node:fs/promises';
import path from 'node:path';
import {
  atomicWrite, checkedDir, decode, extension, fail, fileInfo, fingerprint, json, limitedBody,
  metadata, mimeTypes, readJson, validName, vaultPath,
} from './media-utils.mjs';

const CHUNK_SIZE = 1024 * 1024;

function uploadName(value) {
  if (typeof value !== 'string') fail(400, '需要文件名');
  const name = path.win32.basename(value).trim()
    .replace(/[\x00-\x1f<>:"|?*]/g, '_').replace(/^\.+/, '').replace(/\.{2,}/g, '.');
  if (!validName(name) || Buffer.byteLength(name) > 220) fail(400, '无效的媒体文件名或格式');
  return name;
}

async function reserveName(mediaDir, name) {
  const { name: stem, ext } = path.parse(name);
  let candidate = name;
  for (let n = 0; ; n++) {
    const file = vaultPath(mediaDir, candidate);
    try {
      // Reserve exclusively so rename can only replace our own empty placeholder.
      const handle = await open(file, 'wx', 0o600);
      await handle.close();
      return { filename: candidate, file };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      candidate = stem + '-' + Date.now().toString(36) + (n ? '-' + n : '') + ext;
    }
  }
}

async function* bounded(source, limit, expected) {
  let size = 0;
  for await (const chunk of source) {
    size += chunk.byteLength;
    if (size > limit) fail(413, '文件过大');
    yield chunk;
  }
  if (expected !== undefined && size !== expected) fail(409, '文件大小不匹配');
}

async function* concatenate(dir, count) {
  for (let index = 0; index < count; index++) {
    const file = path.join(dir, index + '.chunk');
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(error => {
      if (['ENOENT', 'ELOOP'].includes(error.code)) fail(409, '分片缺失或无效');
      throw error;
    });
    try {
      if (!(await handle.stat()).isFile()) fail(409, '分片无效');
      yield* handle.createReadStream({ autoClose: false });
    } finally {
      await handle.close();
    }
  }
}

export function createUploads({ mediaDir, cacheDir, catalog, maxBytes, describe, probeUpload }) {
  const sessions = new Map();
  const pending = new Map();
  const uploads = path.join(cacheDir, 'uploads');

  // Single uploads, resumed sessions and cloud downloads share the same commit.
  async function ingest({ filename, body, connectorPath, ...values }, expected) {
    const name = uploadName(filename);
    const fields = metadata(values, { omitBlank: true });
    await catalog.read();
    const part = path.join(mediaDir, '.' + name + '.' + randomBytes(8).toString('hex') + '.part');
    try {
      await writeFileExclusive(part, bounded(body, maxBytes, expected));
      // Probe the completed, still-private file before taking the catalog lock.
      const kind = mimeTypes.get(extension(name)).split('/')[0];
      const probe = await probeUpload(part, kind);
      const result = await catalog.update(async draft => {
        const { filename, file } = await reserveName(mediaDir, name);
        try {
          await rename(part, file);
          const info = await fileInfo(file);
          const meta = { ...draft.vaultMeta[filename], ...fields, updatedAt: new Date().toISOString() };
          if (probe) meta.probe = { ...probe, ...fingerprint(filename, info) };
          if (connectorPath) meta.connectorPath = connectorPath;
          draft.vaultMeta[filename] = meta;
          return { result: { filename, info, meta }, rollback: () => unlink(file) };
        } catch (error) {
          await unlink(file);
          throw error;
        }
      });
      return describe(result.filename, result.info, result.meta);
    } finally {
      await unlink(part).catch(ignoreMissing);
    }
  }

  async function init(req, res) {
    const data = await readJson(req);
    const filename = uploadName(data.filename);
    const { sizeBytes, totalChunks } = data;
    if (sizeBytes > maxBytes) fail(413, '文件过大');
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || !Number.isSafeInteger(totalChunks)
        || totalChunks < Math.ceil(sizeBytes / CHUNK_SIZE) || totalChunks > sizeBytes) {
      fail(400, '无效的分片参数');
    }
    const fields = metadata(data, { omitBlank: true });
    const uploadId = randomUUID();
    await mkdir(uploads, { recursive: true });
    const dir = path.join(await checkedDir(cacheDir, 'uploads'), uploadId);
    await mkdir(dir, { mode: 0o700 });
    await atomicWrite(path.join(dir, 'session.json'), JSON.stringify({ filename, sizeBytes, totalChunks, fields }));
    return json(res, 201, { ok: true, uploadId, chunkSize: CHUNK_SIZE });
  }

  // The manifest and atomically published chunks are authoritative after a restart.
  async function session(id) {
    if (sessions.has(id)) return sessions.get(id);
    const dir = await checkedDir(await checkedDir(cacheDir, 'uploads'), id);
    const manifest = path.join(dir, 'session.json');
    await fileInfo(manifest);
    const data = JSON.parse(await readFile(manifest, 'utf8'));
    if (data.sizeBytes > maxBytes) fail(413, '文件过大');
    const sizes = new Map();
    let bytes = 0;
    for (const name of await readdir(dir)) {
      if (!/^(0|[1-9]\d*)\.chunk$/.test(name)) continue;
      const index = Number.parseInt(name, 10);
      if (index >= data.totalChunks) fail(409, '分片编号无效');
      const { size } = await fileInfo(path.join(dir, name));
      sizes.set(index, size);
      bytes += size;
    }
    const state = { ...data, dir, sizes, bytes };
    // Eviction only drops the in-memory index. Retries reconstruct it from disk.
    if (sessions.size >= 64) sessions.delete(sessions.keys().next().value);
    sessions.set(id, state);
    return state;
  }

  async function processSession(req, res, id, index) {
    const state = await session(id);
    const { dir, sizes, totalChunks, sizeBytes } = state;
    if (index !== undefined) {
      if (index >= totalChunks) fail(400, '分片编号无效');
      const remaining = sizeBytes - state.bytes + (sizes.get(index) ?? 0);
      const tmp = path.join(dir, randomUUID() + '.part');
      try {
        await writeFileExclusive(tmp, limitedBody(req, Math.min(remaining, CHUNK_SIZE)));
        const { size } = await fileInfo(tmp);
        if (!size) fail(400, '空分片');
        await rename(tmp, path.join(dir, index + '.chunk'));
        state.bytes = sizeBytes - remaining + size;
        sizes.set(index, size);
        return json(res, 200, { ok: true, index, receivedBytes: size });
      } finally {
        await unlink(tmp).catch(ignoreMissing);
      }
    }
    if (sizes.size !== totalChunks || state.bytes !== sizeBytes) fail(409, '分片缺失或大小不符');
    sessions.delete(id);
    const item = await ingest({
      filename: state.filename, ...state.fields, body: concatenate(dir, totalChunks),
    }, sizeBytes);
    await rm(dir, { recursive: true, force: true });
    return json(res, 201, { ok: true, item });
  }

  async function handle(req, res, route) {
    if (req.method === 'POST' && route === '/api/upload') {
      const fields = {};
      for (const key of ['title', 'artist', 'album', 'subtitle', 'category']) {
        const value = decode(req.headers['x-media-' + key] ?? '').trim();
        if (value) fields[key] = value;
      }
      const filename = decode(req.headers['x-file-name'] ?? '');
      const item = await ingest({ filename, ...fields, body: limitedBody(req, maxBytes) });
      return json(res, 201, { ok: true, item });
    }
    if (req.method === 'POST' && route === '/api/upload/init') return init(req, res);
    const match = req.method === 'PUT'
      ? /^\/api\/upload\/chunk\/([a-f0-9-]{36})\/(0|[1-9]\d*)$/.exec(route)
      : req.method === 'POST' && /^\/api\/upload\/complete\/([a-f0-9-]{36})$/.exec(route);
    if (!match) fail(404, '接口不存在');
    const id = match[1];
    const index = match[2] === undefined ? undefined : Number(match[2]);
    // Serialize retries and completion per session without blocking other uploads.
    const task = (pending.get(id) ?? Promise.resolve()).then(() => processSession(req, res, id, index));
    const tail = task.catch(() => {});
    pending.set(id, tail);
    try {
      await task;
    } finally {
      if (pending.get(id) === tail) pending.delete(id);
    }
  }

  return { handle, ingest };
}

function ignoreMissing(error) {
  if (error.code !== 'ENOENT') throw error;
}

async function writeFileExclusive(file, body) {
  const handle = await open(file, 'wx', 0o600);
  try {
    await handle.writeFile(body);
  } finally {
    await handle.close();
  }
}
