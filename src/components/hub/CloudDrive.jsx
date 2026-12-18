import { useEffect, useState } from 'react';
import {
  browseConnector, deleteConnector, fetchConnectors, importFromConnector, saveConnector, testConnector,
} from '../../api/mediaApi';
import { fileSize } from '../../utils/media';
import Icon from '../Icon';
import { ConfirmRemove, fields, UrlField } from './Fields';

const templates = {
  webdav: 'WebDAV',
  alist: 'Alist 网盘',
  s3: 'S3 / Cloudflare R2 / 阿里云 OSS',
  custom: '自定义网盘网关',
};

function ConnectorForm({ driver, setDriver, drivers, close, save, unlocked }) {
  const s3 = driver === 's3';
  const gateway = driver === 'custom';
  const options = { ...templates };
  for (const entry of drivers) {
    if (entry.id && !options[entry.id]) options[entry.id] = entry.name;
  }
  return <form className="md-stack md-editor" autoComplete="off"
    onSubmit={event => save({ ...fields(event), driver })}>
    <label>接入方式
      <select value={driver} onChange={event => setDriver(event.target.value)}>
        {Object.entries(options).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
    </label>
    {(s3 || gateway) && <p>预留存储适配器，可先填写配置，连接和导入需服务器启用对应驱动。</p>}
    <div key={driver} className="md-stack md-editor">
      <div className="md-fields">
        <label>连接名称<input name="name" required placeholder="例：家庭音乐库" /></label>
        <label>根目录<input name="rootPath" placeholder="/" defaultValue="/" /></label>
      </div>
      <UrlField label={s3 ? '服务端点' : '服务地址'} placeholder={driver === 'alist' ? 'https://alist.example.com' :
        driver === 'webdav' ? 'https://example.com/dav' : 'https://…'} />
      {s3 && <div className="md-fields">
        <label>存储桶<input name="bucket" required /></label>
        <label>区域<input name="region" placeholder="auto" /></label>
        <label>Access Key ID<input name="accessKeyId" required spellCheck="false" /></label>
        <label>Secret Access Key<input name="secretAccessKey" type="password" autoComplete="new-password" required /></label>
      </div>}
      {gateway ? <label>访问令牌<input name="token" type="password" autoComplete="new-password" /></label> :
        !s3 && <div className="md-fields">
          <label>用户名<input name="username" autoComplete="off" /></label>
          <label>密码<input name="password" type="password" autoComplete="new-password" /></label>
        </div>}
    </div>
    <div className="md-actions">
      <button type="button" onClick={close}>取消</button>
      <button className="md-primary" disabled={!unlocked}>保存连接</button>
    </div>
  </form>;
}

function Directory({ page, open, close, add }) {
  const { connector, path, items, parents } = page;
  return <div className="md-stack">
    <div className="md-split">
      <button type="button" className="md-secondary" onClick={() => {
        if (!parents.length) close();
        else open(connector, parents.at(-1), parents.slice(0, -1));
      }}>{parents.length ? '上一级' : '返回网盘'}</button>
      <div className="md-item">
        <strong>{connector.name}</strong>
        <span title={path}>{path}</span>
      </div>
      <button type="button" aria-label="刷新目录" onClick={() => open(connector, path, parents)}>
        <Icon name="refresh" size={16} />
      </button>
    </div>
    {!items.length && <p>此目录为空。</p>}
    <ul className="md-list">
      {items.map(entry => <li key={entry.path}>
        {entry.isDir ? <button type="button" className="md-folder"
          onClick={() => open(connector, entry.path, [...parents, path])}>
          <Icon name="folder" size={16} /><span>{entry.name}</span>
        </button> : <div className="md-split md-remote">
          <div className="md-item">
            <strong title={entry.name}>{entry.name}</strong><span>{fileSize(entry.sizeBytes)}</span>
          </div>
          <button type="button" onClick={() => add(entry, 'stream')}>挂载流播</button>
          <button type="button" onClick={() => add(entry, 'copy')}>拉取并转码</button>
        </div>}
      </li>)}
    </ul>
  </div>;
}

export default function CloudDrive({ adminKey, unlock, busy, run, onRefresh, setNotice, report }) {
  const [catalog, setCatalog] = useState(null);
  const [revision, setRevision] = useState(0);
  const [driver, setDriver] = useState('');
  const [deleting, setDeleting] = useState(null);
  const [page, setPage] = useState(null);

  useEffect(() => {
    setCatalog(null);
    setPage(null);
    setDeleting(null);
    if (!adminKey) return;
    const abort = new AbortController();
    fetchConnectors(adminKey, abort.signal).then(data => {
      if (!abort.signal.aborted) setCatalog(data);
    }).catch(error => {
      if (abort.signal.aborted) return;
      setCatalog({ error: true });
      report(error);
    });
    return () => abort.abort();
  }, [adminKey, revision]);

  function reload() {
    setRevision(value => value + 1);
  }

  function save(data) {
    if (!adminKey) return;
    run(async () => {
      const url = new URL(data.url);
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('请输入不含用户名和密码的 HTTP 或 HTTPS 服务地址。');
      }
      await saveConnector(adminKey, data);
      setDriver('');
      reload();
      setNotice({ success: '已保存配置，可测试连接。' });
    });
  }

  function test(entry) {
    run(async () => {
      const result = await testConnector(adminKey, entry.id);
      if (result === false || result?.connected === false || result?.reachable === false) {
        throw new Error('网盘连接失败，请检查服务地址与凭据。');
      }
      setNotice({ success: entry.name + ' 连接成功。' });
    });
  }

  function remove(entry) {
    run(async () => {
      await deleteConnector(adminKey, entry.id);
      reload();
      setNotice({ success: '已删除连接。' });
    });
  }

  function open(connector, path = '/', parents = []) {
    run(async () => {
      const directory = await browseConnector(adminKey, connector.id, path);
      setPage({ connector, parents, ...directory });
    });
  }

  function add(entry, mode) {
    run(async () => {
      const item = await importFromConnector(adminKey, page.connector.id, { path: entry.path, mode });
      const fresh = await onRefresh();
      setNotice({
        success: mode === 'stream' ? '已挂载到曲库。' : '服务器已接收拉取请求。',
        item: fresh.find(media => media.id === item?.id) || item,
      });
    });
  }

  return <div className="md-stack">
    {unlock}
    <fieldset disabled={busy} className="md-stack">
      {page && adminKey ? <Directory {...{ page, open, add }} close={() => setPage(null)} /> :
        driver ? <ConnectorForm {...{ driver, setDriver, save }} drivers={catalog?.drivers || []}
          unlocked={!!adminKey} close={() => setDriver('')} /> : <>
          {adminKey && <>
            <div className="md-split">
              <h3>已配置的网盘</h3>
              <button type="button" aria-label="刷新网盘" onClick={reload}><Icon name="refresh" size={15} /></button>
            </div>
            {!catalog ? <p>正在读取网盘…</p> : catalog.error ? <p>网盘列表加载失败，请刷新重试。</p> :
              !catalog.connectors.length ? <p>尚未配置网盘。</p> :
              <ul className="md-list">
                {catalog.connectors.map(entry => <li key={entry.id}>
                  <div className="md-split md-remote">
                    <div className="md-item">
                      <strong title={entry.name}>{entry.name}</strong><span>{templates[entry.driver] || entry.driver}</span>
                    </div>
                    <button type="button" onClick={() => test(entry)}>测试连接</button>
                    <button type="button" onClick={() => open(entry)}>浏览目录</button>
                    <button type="button" aria-label={'删除连接 ' + entry.name} onClick={() => setDeleting(entry.id)}>
                      <Icon name="trash" size={16} />
                    </button>
                  </div>
                  {deleting === entry.id && <ConfirmRemove onConfirm={() => remove(entry)} onCancel={() => setDeleting(null)}>
                    确认删除此网盘连接？
                  </ConfirmRemove>}
                </li>)}
              </ul>}
          </>}
          <h3>添加连接</h3>
          <div className="md-templates">
            {Object.entries(templates).map(([id, label]) => <button key={id} type="button"
              onClick={() => { setDriver(id); setNotice(null); setDeleting(null); }}>
              <Icon name="cloud" size={17} />
              <span>{label}</span>
              {['custom', 's3'].includes(id) && <small>预留配置</small>}
              <Icon name="plus" size={16} />
            </button>)}
          </div>
        </>}
    </fieldset>
  </div>;
}
