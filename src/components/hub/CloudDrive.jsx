import { useEffect, useState } from 'react';
import {
  browseConnector, deleteConnector, fetchConnectors, importFromConnector, saveConnector, testConnector,
} from '../../api/mediaApi';
import { fileSize } from '../../utils/media';
import Icon from '../Icon';
import { ConfirmRemove, fields, UrlField } from './Fields';

const templates = {
  webdav: 'WebDAV',
  alist: 'Alist',
  s3: 'S3 / R2 / OSS',
  custom: '自定义网关',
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
    <div key={driver} className="md-stack md-editor">
      <div className="md-fields">
        <label>名称<input name="name" required /></label>
        <label>根目录<input name="rootPath" defaultValue="/" /></label>
      </div>
      <UrlField label={s3 ? '服务端点' : '服务地址'} placeholder="https://…" />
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
      <button className="md-primary" disabled={!unlocked}>保存</button>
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
      }}>{parents.length ? '上一级' : '返回'}</button>
      <div className="md-item">
        <strong>{connector.name}</strong>
        <span title={path}>{path}</span>
      </div>
      <button type="button" aria-label="刷新目录" onClick={() => open(connector, path, parents)}>
        <Icon name="refresh" size={16} />
      </button>
    </div>
    {!items.length && <p>暂无文件</p>}
    <ul className="md-list">
      {items.map(entry => <li key={entry.path}>
        {entry.isDir ? <button type="button" className="md-folder"
          onClick={() => open(connector, entry.path, [...parents, path])}>
          <Icon name="folder" size={16} /><span>{entry.name}</span>
        </button> : <div className="md-split md-remote">
          <div className="md-item">
            <strong title={entry.name}>{entry.name}</strong><span>{fileSize(entry.sizeBytes)}</span>
          </div>
          <button type="button" onClick={() => add(entry, 'stream')}>挂载</button>
          <button type="button" onClick={() => add(entry, 'copy')}>拉取</button>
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
      if (!['https:', 'http:'].includes(url.protocol)) throw new Error('请使用 HTTP 或 HTTPS');
      if (url.username || url.password) throw new Error('地址中请勿包含账号密码');
      await saveConnector(adminKey, data);
      setDriver('');
      reload();
      setNotice({ success: '已保存' });
    });
  }

  function test(entry) {
    run(async () => {
      const result = await testConnector(adminKey, entry.id);
      if (result === false || result?.connected === false || result?.reachable === false) {
        throw new Error('连接失败，请检查地址和凭据');
      }
      setNotice({ success: entry.name + ' 连接成功' });
    });
  }

  function remove(entry) {
    run(async () => {
      await deleteConnector(adminKey, entry.id);
      reload();
      setNotice({ success: '已删除' });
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
        success: mode === 'stream' ? '已挂载' : '已提交拉取',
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
              <h3>我的网盘</h3>
              <button type="button" aria-label="刷新网盘" onClick={reload}><Icon name="refresh" size={15} /></button>
            </div>
            {!catalog ? <p>加载中…</p> : catalog.error ? <p>加载失败</p> :
              !catalog.connectors.length ? <p>暂无网盘</p> :
              <ul className="md-list">
                {catalog.connectors.map(entry => <li key={entry.id}>
                  <div className="md-split md-remote">
                    <div className="md-item">
                      <strong title={entry.name}>{entry.name}</strong><span>{templates[entry.driver] || entry.driver}</span>
                    </div>
                    <button type="button" onClick={() => test(entry)}>测试</button>
                    <button type="button" onClick={() => open(entry)}>浏览</button>
                    <button type="button" aria-label={'删除连接 ' + entry.name} onClick={() => setDeleting(entry.id)}>
                      <Icon name="trash" size={16} />
                    </button>
                  </div>
                  {deleting === entry.id && <ConfirmRemove onConfirm={() => remove(entry)} onCancel={() => setDeleting(null)}>
                    删除此连接？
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
              <Icon name="plus" size={16} />
            </button>)}
          </div>
        </>}
    </fieldset>
  </div>;
}
