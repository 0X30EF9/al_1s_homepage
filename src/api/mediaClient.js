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
      401: '管理员口令不正确或已失效。',
      403: '访问被拒绝，请重新验证管理员口令。',
      413: '文件超过服务器允许的大小。',
      415: '服务器不支持该媒体格式。',
      429: '请求频繁，请稍后重试。',
    };
    const message = messages[status] || `请求失败（${status}），请稍后重试。`;
    throw Object.assign(new Error(message), { status });
  }
  if (!text.trim()) return null;
  // LRC is plain text starting with '['. Some deployments wrap it in JSON.
  if (lyrics && !text.trimStart().startsWith('{')) {
    if (/^\s*</.test(text)) throw new Error('未找到歌词文件。');
    return text;
  }
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    throw new Error('服务器响应无效，请检查连接。');
  }
  if (result?.ok === false || result?.success === false || result?.error) {
    throw new Error('服务器未接受请求，请检查输入内容或权限。');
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
    if (controller.signal.aborted) throw new Error('请求超时，请稍后重试。');
    if (error instanceof TypeError) throw new Error('无法连接到服务器，请检查网络。');
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

export function mediaItem(raw) {
  const item = raw?.item ?? raw;
  if (item?.id == null) return null;
  const hls = item.hlsUrl || item.hls?.url;
  const adaptive = item.kind !== 'audio' && hls && item.hls?.ready !== false &&
    !/^(pending|queued|transcoding|processing|failed)$/i.test(item.hls?.status || item.transcodeStatus);
  const streamUrl = mediaUrl((adaptive && hls) || item.streamUrl || item.url || item.originalUrl);
  const extension = streamUrl?.split(/[?#]/)[0].match(/\.([a-z0-9]+)$/i)?.[1];
  const format = adaptive ? 'hls' : (item.format || extension || 'media').toLowerCase();
  return {
    ...item, id: String(item.id), streamUrl,
    title: item.title || item.fileName || '未命名媒体',
    duration: Number(item.duration ?? item.durationSec ?? item.durationSeconds) || 0,
    poster: mediaUrl(item.poster || item.coverUrl),
    thumb: mediaUrl(item.thumb || item.thumbnailUrl),
    lyricsUrl: mediaUrl(item.lyricsUrl),
    kind: item.kind || (/^(mp3|wav|m4a|flac|aac|ogg|opus)$/.test(format) ? 'audio' : 'video'),
    format: format === 'm3u8' ? 'hls' : format,
  };
}
