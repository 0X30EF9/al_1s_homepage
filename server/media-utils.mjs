import { createHash, randomUUID } from 'node:crypto';
import { lstat, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const LYRICS_LIMIT = 256 * 1024;

export const mimeTypes = new Map(Object.entries({
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  mkv: 'video/x-matroska', mp3: 'audio/mpeg', flac: 'audio/flac', wav: 'audio/wav',
  ogg: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac',
}));

export function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

export function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

export function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    fail(400, '无效的 URI 编码');
  }
}

export function digest(key) {
  return createHash('sha256').update(key).digest();
}

export async function* limitedBody(req, limit) {
  if (Number(req.headers['content-length']) > limit) fail(413, '请求内容过大');
  let bytes = 0;
  // Preserve the socket on early exit so the client can receive the 413 response.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > limit) fail(413, '请求内容过大');
    yield chunk;
  }
  if (!req.complete) fail(400, '请求未完成');
}

export async function readJson(req) {
  const chunks = [];
  for await (const chunk of limitedBody(req, 64 * 1024)) chunks.push(chunk);
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    fail(400, '无效的 JSON');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) fail(400, '需要 JSON 对象');
  return data;
}

export function metadata(data, { omitBlank = false } = {}) {
  const fields = {};
  for (const key of ['title', 'artist', 'album', 'subtitle', 'category', 'poster']) {
    if (!Object.hasOwn(data, key)) continue;
    if (typeof data[key] !== 'string') fail(400, '无效的媒体信息');
    const value = data[key].trim();
    if (value || !omitBlank) fields[key] = value;
  }
  if (Object.hasOwn(data, 'live')) {
    if (typeof data.live !== 'boolean') fail(400, 'live 必须为布尔值');
    fields.live = data.live;
  }
  return fields;
}

export function nonEmpty(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function fingerprint(filename, info) {
  const signature = info.size + ':' + info.mtimeMs;
  const hash = digest(filename + '\0' + signature).toString('hex').slice(0, 32);
  return { signature, hash };
}

const genericFolders = new Set([
  'music', 'audio', 'media', 'downloads', '音乐', '网盘', '云盘', 'share', 'public', '.', '..',
]);
const trackPrefix = /^(?:\[\d{1,3}\][\s._–—-]*|\d{1,3}[\s._–—-]+)/;
const albumSuffix = /(?:《([^《》]+)》|\[([^\[\]]+)\]|\(([^()]+)\)|（([^（）]+)）)$/u;
const versionLabel = /\b(?:live|remix|mix|edit|instrumental|acoustic|remaster(?:ed)?|version|demo|feat(?:uring)?|ft)\b|伴奏|现场|纯音乐|混音/i;
const qualityLabel = /\b(?:hi[- ]?res|lossless|flac|mp3|aac|wav|\d+\s*(?:k(?:bps)?|bit|khz))\b|无损/i;

function folderName(value) {
  const name = nonEmpty(value);
  return genericFolders.has(name.toLowerCase()) || /^[a-z]:$/i.test(name) ? '' : name;
}

export function parseMediaName(filename, fullPath) {
  // win32.parse accepts both WebDAV slashes and Windows separators on any host.
  const stem = path.win32.parse(nonEmpty(filename)).name.trim();
  const folders = (nonEmpty(fullPath) || nonEmpty(filename)).split(/[\\/]+/).filter(Boolean);
  return parseMediaTitle(stem, folders);
}

// A title from a tag or search box can contain literal slashes and dots.
export function parseMediaTitle(stem, folders = []) {
  const name = stem.replace(trackPrefix, '') || stem;
  const suffix = albumSuffix.exec(name);
  const before = suffix && name.slice(0, suffix.index).trimEnd();
  const base = before && !/\s[-–—]$/.test(before) ? before : name;
  const parts = base.split(/\s+[-–—]\s+/);
  const artist = parts.length > 1 ? parts.shift() : folderName(folders.at(-3));
  let album = parts.length > 1 ? parts.shift() : '';
  let title = parts.join(' - ');
  if (suffix && base !== name) {
    const label = nonEmpty(suffix[1] || suffix[2] || suffix[3] || suffix[4]);
    // Keep version and guest credits in the title. 《...》 explicitly names the album.
    if (!album && label && (suffix[1] || !(versionLabel.test(label) || qualityLabel.test(label)))) album = label;
    else title += name.slice(base.length);
  }
  return { title, artist, album: album || folderName(folders.at(-2)) };
}

export function extension(name) {
  return path.extname(name).slice(1).toLowerCase();
}

export function validName(name) {
  return !name.startsWith('.') && !name.includes('..') && !/[/\\:\0]/.test(name)
    && mimeTypes.has(extension(name));
}

export function vaultPath(mediaDir, name) {
  if (!validName(name)) fail(400, '无效的媒体文件名或格式');
  const file = path.resolve(mediaDir, name);
  if (path.dirname(file) !== mediaDir) fail(403, '禁止访问该路径');
  return file;
}

export async function fileInfo(file) {
  try {
    const info = await lstat(file);
    if (info.isSymbolicLink()) fail(403, '禁止访问符号链接');
    if (!info.isFile()) fail(404, '媒体不存在');
    return info;
  } catch (error) {
    if (error.code === 'ENOENT') fail(404, '媒体不存在');
    if (error.code === 'ENAMETOOLONG') fail(400, '文件名过长');
    throw error;
  }
}

export async function atomicWrite(file, data) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, data, { flag: 'wx', mode: 0o600 });
    await rename(temporary, file);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

// Only use this with server-generated or strictly allowlisted path components.
export async function checkedDir(parent, name) {
  const dir = path.join(parent, name);
  const stat = await lstat(dir).catch(error => {
    if (error.code === 'ENOENT') fail(404, '目录不存在');
    throw error;
  });
  if (!stat.isDirectory() || stat.isSymbolicLink()) fail(403, '无效的媒体目录');
  return dir;
}
