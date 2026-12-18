import { useEffect, useRef, useState } from 'react';
import { createSessionItem, importFromUrl, saveStream, verifyAdmin } from '../api/mediaApi';
import Icon from './Icon';
import { fields, Metadata, UrlField } from './hub/Fields';
import UploadQueue from './hub/UploadQueue';
import CloudDrive from './hub/CloudDrive';
import Manage from './hub/Manage';
import '../styles/drawer.css';

const tabs = [
  ['upload', '上传'],
  ['cloud', '网盘'],
  ['stream', '链接'],
  ['manage', '管理'],
];

function Unlock({ run, busy, offline, onAdminKey, onRefresh, onUnlocked }) {
  return <form className="md-unlock" onSubmit={event => {
    const password = fields(event).password;
    run(async () => {
      await verifyAdmin(password);
      onAdminKey(password);
      if (onUnlocked) onUnlocked(password);
      else if (offline) await onRefresh();
    });
  }}>
    <label>
      <Icon name="lock" size={15} />
      <input name="password" type="password" placeholder="口令" aria-label="管理员口令"
        autoComplete="current-password" required />
    </label>
    <button className="md-secondary" disabled={busy}>解锁</button>
  </form>;
}

const urlModes = {
  instant: ['直接播放', '播放'],
  import: ['离线拉取', '拉取'],
  save: ['收藏链接', '收藏'],
};

function StreamForm({ adminKey, run, busy, onRefresh, onSession, setNotice, unlock }) {
  const [mode, setMode] = useState('instant');
  const instant = mode === 'instant';

  function submit(event) {
    const data = fields(event);
    if (!instant && !adminKey) return;
    run(async () => {
      if (instant) return onSession(createSessionItem(data.url, data.title));
      const request = mode === 'save' ? saveStream : importFromUrl;
      const item = await request(adminKey, data);
      const library = await onRefresh();
      setNotice({
        success: mode === 'save' ? '已收藏' : '已提交拉取',
        item: library.find(entry => entry.id === item?.id) || item,
      });
    });
  }

  return <div className="md-stack">
    <div className="md-switch" role="group" aria-label="链接处理方式">
      {Object.entries(urlModes).map(([id, [name]]) =>
        <button key={id} aria-pressed={mode === id} disabled={busy}
          onClick={() => { setMode(id); setNotice(null); }}>{name}</button>)}
    </div>
    {!instant && unlock}
    <form onSubmit={submit}>
      <fieldset className="md-stack" disabled={busy}>
        <UrlField />
        <Metadata titleOnly={instant} />
        <div className="md-actions">
          <button className="md-primary" disabled={!instant && !adminKey}>
            <Icon name={instant ? 'play' : 'plus'} size={16} />{urlModes[mode][1]}
          </button>
        </div>
      </fieldset>
    </form>
  </div>;
}

export default function MediaDrawer({
  initialTab = 'upload', editId, lyricsId, deleteId, items, adminKey,
  onAdminKey, onClose, onSession, onPlay, onRefresh, offline, onUnlocked,
}) {
  const [tab, setTab] = useState(editId || lyricsId || deleteId ? 'manage' : initialTab);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const dialog = useRef(null);
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    node.querySelector('.md-content > .md-unlock input, [role="tabpanel"]:not([hidden]) input:is([type=password],[type=url])')?.focus();
    return () => node.close();
  }, []);

  function report(error) {
    if ([401, 403].includes(error.status)) onAdminKey('');
    setNotice({ error: error.message || '请求失败' });
  }

  async function run(operation) {
    if (busy) return;
    setNotice(null);
    setBusy(true);
    try {
      await operation();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  function switchTo(next) {
    setTab(next);
    setNotice(null);
    dialog.current.querySelector('.md-content').scrollTop = 0;
    dialog.current.querySelector('#md-tab-' + next).focus();
  }

  const shared = { adminKey, busy, run, onRefresh, setNotice };
  const unlock = !adminKey && <Unlock {...{ run, busy, offline, onAdminKey, onRefresh, onUnlocked }} />;

  return <dialog ref={dialog} className="media-drawer" aria-labelledby="md-title"
    onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
    onClick={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div className="md-body">
      <header className="md-split">
        <h2 id="md-title">{onUnlocked ? '收藏' : '上传与网盘'}</h2>
        {adminKey && <button disabled={busy} className="md-lock" title="清除口令"
          onClick={() => { onAdminKey(''); setNotice(null); }}>
          <Icon name="lock" size={14} />锁定
        </button>}
        <button type="button" aria-label="关闭" disabled={busy} onClick={onClose}><Icon name="x" size={20} /></button>
      </header>
      {!onUnlocked && <div role="tablist" aria-label="媒体操作">
        {tabs.map(([id, title], index) => <button key={id} id={'md-tab-' + id} role="tab" type="button"
          aria-selected={tab === id} aria-controls={'md-panel-' + id} tabIndex={tab === id ? 0 : -1}
          disabled={busy} onClick={() => switchTo(id)} onKeyDown={event => {
            const key = event.key;
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
            event.preventDefault();
            const next = key === 'Home' ? 0 : key === 'End' ? tabs.length - 1
              : (index + tabs.length + (key === 'ArrowLeft' ? -1 : 1)) % tabs.length;
            switchTo(tabs[next][0]);
          }}>{title}</button>)}
      </div>}
      <div className="md-content">
        {onUnlocked ? unlock : <>
          <section role="tabpanel" id="md-panel-upload" aria-labelledby="md-tab-upload" hidden={tab !== 'upload'}>
            <UploadQueue {...shared} {...{ items, unlock, onPlay }} />
          </section>
          <section role="tabpanel" id="md-panel-cloud" aria-labelledby="md-tab-cloud" hidden={tab !== 'cloud'}>
            {tab === 'cloud' && <CloudDrive {...shared} unlock={unlock} report={report} />}
          </section>
          <section role="tabpanel" id="md-panel-stream" aria-labelledby="md-tab-stream" hidden={tab !== 'stream'}>
            <StreamForm {...shared} {...{ unlock, onSession }} />
          </section>
          <section role="tabpanel" id="md-panel-manage" aria-labelledby="md-tab-manage" hidden={tab !== 'manage'}>
            {tab === 'manage' && (unlock || <Manage {...shared} {...{ items, editId, lyricsId, deleteId }} />)}
          </section>
        </>}
      </div>
      {busy && (tab !== 'upload' || !adminKey) && <div className="md-activity" role="status">处理中…</div>}
      {notice && <div className="md-notice md-split" role={notice.error ? 'alert' : 'status'}>
        <span>{notice.error || notice.success}</span>
        {notice.item?.streamUrl && <button disabled={busy} className="md-secondary"
          onClick={() => onPlay(notice.item)}>播放</button>}
      </div>}
    </div>
  </dialog>;
}
