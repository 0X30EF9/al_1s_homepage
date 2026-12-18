import { api, encode, authHeaders, abortError, request, mediaItem, parseResponse } from './mediaClient';

const chunkBytes = 1024 * 1024;

function remoteUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('请输入完整的 HTTP 或 HTTPS 媒体地址。');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('请使用不含用户名和密码的 HTTP 或 HTTPS 地址。');
  }
  return url;
}

export function createSessionItem(value, title) {
  const url = remoteUrl(value);
  let name = url.pathname.split('/').pop();
  try { name = decodeURIComponent(name); } catch { /* Keep the original filename. */ }
  return mediaItem({
    id: `session:${crypto.randomUUID?.() ?? Date.now()}`, source: 'session',
    title: title?.trim() || name || url.hostname, subtitle: url.hostname,
    streamUrl: url.href, live: false,
  });
}

export async function verifyAdmin(key) {
  const data = await request('/auth/verify', { method: 'POST', key, data: { key } });
  if (data === false || data?.valid === false || data?.authenticated === false) {
    throw Object.assign(new Error('管理员口令不正确。'), { status: 401 });
  }
}

async function addUrl(path, key, { url, ...metadata }) {
  const data = { ...metadata, url: remoteUrl(url).href };
  return mediaItem(await request(path, { method: 'POST', key, data, timeout: 120000 }));
}

export const saveStream = (key, data) => addUrl('/streams', key, data);
export const importFromUrl = (key, data) => addUrl('/import-url', key, data);

export function updateItem(key, id, data, signal) {
  return request(`/items/${encode(id)}`, { method: 'PATCH', key, data, signal });
}

export function deleteItem(key, id) {
  return request(`/items/${encode(id)}`, { method: 'DELETE', key });
}

export async function saveLyrics(key, id, lyrics, signal) {
  const response = await fetch(`${api}/lyrics/${encode(id)}`, {
    method: 'POST',
    headers: { ...authHeaders(key), 'Content-Type': 'text/plain; charset=utf-8' },
    body: String(lyrics ?? ''),
    signal,
  });
  return parseResponse(response.status, await response.text());
}

export async function fetchConnectors(key, signal) {
  const data = await request('/connectors', { key, signal });
  const entries = Array.isArray(data) ? data : data?.connectors ?? data?.items ?? [];
  const raw = data?.templates ?? data?.drivers ?? [];
  const drivers = Array.isArray(raw) ? raw : Object.entries(raw).map(([id, driver]) =>
    typeof driver === 'string' ? { id, name: driver } : { id, ...driver });
  return {
    connectors: entries.map(entry => ({ ...entry, driver: entry.driver || entry.type })),
    drivers: drivers.map(driver => {
      if (typeof driver === 'string') return { id: driver, name: driver };
      const id = driver.id || driver.driver || driver.type;
      return { ...driver, id, name: driver.name || driver.label || id };
    }),
  };
}

export function saveConnector(key, data) {
  return request('/connectors', { method: 'POST', key, data });
}

export function deleteConnector(key, id) {
  return request(`/connectors/${encode(id)}`, { method: 'DELETE', key });
}

export function testConnector(key, id) {
  return request(`/connectors/${encode(id)}/test`, { method: 'POST', key });
}

export async function browseConnector(key, id, path = '/', signal) {
  const data = await request(`/connectors/${encode(id)}/browse?path=${encode(path)}`, { key, signal });
  const combined = Array.isArray(data)
    ? data
    : Array.isArray(data?.dirs) || Array.isArray(data?.files)
      ? [
          ...(data.dirs ?? []).map(entry => ({ ...entry, isDir: true })),
          ...(data.files ?? []).map(entry => ({ ...entry, isDir: false })),
        ]
      : data?.items ?? data?.entries ?? [];
  return {
    path: data?.path || path,
    items: combined.map(entry => ({
      ...entry,
      path: entry.path || path.replace(/\/$/, '') + '/' + entry.name,
      isDir: entry.isDir ?? entry.isDirectory ?? entry.directory ?? /^(dir|directory|folder)$/.test(entry.type),
      sizeBytes: entry.sizeBytes ?? entry.size,
    })),
  };
}

export async function importFromConnector(key, id, data) {
  const response = await request(`/connectors/${encode(id)}/import`, {
    method: 'POST', key, data, timeout: 120000,
  });
  return mediaItem(response);
}

// Stream a File/Blob directly. A multipart wrapper would skew the byte counts.
function sendBlob(method, path, body, headers, onProgress, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const xhr = new XMLHttpRequest();
    xhr.open(method, api + path);
    xhr.timeout = 120000;
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
    const cancel = () => xhr.abort();
    signal?.addEventListener('abort', cancel, { once: true });
    xhr.onloadend = () => signal?.removeEventListener('abort', cancel);
    xhr.upload.onprogress = ({ loaded }) => onProgress(loaded);
    xhr.onabort = () => reject(abortError());
    xhr.onerror = xhr.ontimeout = () => reject(Object.assign(new Error('上传中断，请重试。'), { status: 0 }));
    xhr.onload = () => {
      try {
        resolve(parseResponse(xhr.status, xhr.responseText));
      } catch (error) {
        reject(error);
      }
    };
    xhr.send(body);
  });
}

function retryDelay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    function cancel() {
      clearTimeout(timer);
      reject(abortError());
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    signal?.addEventListener('abort', cancel, { once: true });
  });
}

export async function uploadFileChunked(key, file, metadata = {}, onProgress, signal) {
  if (!file.size) throw new Error('无法上传空文件。');
  const start = performance.now();
  const report = loaded => {
    const elapsed = Math.max((performance.now() - start) / 1000, 0.001);
    onProgress?.({ loaded, total: file.size, speed: loaded / elapsed });
  };
  const headers = authHeaders(key);
  if (file.size <= 2 * chunkBytes) {
    headers['X-File-Name'] = encode(file.name);
    for (const name of ['Title', 'Subtitle', 'Artist', 'Album', 'Category']) {
      headers['X-Media-' + name] = encode(metadata[name.toLowerCase()] || '');
    }
    const data = await sendBlob('POST', '/upload', file, headers, report, signal);
    report(file.size);
    return mediaItem(data);
  }

  const init = await request('/upload/init', {
    method: 'POST', key, signal,
    data: {
      ...metadata, filename: file.name, fileName: file.name, size: file.size, sizeBytes: file.size,
      chunkSize: chunkBytes, totalChunks: Math.ceil(file.size / chunkBytes),
    },
  });
  const id = init?.uploadId ?? init?.id;
  if (id == null || id === '') throw new Error('服务器未返回上传任务编号。');
  // One chunk in flight. Only indexed PUTs are safe to retry automatically.
  for (let offset = 0; offset < file.size; offset += chunkBytes) {
    const blob = file.slice(offset, offset + chunkBytes);
    const path = `/upload/chunk/${encode(id)}/${offset / chunkBytes}`;
    for (let attempt = 0; ; attempt++) {
      try {
        await sendBlob('PUT', path, blob, headers, loaded => report(offset + loaded), signal);
        break;
      } catch (error) {
        const transient = [0, 408, 429].includes(error.status) || error.status >= 500;
        if (attempt >= 2 || !transient) throw error;
        report(offset);
        await retryDelay(500 * 2 ** attempt, signal);
      }
    }
    report(offset + blob.size);
  }
  const response = await request(`/upload/complete/${encode(id)}`, {
    method: 'POST', key, signal, timeout: 120000,
  });
  return mediaItem(response);
}
