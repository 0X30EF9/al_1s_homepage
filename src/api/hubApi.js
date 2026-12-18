import { api, encode, authHeaders, abortError, request, mediaItem, parseResponse, urlFilename } from './mediaClient';

const chunkBytes = 1024 * 1024;

// An absent field lets the server use embedded tags or its filename parser.
function optionalMetadata(metadata) {
  const fields = {};
  for (const [name, raw] of Object.entries(metadata || {})) {
    const value = typeof raw === 'string' ? raw.trim() : raw;
    if (value != null && value !== '') fields[name] = value;
  }
  return fields;
}

function remoteUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('链接无效');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('请使用 HTTP 或 HTTPS');
  if (url.username || url.password) throw new Error('链接中请勿包含账号密码');
  return url;
}

export function createSessionItem(value, title) {
  const url = remoteUrl(value);
  return mediaItem({
    id: `session:${crypto.randomUUID?.() ?? Date.now()}`, source: 'session',
    title, fileName: urlFilename(url.pathname) || url.hostname, subtitle: url.hostname,
    streamUrl: url.href, live: false,
  });
}

export async function verifyAdmin(key) {
  const data = await request('/auth/verify', { method: 'POST', key, data: { key } });
  if (data === false || data?.valid === false || data?.authenticated === false) {
    throw Object.assign(new Error('口令错误'), { status: 401 });
  }
}

async function addUrl(path, key, { url, ...metadata }) {
  const data = { ...optionalMetadata(metadata), url: remoteUrl(url).href };
  const result = await request(path, { method: 'POST', key, data, timeout: 120000 });
  // A saved station can have an opaque URL and a response containing only its ID.
  const item = result?.item ?? result;
  return mediaItem(path === '/streams' ? { ...data, ...item } : item, data);
}

export function saveStream(key, { url, streamUrl, kind, artist, album, poster, live, ...metadata }) {
  return addUrl('/streams', key, { ...metadata, url: url || streamUrl, kind, artist, album, poster, live });
}
export const importFromUrl = (key, data) => addUrl('/import-url', key, data);

export async function lookupMetadata(key, { title, artist, album, duration, filename }, signal) {
  const result = await request('/metadata/lookup', {
    method: 'POST', key, data: { title, artist, album, duration, filename }, signal,
  });
  return Array.isArray(result) ? result : result?.candidates ?? result?.matches ?? result?.items ?? result?.results ?? [];
}

export function enrichItem(key, id, { candidate, auto, overwritePoster }, signal) {
  return request(`/items/${encode(id)}/enrich`, {
    method: 'POST', key, data: { candidate, auto, overwritePoster }, signal, timeout: 60000,
  });
}

export function enrichLibrary(key, { ids, onlyMissing = true } = {}, signal) {
  return request('/library/enrich', {
    method: 'POST', key, data: { ids, onlyMissing }, signal, timeout: 300000,
  });
}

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
    xhr.onerror = xhr.ontimeout = () => reject(Object.assign(new Error('上传中断'), { status: 0 }));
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
  if (!file.size) throw new Error('文件为空');
  const start = performance.now();
  const report = loaded => {
    const elapsed = Math.max((performance.now() - start) / 1000, 0.001);
    onProgress?.({ loaded, total: file.size, speed: loaded / elapsed });
  };
  const headers = authHeaders(key);
  const fields = optionalMetadata(metadata);
  const fallback = { ...fields, fileName: file.name };
  if (file.size <= 2 * chunkBytes) {
    headers['X-File-Name'] = encode(file.name);
    for (const header of ['Title', 'Artist', 'Album', 'Subtitle', 'Category']) {
      const value = fields[header.toLowerCase()];
      if (value) headers['X-Media-' + header] = encode(value);
    }
    const data = await sendBlob('POST', '/upload', file, headers, report, signal);
    report(file.size);
    return mediaItem(data, fallback);
  }

  const init = await request('/upload/init', {
    method: 'POST', key, signal,
    data: {
      ...fields, filename: file.name, fileName: file.name, size: file.size, sizeBytes: file.size,
      chunkSize: chunkBytes, totalChunks: Math.ceil(file.size / chunkBytes),
    },
  });
  const id = init?.uploadId ?? init?.id;
  if (id == null || id === '') throw new Error('上传初始化失败');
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
  return mediaItem(response, fallback);
}
