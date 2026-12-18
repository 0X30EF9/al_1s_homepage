import { useEffect, useRef, useState } from 'react';
import { deleteItem, fetchLyrics, saveLyrics, updateItem } from '../../api/mediaApi';
import Icon from '../Icon';
import { ConfirmRemove, fields, Metadata, readLrc } from './Fields';

function Editor({ item, lyricsOnly, cancel, commit, adminKey }) {
  const [showLyrics, setShowLyrics] = useState(lyricsOnly);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [lyrics, setLyrics] = useState('');
  const [dirty, setDirty] = useState(false);
  const form = useRef(null);
  const { lyricsUrl, lyrics: inline } = item;

  useEffect(() => {
    form.current.querySelector('input[name=title], textarea')?.focus();
  }, []);

  // Fetch LRC only when the user opens the lyrics editor. Never overwrite a draft.
  useEffect(() => {
    if (!showLyrics || dirty || (!lyricsUrl && !inline)) return;
    const abort = new AbortController();
    setLoading(true);
    fetchLyrics({ lyricsUrl, lyrics: inline }, abort.signal).then(text => {
      if (!abort.signal.aborted) setLyrics(text);
    }).catch(() => {
      if (!abort.signal.aborted) setError('未能读取已有歌词，直接保存新歌词将覆盖原内容。');
    }).finally(() => {
      if (!abort.signal.aborted) setLoading(false);
    });
    return () => abort.abort();
  }, [lyricsUrl, inline, dirty, showLyrics]);

  function edit(text) {
    setLyrics(text);
    setDirty(true);
    setError('');
  }

  async function load(file) {
    if (!file) return;
    setLoading(true);
    try {
      edit(await readLrc(file));
    } catch (reason) {
      setError(reason.message);
    } finally {
      setLoading(false);
    }
  }

  function submit(event) {
    const data = fields(event);
    if (lyricsOnly) {
      commit(() => saveLyrics(adminKey, item.id, lyrics.trim()), '歌词已保存。');
    } else {
      if (dirty) data.lyrics = lyrics.trim();
      commit(() => updateItem(adminKey, item.id, data), '已保存曲目信息。');
    }
  }

  return <form ref={form} onSubmit={submit} className="md-stack">
    <h3>{lyricsOnly ? '同步歌词' : '编辑信息'}<small>{item.title}</small></h3>
    {!lyricsOnly && <Metadata required item={item} />}
    {!showLyrics && item.kind === 'audio' && <button type="button" className="md-secondary"
      onClick={() => setShowLyrics(true)}>编辑同步歌词</button>}
    {showLyrics && <div>
      <div className="md-split">
        <label htmlFor="md-lrc">同步歌词</label>
        <label className="md-pick-lrc">
          <Icon name="upload" size={14} />导入 .lrc
          <input type="file" accept=".lrc" disabled={loading} onChange={event => {
            load(event.target.files[0]);
            event.target.value = '';
          }} />
        </label>
      </div>
      <textarea id="md-lrc" rows="8" value={lyrics} readOnly={loading} spellCheck="false"
        onChange={event => edit(event.target.value)}
        placeholder={loading ? '正在读取歌词…' : '粘贴 LRC 歌词，例如 [00:12.50] 第一行歌词'} />
      {error && <p role="alert">{error}</p>}
    </div>}
    <div className="md-actions">
      <button type="button" onClick={cancel}>取消</button>
      <button className="md-primary" disabled={loading || (lyricsOnly && !dirty)}>
        {lyricsOnly ? '保存歌词' : '保存修改'}
      </button>
    </div>
  </form>;
}

export default function Manage({ items, editId, lyricsId, deleteId, adminKey, run, busy, onRefresh, setNotice }) {
  const [selection, setSelection] = useState({ id: deleteId || lyricsId || editId,
    action: deleteId ? 'delete' : lyricsId ? 'lyrics' : 'edit' });
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(50);
  const active = items.find(item => item.id === selection.id);

  function change(id, action) {
    setSelection({ id, action });
    setNotice(null);
  }

  function commit(operation, success) {
    run(async () => {
      await operation();
      change();
      await onRefresh();
      setNotice({ success });
    });
  }

  if (active) return <fieldset disabled={busy}>
    {selection.action === 'delete' ?
      <ConfirmRemove onCancel={() => change()}
        onConfirm={() => commit(() => deleteItem(adminKey, active.id), '已从曲库删除。')}>
        确认从服务器曲库永久删除《{active.title}》？
      </ConfirmRemove> :
      <Editor item={active} lyricsOnly={selection.action === 'lyrics'} {...{ commit, adminKey }}
        cancel={() => change()} />}
  </fieldset>;

  const needle = query.trim().toLowerCase();
  const visible = needle ? items.filter(item =>
    [item.title, item.artist, item.album, item.category].join(' ').toLowerCase().includes(needle)) : items;
  return <fieldset disabled={busy} className="md-stack">
    <label>
      <span className="md-url">
        <Icon name="search" size={16} />
        <input type="search" value={query} aria-label="搜索服务器曲库" placeholder="搜索曲目、艺术家、专辑或分类"
          onChange={event => { setQuery(event.target.value); setLimit(50); }} />
      </span>
    </label>
    {!visible.length ? <p>{items.length ? '没有匹配的曲目。' : '暂无可管理的媒体。'}</p> :
      <ul className="md-list">{visible.slice(0, limit).map(item => <li key={item.id} className="md-split">
        <div className="md-item">
          <strong title={item.title}>{item.title}</strong>
          <span>{[item.artist, item.album, item.format?.toUpperCase(), item.category].filter(Boolean).join(' · ')}</span>
        </div>
        {item.kind === 'audio' && <button type="button" onClick={() => change(item.id, 'lyrics')}>歌词</button>}
        <button type="button" aria-label={'编辑 ' + item.title} title="编辑信息" onClick={() => change(item.id, 'edit')}>
          <Icon name="pencil" size={16} />
        </button>
        <button type="button" aria-label={'删除 ' + item.title} title="删除" onClick={() => change(item.id, 'delete')}>
          <Icon name="trash" size={16} />
        </button>
      </li>)}</ul>}
    {visible.length > limit && <button type="button" onClick={() => setLimit(limit + 50)}>显示更多</button>}
  </fieldset>;
}
