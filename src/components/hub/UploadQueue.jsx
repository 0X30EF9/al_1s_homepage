import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { saveLyrics, uploadFileChunked } from '../../api/mediaApi';
import Icon from '../Icon';
import { Metadata, readLrc } from './Fields';

const extensions = ['flac', 'mp3', 'wav', 'm4a', 'ogg', 'aac', 'mp4', 'webm', 'mkv', 'mov', 'lrc'];
const mb = bytes => (bytes / 1_000_000).toFixed(2);

// A progress event for one file shouldn't re-render the rest of the album.
const UploadRow = memo(function UploadRow({ row, tracks, busy, setRows, retry, onPlay }) {
  const { file, lyrics, target, status, progress, error, item } = row;
  const ref = useRef(null);
  const done = status === 'done';
  const percent = progress && Math.min(100, Math.floor(progress.loaded * 100 / file.size));
  const patch = update => patchRow(setRows, row.id, update);
  const remove = () => setRows(list => list.filter(entry => entry.id !== row.id));
  useEffect(() => {
    if (status === 'sending') ref.current.scrollIntoView({ block: 'nearest' });
  }, [status]);

  return <li ref={ref}>
    <div className="md-split">
      <div className="md-item">
        <strong title={file.name}>{file.name}</strong>
        <span>
          {done ? '已完成' : status === 'sending' ? '上传中' : lyrics ? '同步歌词' : file.size > 2 * 1024 * 1024 ? '分片上传' : '直接上传'}
          {' · '}{mb(file.size)} MB
        </span>
      </div>
      {done && item?.streamUrl && <button disabled={busy} type="button" onClick={() => onPlay(item)}>
        <Icon name="play" size={13} />立即播放
      </button>}
      {error && <button type="button" disabled={!retry || (lyrics && !tracks.some(track => track.id === target))}
        onClick={() => retry([row])}>重试</button>}
      {!busy && <button type="button" aria-label={'移除 ' + file.name} title="移出上传队列" onClick={remove}>
        <Icon name="x" size={16} />
      </button>}
    </div>
    {error && <p className="md-error">{error}</p>}
    {!done && status !== 'sending' && (lyrics ?
      <label className="md-attachment">关联曲目
        <select value={target} disabled={busy} onChange={event => patch({ target: event.target.value })}>
          <option value="">选择曲库中的歌曲</option>
          {tracks.map(track => <option key={track.id} value={track.id}>
            {[track.title, track.artist, track.album].filter(Boolean).join(' · ')}
          </option>)}
        </select>
        <small>选择后会替换这首歌原有的歌词。</small>
      </label> :
      <details className="md-tags">
        <summary>标题、艺术家、专辑与分类</summary>
        <fieldset disabled={busy}>
          <Metadata item={row.metadata} onChange={event => patch({
            metadata: { ...row.metadata, [event.target.name]: event.target.value.trim() },
          })} />
        </fieldset>
      </details>
    )}
    {progress && <div className="md-transfer">
      <div className="md-split">
        <strong>{percent}%</strong>
        <span>{mb(progress.loaded)} / {mb(file.size)} MB</span>
        <span>{percent === 100 ? '正在入库' : Math.round(progress.speed / 1000) + ' KB/s'}</span>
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
      added.push({ id: ++counter.current, file, lyrics: ext === 'lrc', target: '', metadata: {}, status: 'pending' });
    }
    setRows(list => [...list, ...added]);
    setNotice(added.length < files.length ? { error: '已跳过空文件或不支持的格式。' } : null);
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
            error: abort.signal.aborted ? '已取消上传' : error.message });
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
          const match = row.item?.id ? fresh.find(entry => entry.id === row.item.id) :
            added.find(entry => entry.fileName === row.file.name ||
              entry.title === (row.metadata.title || row.file.name.replace(/\.[^.]+$/, '')));
          if (match) patchRow(setRows, row.id, { item: match });
        }
      }
    }
    if (abort.signal.aborted) setNotice({ success: '队列已停止，未完成的文件可重新上传。' });
    else if (failed) setNotice({ error: '部分文件上传失败，可在队列中重试。' });
    else setNotice({ success: '已完成 ' + completed.length + ' 个文件。' });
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
      <strong>拖入文件，或点击选择</strong>
      <span>{extensions.join('  ').toUpperCase()}</span>
    </label>
    {!!rows.length && <ul className="md-list md-transfers">
      {rows.map(row => <UploadRow key={row.id} {...{ row, tracks, busy, setRows, onPlay }}
        retry={busy || !adminKey ? null : start} />)}
    </ul>}
    {waiting.length !== jobs.length && <p>请为歌词选择已有曲目。新歌上传后即可关联。</p>}
    <div className="md-actions">
      <p>超过 2 MB 的文件按 1 MB 分片，逐个上传。</p>
      {controller.current ?
        <button className="md-secondary" onClick={() => controller.current?.abort()}>取消上传</button> :
        <button className="md-primary" disabled={busy || !adminKey || !jobs.length}
          onClick={() => start(jobs)}>
          <Icon name="upload" size={16} />开始上传{jobs.length ? ' (' + jobs.length + ')' : ''}
        </button>}
    </div>
  </div>;
}
