import { isAudioFormat, isAudioFilename, parseFilenameMeta } from '../utils/media';

export const api = '/media-api';
export const encode = encodeURIComponent;
export const abortError = () => new DOMException('操作已取消', 'AbortError');
export const authHeaders = key => key ? { 'X-Admin-Key': encode(key) } : {};

export function mediaUrl(url) {
  return typeof url === 'string' ? url.replace(/^\/(api|audio|hls|thumbs)\//, '/media-$1/') : url;
}

export function parseResponse(status, text, lyrics = false) {
  if (status < 200 || status >= 300) {
    const messages = {
      401: '口令错误或已失效',
      403: '无权限，请重新解锁',
      413: '文件过大',
      415: '不支持此格式',
      429: '请求频繁，请稍后重试',
    };
    const message = messages[status] || '请求失败';
    throw Object.assign(new Error(message), { status });
  }
  if (!text.trim()) return null;
  // LRC is plain text starting with '['. Some deployments wrap it in JSON.
  if (lyrics && !text.trimStart().startsWith('{')) {
    if (/^\s*</.test(text)) throw new Error('未找到歌词');
    return text;
  }
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    throw new Error('服务器响应无效');
  }
  if (result?.ok === false || result?.success === false || result?.error) {
    throw new Error('请求被拒绝');
  }
  return result?.data ?? result;
}

export async function request(path, { method = 'GET', key, data, signal, lyrics, timeout = 15000 } = {}) {
  if (signal?.aborted) throw abortError();
  const headers = authHeaders(key);
  if (data) headers['Content-Type'] = 'application/json';
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, timeout);
  try {
    const response = await fetch(lyrics ? path : api + path, {
      method, headers, body: JSON.stringify(data), signal: controller.signal,
      cache: 'no-store', redirect: lyrics ? 'follow' : 'error',
    });
    return parseResponse(response.status, await response.text(), lyrics);
  } catch (error) {
    if (signal?.aborted) throw abortError();
    if (controller.signal.aborted) throw new Error('请求超时');
    if (error instanceof TypeError) throw new Error('无法连接服务器');
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

const text = value => typeof value === 'string' ? value.trim() : '';

export function urlFilename(url) {
  const name = text(url).split(/[?#]/, 1)[0].split('/').pop();
  try { return decodeURIComponent(name).trim(); }
  catch { return name; }
}

export function mediaItem(raw, fallback = {}) {
  const item = raw?.item ?? raw;
  if (item?.id == null) return null;
  const hls = item.hlsUrl || item.hls?.url;
  const adaptive = item.kind !== 'audio' && hls && item.hls?.ready !== false &&
    !/^(pending|queued|transcoding|processing|failed)$/i.test(item.hls?.status || item.transcodeStatus);
  const streamUrl = mediaUrl((adaptive && hls) || item.streamUrl || item.url || item.originalUrl);
  const originalName = text(item.originalFileName) || text(item.originalFilename) || text(item.originalName) ||
    text(fallback.fileName) || text(item.fileName) || text(item.filename);
  const name = originalName || urlFilename(item.originalUrl || item.url || fallback.url || streamUrl);
  const extension = name.match(/\.([a-z0-9]+)$/i)?.[1] ||
    streamUrl?.split(/[?#]/)[0].match(/\.([a-z0-9]+)$/i)?.[1];
  const format = adaptive ? 'hls' : (item.format || extension || 'media').toLowerCase();
  const kind = item.kind || (isAudioFormat(format) ? 'audio' : 'video');
  const title = text(item.title) || text(fallback.title);
  const artist = text(item.artist) || text(fallback.artist);
  const album = text(item.album) || text(fallback.album);
  // Complete only missing tags. Opaque stream IDs aren't filenames.
  const infer = kind === 'audio' && (!title || !artist || !album) && (originalName || isAudioFilename(name));
  const parsed = infer ? parseFilenameMeta(name) : null;
  return {
    ...item, id: String(item.id), streamUrl,
    title: title || parsed?.title || originalName || '未命名媒体',
    artist: artist || parsed?.artist || '',
    album: album || parsed?.album || '',
    duration: Number(item.duration ?? item.durationSec ?? item.durationSeconds) || 0,
    poster: mediaUrl(item.poster || item.coverUrl),
    thumb: mediaUrl(item.thumb || item.thumbnailUrl),
    lyricsUrl: mediaUrl(item.lyricsUrl),
    kind,
    format: format === 'm3u8' ? 'hls' : format,
  };
}
