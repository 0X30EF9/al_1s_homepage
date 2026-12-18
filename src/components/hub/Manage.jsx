import { useEffect, useRef, useState } from 'react';
import { deleteItem, enrichItem, enrichLibrary, fetchLyrics, lookupMetadata, saveLyrics, updateItem } from '../../api/mediaApi';
import { artistAlbum } from '../../utils/media';
import Icon from '../Icon';
import TrackArt from '../TrackArt';
import { ConfirmRemove, fields, Metadata, readLrc } from './Fields';

function Editor({ item, lyricsOnly, cancel, commit, adminKey }) {
  const [showLyrics, setShowLyrics] = useState(lyricsOnly);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [lyrics, setLyrics] = useState('');
  const [dirty, setDirty] = useState(false);
  const form = useRef(null);

  useEffect(() => {
    form.current.querySelector('input[name=title], textarea')?.focus();
  }, []);

  // Fetch LRC only when the user opens the lyrics editor. Never overwrite a draft.
  useEffect(() => {
    if (!showLyrics || dirty) return;
    const abort = new AbortController();
    setLoading(true);
    fetchLyrics(item, abort.signal).then(text => {
      if (!abort.signal.aborted) setLyrics(text);
    }).catch(() => {
      if (!abort.signal.aborted) setError('读取失败，保存将覆盖原歌词');
    }).finally(() => {
      if (!abort.signal.aborted) setLoading(false);
    });
    return () => abort.abort();
  }, [item, dirty, showLyrics]);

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
      commit(() => saveLyrics(adminKey, item.id, lyrics.trim()), '已保存');
    } else {
      if (dirty) data.lyrics = lyrics.trim();
      commit(() => updateItem(adminKey, item.id, data), '已保存');
    }
  }

  return <form ref={form} onSubmit={submit} className="md-stack">
    <h3>{lyricsOnly ? item.title : '编辑信息'}</h3>
    {!lyricsOnly && <Metadata required item={item} />}
    {!showLyrics && item.kind === 'audio' && <button type="button" className="md-secondary"
      onClick={() => setShowLyrics(true)}>编辑歌词</button>}
    {showLyrics && <div>
      <div className="md-split">
        <label htmlFor="md-lrc">歌词</label>
        <label className="md-pick-lrc">
          <Icon name="upload" size={14} />导入 LRC
          <input type="file" accept=".lrc" disabled={loading} onChange={event => {
            load(event.target.files[0]);
            event.target.value = '';
          }} />
        </label>
      </div>
      <textarea id="md-lrc" rows="8" value={lyrics} readOnly={loading} spellCheck="false"
        onChange={event => edit(event.target.value)}
        placeholder={loading ? '读取中…' : '粘贴歌词'} />
      {error && <p role="alert">{error}</p>}
    </div>}
    <div className="md-actions">
      <button type="button" onClick={cancel}>取消</button>
      <button className="md-primary" disabled={loading || (lyricsOnly && !dirty)}>保存</button>
    </div>
  </form>;
}

function Matches({ candidates, onChoose }) {
  if (!candidates.length) return <p className="md-matches">暂无结果</p>;
  return <div className="md-matches" role="group" aria-label="匹配信息">
    {candidates.slice(0, 5).map((candidate, index) => (
      <button key={index} type="button" onClick={() => onChoose(candidate)}>
        <TrackArt item={{ ...candidate, poster: candidate.poster || candidate.posterUrl || candidate.cover || candidate.artworkUrl }} />
        <span className="md-item">
          <strong>{candidate.title}</strong>
          <span>{artistAlbum(candidate)}</span>
        </span>
        <small>{candidate.year || candidate.releaseDate?.slice(0, 4)}</small>
      </button>
    ))}
  </div>;
}

function updatedMessage(result) {
  const updated = result?.updated ?? result?.updatedCount ?? result?.count ?? result?.changed;
  const count = Array.isArray(updated) ? updated.length : updated;
  return Number.isInteger(count) ? `已更新 ${count} 首` : '已补全';
}

export default function Manage({ items, editId, lyricsId, deleteId, adminKey, run, busy, onRefresh, setNotice }) {
  const [selection, setSelection] = useState({ id: deleteId || lyricsId || editId,
    action: deleteId ? 'delete' : lyricsId ? 'lyrics' : 'edit' });
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(50);
  const active = items.find(item => item.id === selection.id);

  function change(id, action, candidates) {
    setSelection({ id, action, candidates });
    setNotice(null);
  }

  function match({ id, title, artist, album, duration, fileName, filename = fileName }) {
    if (selection.id === id) return change();
    change();
    run(async () => {
      const candidates = await lookupMetadata(adminKey, { title, artist, album, duration, filename });
      change(id, 'match', candidates);
    });
  }

  function commit(operation, success) {
    run(async () => {
      const result = await operation();
      change();
      await onRefresh();
      setNotice({ success: typeof success === 'function' ? success(result) : success });
    });
  }

  if (active && selection.action !== 'match') return <fieldset disabled={busy}>
    {selection.action === 'delete' ?
      <ConfirmRemove onCancel={() => change()}
        onConfirm={() => commit(() => deleteItem(adminKey, active.id), '已删除')}>
        永久删除《{active.title}》？
      </ConfirmRemove> :
      <Editor item={active} lyricsOnly={selection.action === 'lyrics'} {...{ commit, adminKey }}
        cancel={() => change()} />}
  </fieldset>;

  const needle = query.trim().toLowerCase();
  const visible = needle ? items.filter(item =>
    [item.title, item.artist, item.album, item.category].join(' ').toLowerCase().includes(needle)) : items;
  return <fieldset disabled={busy} className="md-stack">
    <div className="md-manage-bar">
      <label className="md-url">
        <Icon name="search" size={16} />
        <input type="search" value={query} aria-label="搜索曲库" placeholder="搜索"
          onChange={event => { change(); setQuery(event.target.value); setLimit(50); }} />
      </label>
      <button type="button" className="md-secondary" disabled={!items.some(item => item.kind === 'audio')}
        onClick={() => commit(() => enrichLibrary(adminKey, { onlyMissing: true }), updatedMessage)}>补全曲库</button>
    </div>
    {!visible.length ? <p>{items.length ? '无匹配曲目' : '暂无曲目'}</p> :
      <ul className="md-list">{visible.slice(0, limit).map(item => <li key={item.id}>
        <div className="md-split md-track">
          <div className="md-item">
            <strong title={item.title}>{item.title}</strong>
            <span>{[item.artist, item.album, item.format?.toUpperCase(), item.category].filter(Boolean).join(' · ')}</span>
          </div>
          {item.kind === 'audio' && <>
            <button type="button" onClick={() => change(item.id, 'lyrics')}>歌词</button>
            <button type="button" aria-expanded={selection.id === item.id} onClick={() => match(item)}>匹配</button>
          </>}
          <button type="button" aria-label={'编辑 ' + item.title} title="编辑信息" onClick={() => change(item.id, 'edit')}>
            <Icon name="pencil" size={16} />
          </button>
          <button type="button" aria-label={'删除 ' + item.title} title="删除" onClick={() => change(item.id, 'delete')}>
            <Icon name="trash" size={16} />
          </button>
        </div>
        {selection.id === item.id && <Matches candidates={selection.candidates}
          onChoose={candidate => commit(() => enrichItem(adminKey, item.id, { candidate }), '已更新')} />}
      </li>)}</ul>}
    {visible.length > limit && <button type="button" onClick={() => setLimit(limit + 50)}>显示更多</button>}
  </fieldset>;
}
