import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { atomicWrite, extension, fail, json, metadata, mimeTypes, readJson } from './media-utils.mjs';

const davFields = ['name', 'baseUrl', 'username', 'password', 'rootPath'];
export const DRIVER_TEMPLATES = [
  { type: 'webdav', name: 'WebDAV', fields: davFields },
  { type: 'alist', name: 'Alist / WebDAV', fields: davFields },
  { type: 's3', name: 'S3 / Cloudflare R2 / 阿里云 OSS',
    fields: ['name', 'endpoint', 'bucket', 'region', 'publicBaseUrl', 'accessKeyId', 'secretAccessKey', 'prefix'] },
  { type: 'custom_webhook', name: '自定义 Webhook / NAS', fields: ['name', 'endpoint', 'tokenHeader', 'token'] },
];

const secrets = ['password', 'secretAccessKey', 'token'];
const isDav = connector => connector.type === 'webdav' || connector.type === 'alist';

function describe(connector, admin) {
  const { id, type, name } = connector;
  const result = { id, type, name, hasSecret: secrets.some(key => Boolean(connector[key])) };
  if (admin) {
    const template = DRIVER_TEMPLATES.find(driver => driver.type === type);
    for (const key of template.fields) {
      if (!secrets.includes(key)) result[key] = connector[key];
    }
  }
  return result;
}

