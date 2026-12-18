import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { saveLyrics, uploadFileChunked } from '../../api/mediaApi';
import { isAudioFilename, parseFilenameMeta } from '../../utils/media';
import Icon from '../Icon';
import { Metadata, readLrc } from './Fields';

const extensions = ['flac', 'mp3', 'wav', 'm4a', 'ogg', 'aac', 'mp4', 'webm', 'mkv', 'mov', 'lrc'];
const mb = bytes => (bytes / 1_000_000).toFixed(2);

// A progress event for one file shouldn't re-render the rest of the album.
const UploadRow = memo(function UploadRow({ row, tracks, busy, setRows, retry, onPlay }) {
  const { file, lyrics, target, status, progress, error, item, preview, metadata } = row;
  const ref = useRef(null);
  const done = status === 'done';
  const title = preview && (item?.title || metadata.title || preview.title);
  const details = [
    preview && (item?.artist || metadata.artist || preview.artist),
    preview && (item?.album || metadata.album || preview.album),
    done && '已完成',
    !progress && mb(file.size) + ' MB',
  ].filter(Boolean).join(' · ');
  const percent = progress && Math.min(100, Math.floor(progress.loaded * 100 / file.size));
  const patch = update => patchRow(setRows, row.id, update);
  const remove = () => setRows(list => list.filter(entry => entry.id !== row.id));
  useEffect(() => {
    if (status === 'sending') ref.current.scrollIntoView({ block: 'nearest' });
  }, [status]);

  return <li ref={ref}>
    <div className="md-split">
      <div className="md-item">
        <strong title={file.name}>{title || file.name}</strong>
        {details && <span title={details}>{details}</span>}
      </div>
      {done && item?.streamUrl && <button disabled={busy} type="button" onClick={() => onPlay(item)}>
        <Icon name="play" size={13} />播放
      </button>}
      {error && <button type="button" disabled={!retry || (lyrics && !tracks.some(track => track.id === target))}
        onClick={() => retry([row])}>重试</button>}
      {!busy && <button type="button" aria-label={'移除 ' + file.name} title="移除" onClick={remove}>
        <Icon name="x" size={16} />
      </button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {!done && status !== 'sending' && (lyrics ?
      <label className="md-attachment">替换歌词
        <select value={target} disabled={busy} onChange={event => patch({ target: event.target.value })}>
          <option value="">{tracks.length ? '选择曲目' : '暂无曲目'}</option>
          {tracks.map(track => <option key={track.id} value={track.id}>
            {[track.title, track.artist, track.album].filter(Boolean).join(' · ')}
          </option>)}
        </select>
      </label> :
      <details className="md-tags">
        <summary>编辑信息</summary>
        <fieldset disabled={busy}>
          <Metadata autoParse={!!preview} item={metadata} onChange={event => patch({
            metadata: { ...metadata, [event.target.name]: event.target.value.trim() },
          })} />
        </fieldset>
      </details>
    )}
    {progress && <div className="md-transfer">
      <div className="md-split">
        <strong>{percent}%</strong>
        <span>{mb(progress.loaded)} / {mb(file.size)} MB</span>
        <span>{percent === 100 ? '入库中' : Math.round(progress.speed / 1000) + ' KB/s'}</span>
      </div>
      <progress aria-label={file.name + ' 上传进度'} value={progress.loaded} max={file.size} />
    </div>}
  </li>;
});

function patchRow(setRows, id, update) {
  setRows(list => list.map(row => row.id === id ? { ...row, ...update } : row));
}

export default function UploadQueue({ items, unlock, adminKey, busy, run, onRefresh, onPlay, setNotice }) {
  const [rows, setRows] = useState([]);
  const [dragging, setDragging] = useState(false);
  const counter = useRef(0);
  const controller = useRef(null);
  const tracks = useMemo(() => items.filter(item => item.kind === 'audio'), [items]);
  const waiting = rows.filter(row => row.status !== 'done');
  const jobs = waiting.filter(row => !row.lyrics || tracks.some(track => track.id === row.target));

  useEffect(() => () => controller.current?.abort(), []);

  function choose(files) {
    setDragging(false);
    if (busy || !files.length) return;
    const added = [];
    for (const file of files) {
      const ext = file.name.toLowerCase().split('.').pop();
      if (!extensions.includes(ext) || !file.size) continue;
      // Only user edits belong in metadata. Embedded tags take precedence over this preview.
      const preview = isAudioFilename(file.name) ? parseFilenameMeta(file.name) : null;
      added.push({ id: ++counter.current, file, lyrics: ext === 'lrc', target: '', preview, metadata: {}, status: 'pending' });
    }
    setRows(list => [...list, ...added]);
    setNotice(added.length < files.length ? { error: '已跳过无效文件' } : null);
  }

  async function transfer(batch) {
    const abort = new AbortController();
    controller.current = abort;
    const completed = [];
    let failed = 0;
    try {
      // Keep a single upload in flight, even when uploading an entire album.
      for (const row of batch) {
        if (abort.signal.aborted) break;
        patchRow(setRows, row.id, { status: 'sending', error: null, progress: { loaded: 0, speed: 0 } });
        try {
          let item;
          if (row.lyrics) {
            const text = await readLrc(row.file);
            await saveLyrics(adminKey, row.target, text, abort.signal);
          } else {
            item = await uploadFileChunked(adminKey, row.file, row.metadata,
              progress => patchRow(setRows, row.id, { progress }), abort.signal);
          }
          completed.push({ ...row, item });
          patchRow(setRows, row.id, { status: 'done', item, progress: null });
        } catch (error) {
          patchRow(setRows, row.id, { status: 'failed', progress: null,
            error: abort.signal.aborted ? '已取消' : error.message });
          if ([401, 403].includes(error.status)) throw error;
          failed++;
        }
      }
    } finally {
      controller.current = null;
      if (completed.length) {
        const fresh = await onRefresh();
        const known = new Set(items.map(entry => entry.id));
        const added = fresh.filter(entry => !known.has(entry.id));
        for (const row of completed) {
          if (row.lyrics) continue;
          let match = row.item?.id ? fresh.find(entry => entry.id === row.item.id) :
            added.find(entry => (entry.fileName || entry.filename) === row.file.name);
          if (!match && !row.item?.id) {
            const title = row.metadata.title || row.preview?.title || row.file.name.replace(/\.[^.]+$/, '');
            const candidates = added.filter(entry => entry.title === title);
            if (candidates.length === 1) match = candidates[0];
          }
          if (match) patchRow(setRows, row.id, { item: match });
        }
      }
    }
    if (abort.signal.aborted) setNotice({ success: '已取消上传' });
    else if (failed) setNotice({ error: failed + ' 项上传失败' });
    else setNotice({ success: '已上传 ' + completed.length + ' 项' });
  }

  const start = batch => {
    if (adminKey && batch.length) run(() => transfer(batch));
  };

  return <div className="md-stack">
    {unlock}
    <label className={'md-drop' + (dragging ? ' is-dragging' : '')}
      onDragOver={event => { event.preventDefault(); if (!busy) setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={event => { event.preventDefault(); choose(event.dataTransfer.files); }}>
      <input type="file" multiple aria-label="选择媒体或歌词文件" disabled={busy}
        accept={extensions.map(ext => '.' + ext).join(',')}
        onChange={event => { choose(event.target.files); event.target.value = ''; }} />
      <Icon name="upload" size={25} />
      <strong>拖入或选择文件</strong>
    </label>
    {!!rows.length && <ul className="md-list md-transfers">
      {rows.map(row => <UploadRow key={row.id} {...{ row, tracks, busy, setRows, onPlay }}
        retry={busy || !adminKey ? null : start} />)}
    </ul>}
    <div className="md-actions">
      {controller.current ?
        <button className="md-secondary" onClick={() => controller.current?.abort()}>取消</button> :
        <button className="md-primary" disabled={busy || !adminKey || !jobs.length}
          onClick={() => start(jobs)}>
          <Icon name="upload" size={16} />上传{jobs.length ? ' (' + jobs.length + ')' : ''}
        </button>}
    </div>
  </div>;
}