function storage(file) {
  let pending = Promise.resolve();
  async function read() {
    let raw;
    try {
      raw = await readFile(file, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    try {
      const { connectors } = JSON.parse(raw);
      if (Array.isArray(connectors)) return connectors;
    } catch {
      // Never include parser excerpts from the credentials file in diagnostics.
    }
    throw new Error('Invalid connectors file');
  }

  function update(change) {
    const operation = pending.then(async () => {
      const connectors = await read();
      const result = change(connectors);
      await mkdir(path.dirname(file), { recursive: true });
      await atomicWrite(file, JSON.stringify({ connectors }, null, 2) + '\n');
      return result;
    });
    pending = operation.catch(() => {});
    return operation;
  }
  return { read, update };
}

// Callers pass decoded paths. Encode each segment once, never resolve user input
// as a URL relative to the credentialed WebDAV origin.
function cleanPath(value) {
  if (typeof value !== 'string' || /[\\\x00-\x1f\x7f\ud800-\udfff]|%(?:25)*(?:2e|2f|5c|00)/iu.test(value)) return null;
  const parts = value.split('/').filter(Boolean);
  if (parts.some(part => part === '.' || part === '..')) return null;
  return '/' + parts.join('/');
}

function objectUrl(connector, subPath, directory = false) {
  const dav = isDav(connector);
  const url = new URL(dav ? connector.baseUrl : connector.publicBaseUrl);
  const root = dav ? connector.rootPath : connector.prefix;
  const key = (root + '/' + subPath).split('/').filter(Boolean).map(encodeURIComponent).join('/');
  url.pathname = url.pathname.replace(/\/+$/, '') + '/' + key + (directory && key ? '/' : '');
  return url;
}

function authHeaders(connector) {
  if (isDav(connector) && (connector.username || connector.password)) {
    const basic = Buffer.from(connector.username + ':' + connector.password).toString('base64');
    return { Authorization: 'Basic ' + basic };
  }
  if (connector.type === 'custom_webhook' && connector.token) {
    return { [connector.tokenHeader]: connector.token };
  }
  return {};
}

function xmlText(text) {
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  return text.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, (_, token) => {
    if (token[0] !== '#') return entities[token.toLowerCase()];
    const code = Number(token.slice(1).replace(/^x/i, '0x'));
    return code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
  });
}

// Parse the limited, bounded Depth:1 multistatus subset. Only direct children
// of the requested directory are usable. Ignore XML links to other origins.
function listing(xml, directory, subPath) {
  const dirs = [];
  const files = [];
  const seen = new Set();
  const base = cleanPath(decodeURIComponent(directory.pathname));
  const prefix = base === '/' ? '/' : base + '/';
  const blocks = xml.replace(/(<\/?)[\w.-]+:/g, '$1').split(/<response(?:\s[^>]*)?>/i);
  for (const block of blocks.slice(1)) {
    const href = block.match(/<href(?:\s[^>]*)?>([^<]+)<\/href\s*>/i)?.[1];
    if (!href || /<status[^>]*>/i.test(block) && !/<status[^>]*>[^<]*\s2\d\d\b/i.test(block)) continue;
    let resource;
    try {
      const link = new URL(xmlText(href.trim()), directory);
      if (link.origin !== directory.origin) continue;
      resource = cleanPath(decodeURIComponent(link.pathname));
    } catch {
      continue;
    }
    if (!resource?.startsWith(prefix)) continue;
    const name = resource.slice(prefix.length);
    if (!name || name.includes('/') || seen.has(name)) continue;
    seen.add(name);
    const entry = { name, path: (subPath === '/' ? '' : subPath) + '/' + name };
    if (/<collection[\s/>]/i.test(block) || href.trim().endsWith('/')) {
      dirs.push(entry);
    } else {
      const format = extension(name);
      const mime = mimeTypes.get(format);
      if (!mime) continue;
      const size = Number(block.match(/<getcontentlength[^>]*>\s*(\d+)/i)?.[1]);
      files.push({ ...entry, sizeBytes: Number.isSafeInteger(size) ? size : 0, kind: mime.split('/')[0], format });
    }
  }
  return { path: subPath, dirs, files };
}

export function createConnectors({ connectorsFile, apiPrefix, maxBytes, mount, download, isMounted }) {
  const store = storage(connectorsFile);

  function httpUrl(value) {
    if (!(value instanceof URL) && (typeof value !== 'string' || !/^https?:\/\//i.test(value))) {
      fail(400, '需要 HTTP 或 HTTPS 地址');
    }
    let url;
    try {
      url = new URL(value);
    } catch {
      fail(400, '无效的网络地址');
    }
    // Local NAS and loopback servers are supported. Reject userinfo and
    // link-local cloud metadata addresses on the initial request and redirects.
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        /^(?:169\.254\.|metadata\.google\.internal\.?$|\[(?:fe[89ab]|::ffff:a9fe:|fd00:ec2::254\]))/i.test(url.hostname)) {
      fail(400, '禁止访问该网络地址');
    }
    return url;
  }

  function configure(data, previous) {
    const type = data.type ?? previous?.type;
    const template = DRIVER_TEMPLATES.find(driver => driver.type === type);
    if (!template || previous && previous.type !== type) fail(400, '无效的存储类型');
    const connector = { id: previous?.id ?? randomUUID(), type };
    for (const key of template.fields) {
      const value = data[key] ?? previous?.[key] ?? '';
      if (typeof value !== 'string') fail(400, '无效的连接配置');
      connector[key] = secrets.includes(key) ? value : value.trim();
    }
    if (!connector.name) fail(400, '需要存储名称');
    for (const key of ['baseUrl', 'endpoint', 'publicBaseUrl']) {
      if (!connector[key]) continue;
      const url = httpUrl(connector[key]);
      if (url.search || url.hash) fail(400, '连接地址不应包含查询参数或片段');
      // Editing a connector must never implicitly send its existing credentials to a new host.
      if (previous?.[key] && new URL(previous[key]).origin !== url.origin) {
        if (key === 'baseUrl' && !Object.hasOwn(data, 'password')) connector.password = '';
        if (key === 'endpoint' && type === 'custom_webhook' && !Object.hasOwn(data, 'token')) connector.token = '';
      }
    }
    if (isDav(connector)) {
      connector.rootPath = cleanPath(connector.rootPath);
      if (!connector.baseUrl || !connector.rootPath || connector.username.includes(':')) fail(400, '无效的 WebDAV 配置');
    } else if (type === 's3') {
      connector.prefix = cleanPath(connector.prefix)?.slice(1);
      if ((!connector.endpoint && !connector.publicBaseUrl) || !/^[\w][\w.-]*$/.test(connector.bucket) ||
          connector.prefix === undefined || Boolean(connector.accessKeyId) !== Boolean(connector.secretAccessKey)) {
        fail(400, '无效的 S3 配置');
      }
    } else {
      connector.tokenHeader ||= 'Authorization';
      if (!connector.endpoint || !/^[A-Za-z][\w-]*$/.test(connector.tokenHeader) ||
          /^(?:host|content-length|connection|transfer-encoding|upgrade|proxy-.*)$/i.test(connector.tokenHeader) ||
          /[^\x20-\x7e]/.test(connector.token)) fail(400, '无效的 Webhook 配置');
    }
    return connector;
  }

  async function request(url, { method = 'GET', headers = {}, auth = {}, signal, body } = {}) {
    let target = httpUrl(url);
    for (let count = 0; count <= 5; count++) {
      const response = await fetch(target, {
        method, headers: { 'Accept-Encoding': 'identity', ...headers, ...auth },
        redirect: 'manual', body, signal,
      }).catch(() => fail(502, '远程服务连接失败'));
      if (![301, 302, 303, 307, 308].includes(response.status)) return response;
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location || !URL.canParse(location, target)) fail(502, '远程重定向无效');
      const next = httpUrl(new URL(location, target));
      if (target.protocol === 'https:' && next.protocol !== 'https:') fail(502, '拒绝不安全的重定向');
      if (next.origin !== target.origin) {
        if (method !== 'GET' && method !== 'HEAD') fail(502, '拒绝跨域存储请求');
        auth = {}; // Alist may redirect media reads to a signed CDN URL.
      }
      target = next;
    }
    fail(502, '远程重定向过多');
  }

  function propfind(connector, directory, depth) {
    return request(directory, {
      method: 'PROPFIND', auth: authHeaders(connector), signal: AbortSignal.timeout(20000),
      headers: { Depth: String(depth), 'Content-Type': 'application/xml; charset=utf-8' },
      body: '<propfind xmlns="DAV:"><prop><resourcetype/><getcontentlength/></prop></propfind>',
    });
  }

  async function test(connector) {
    const start = Date.now();
    const dav = isDav(connector);
    const target = dav ? objectUrl(connector, '/', true) : connector.publicBaseUrl || connector.endpoint;
    let status;
    for (const method of dav ? ['PROPFIND', 'OPTIONS', 'HEAD'] : ['HEAD', 'GET']) {
      const response = method === 'PROPFIND' ? await propfind(connector, target, 0)
        : await request(target, { method, auth: authHeaders(connector), signal: AbortSignal.timeout(10000) });
      await response.body?.cancel();
      status = response.status;
      if (![400, 404, 405, 501].includes(status)) break;
    }
    const restricted = connector.type === 's3' && [401, 403].includes(status);
    if (!restricted && status >= 300) fail(502, '连接测试失败，HTTP ' + status);
    return { status, latencyMs: Date.now() - start, message: restricted ? '服务可达，访问受限' : '连接成功' };
  }

  async function browse(connector, subPath) {
    const directory = objectUrl(connector, subPath, true);
    const response = await propfind(connector, directory, 1);
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      fail(502, '无法读取远程目录，HTTP ' + response.status);
    }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.byteLength;
      if (bytes > 8 * 1024 * 1024) fail(502, '远程目录过大');
      chunks.push(chunk);
    }
    const xml = Buffer.concat(chunks).toString('utf8');
    if (!/<(?:[\w.-]+:)?multistatus[\s>]/i.test(xml)) fail(502, '无效的 WebDAV 目录');
    return listing(xml, directory, subPath);
  }

  async function streamProxy(req, res, connector, filePath, signal) {
    if (!await isMounted(connector.id, filePath)) fail(404, '媒体未挂载');
    const headers = {};
    for (const key of ['range', 'if-range']) {
      if (req.headers[key]) headers[key] = req.headers[key];
    }
    const upstream = await request(objectUrl(connector, filePath), {
      method: req.method, auth: authHeaders(connector), headers, signal,
    });
    if (upstream.status === 416) {
      await upstream.body?.cancel();
      const range = upstream.headers.get('content-range');
      if (range) res.setHeader('Content-Range', range);
      res.writeHead(416);
      return res.end();
    }
    const encoding = upstream.headers.get('content-encoding');
    if (![200, 206].includes(upstream.status) || (encoding && encoding !== 'identity')) {
      await upstream.body?.cancel();
      fail(upstream.status === 404 ? 404 : 502, '远程媒体不可用');
    }
    for (const key of ['content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
      if (upstream.headers.has(key)) res.setHeader(key, upstream.headers.get(key));
    }
    res.writeHead(upstream.status, {
      'Content-Type': mimeTypes.get(extension(filePath)), 'X-Content-Type-Options': 'nosniff',
    });
    if (!upstream.body) return res.end();
    await pipeline(upstream.body, res);
  }

  async function pull(url, fields, signal, filename, auth) {
    const upstream = await request(url, { auth, signal });
    try {
      if (upstream.status !== 200 || !upstream.body) fail(502, '无法下载远程媒体');
      if (Number(upstream.headers.get('content-length')) > maxBytes) fail(413, '请求内容过大');
      if (!filename) {
        try {
          filename = decodeURIComponent(path.posix.basename(url.pathname));
        } catch {
          fail(400, '无效的远程文件名');
        }
        if (!cleanPath(filename) || filename.includes('/')) fail(400, '无效的远程文件名');
        if (!mimeTypes.has(extension(filename))) {
          const mime = upstream.headers.get('content-type')?.split(';')[0];
          const format = [...mimeTypes].find(([, type]) => type === mime)?.[0];
          if (!format) fail(400, '不支持的远程媒体格式');
          filename = 'import-' + randomUUID() + '.' + format;
        }
      }
      return await download({ ...fields, filename, body: upstream.body });
    } finally {
      await upstream.body?.cancel().catch(() => {});
    }
  }

  return async function handle(req, res, route, admin) {
    const { method } = req;
    const match = /^\/api\/connectors\/([^/]+)(?:\/(test|browse|import|stream))?$/.exec(route);
    const [, id, action] = match ?? [];
    if (route === '/api/connectors' && method === 'GET') {
      const connectors = (await store.read()).map(connector => describe(connector, admin));
      return json(res, 200, { ok: true, connectors, templates: DRIVER_TEMPLATES });
    }
    const proxy = action === 'stream' && ['GET', 'HEAD'].includes(method);
    if (!admin && !proxy) fail(401, '管理员口令错误或未提供');
    if (route === '/api/connectors' && method === 'POST') {
      const data = await readJson(req);
      const connector = await store.update(items => {
        const index = items.findIndex(entry => entry.id === data.id);
        if (data.id && index < 0) fail(404, '存储不存在');
        const entry = configure(data, items[index]);
        items[index < 0 ? items.length : index] = entry;
        return describe(entry, true);
      });
      return json(res, 201, { ok: true, connector });
    }
    if (method === 'DELETE' && id && !action) {
      await store.update(items => {
        const index = items.findIndex(entry => entry.id === id);
        if (index < 0) fail(404, '存储不存在');
        items.splice(index, 1);
      });
      return json(res, 200, { ok: true });
    }
    const controller = new AbortController();
    res.once('close', () => controller.abort());
    if (route === '/api/import-url' && method === 'POST') {
      const data = await readJson(req);
      const item = await pull(httpUrl(data.url), metadata(data), controller.signal);
      return json(res, 201, { ok: true, item });
    }
    const connector = (await store.read()).find(entry => entry.id === id);
    if (!connector) fail(404, '存储不存在');
    if (method === 'POST' && action === 'test') {
      return json(res, 200, { ok: true, ...await test(connector) });
    }
    if ((method === 'GET' && action === 'browse') || proxy) {
      if (!isDav(connector)) fail(400, '仅 WebDAV 存储支持此操作');
      const subPath = cleanPath(new URL(req.url, 'http://localhost').searchParams.get('path') ?? '/');
      if (!subPath) fail(400, '无效的远程路径');
      if (proxy) return streamProxy(req, res, connector, subPath, controller.signal);
      return json(res, 200, { ok: true, ...await browse(connector, subPath) });
    }
    if (method === 'POST' && action === 'import') {
      const data = await readJson(req);
      const fields = metadata(data);
      const key = cleanPath(data.path);
      if (!key || !mimeTypes.has(extension(key)) || !['mount', 'download'].includes(data.mode)) {
        fail(400, '无效的导入路径或模式');
      }
      if (!isDav(connector) && !connector.publicBaseUrl) fail(400, '此存储需要公开访问地址才能导入');
      const url = objectUrl(connector, key);
      const filename = path.posix.basename(key);
      const streamUrl = isDav(connector) ? apiPrefix + '/connectors/' + id + '/stream?path=' + encodeURIComponent(key) : url.href;
      const item = data.mode === 'mount'
        ? await mount({ ...fields, connectorId: id, connectorPath: key, filename, streamUrl, sizeBytes: 0 })
        : await pull(url, { ...fields, connectorPath: key }, controller.signal, filename, authHeaders(connector));
      return json(res, 201, { ok: true, item });
    }
    fail(404, '接口不存在');
  };
}
