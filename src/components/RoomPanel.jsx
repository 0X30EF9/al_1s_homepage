import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchLyrics } from '../api/mediaApi';
import { isHls, timecode } from '../utils/media';
import { audioOptions } from '../utils/quality';
import Icon from './Icon';
import TrackArt from './TrackArt';
import '../styles/panel.css';

function parseLrc(text) {
  const offset = Number(text.match(/\[offset:\s*([+-]?\d+)\]/i)?.[1] || 0) / 1000;
  const moments = new Map();
  const stamp = /\[(\d+):([0-5]?\d(?:\.\d+)?)\]/g;
  for (const line of text.split(/\r?\n/)) {
    const words = line.replace(stamp, '').trim();
    if (!words) continue;
    for (const [, minutes, seconds] of line.matchAll(stamp)) {
      const at = Math.max(0, Number(minutes) * 60 + Number(seconds) - offset);
      // Keep translations and repeated timestamps aligned.
      moments.set(at, moments.has(at) ? moments.get(at) + '\n' + words : words);
    }
  }
  return [...moments.entries()].sort(([a], [b]) => a - b);
}

function SyncedLyrics({ text, transportRef, playing, expanded }) {
  const lines = useMemo(() => parseLrc(text), [text]);
  const [active, setActive] = useState(-1);
  const list = useRef(null);

  useEffect(() => {
    const media = transportRef.current?.element;
    function sync(event) {
      const seconds = event?.type === 'roomseek' ? event.detail : media?.currentTime || 0;
      let left = 0;
      let right = lines.length;
      while (left < right) {
        const mid = Math.floor((left + right) / 2);
        if (lines[mid][0] <= seconds) left = mid + 1;
        else right = mid;
      }
      setActive(left - 1);
    }
    sync();
    media?.addEventListener('timeupdate', sync);
    media?.addEventListener('seeked', sync);
    window.addEventListener('roomseek', sync);
    return () => {
      media?.removeEventListener('timeupdate', sync);
      media?.removeEventListener('seeked', sync);
      window.removeEventListener('roomseek', sync);
    };
  }, [transportRef, lines, playing]);

  useEffect(() => {
    const box = list.current;
    const line = box?.children[active];
    if (line) box.scrollTo({ top: line.offsetTop + (line.offsetHeight - box.clientHeight) / 2 });
  }, [active, expanded, lines]);

  return <div className="room-scroll room-lyrics" ref={list}>
    {!lines.length ? <p>{text}</p> : lines.map(([at, words], index) =>
      <button key={at} aria-current={index === active} title={timecode(at)}
        onClick={() => { transportRef.current?.seek(at); setActive(index); }}>{words}</button>)}
  </div>;
}

function Lyrics({ current, admin, onLyrics, ...props }) {
  const inline = typeof current.lyrics === 'string' ? current.lyrics.trim() : '';
  const [text, setText] = useState(inline);
  const [loading, setLoading] = useState(!!current.lyricsUrl && !text);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    if (inline || !current.lyricsUrl) {
      setText(inline);
      setLoading(false);
      return;
    }
    setLoading(true);
    fetchLyrics(current, abort.signal).then(data => {
      if (!abort.signal.aborted) setText(typeof data === 'string' ? data.trim() : '');
    }).catch(() => {
      if (!abort.signal.aborted) setFailed(true);
    }).finally(() => {
      if (!abort.signal.aborted) setLoading(false);
    });
    return () => abort.abort();
  }, [current, retry, inline]);

  if (text && !failed && !loading) return <SyncedLyrics text={text} {...props}/>;
  return <div className="room-blank">
    <Icon name="lyrics" size={26}/>
    <p role="status">{loading ? '正在载入歌词…' : failed ? '歌词载入失败' : '暂无同步歌词'}</p>
    {!loading && failed && <button onClick={() => setRetry(n => n + 1)}>重新载入</button>}
    {!loading && onLyrics && <button onClick={onLyrics}>
      <Icon name="plus" size={15}/>{admin ? '粘贴或上传 LRC' : '解锁并添加歌词'}
    </button>}
  </div>;
}

function encoding(item) {
  if (isHls(item)) return 'HLS';
  if (item.kind !== 'audio') return item.format?.toUpperCase();
  const options = audioOptions(item);
  const preferred = options.find(option => option.id === '192') || options[0];
  if (!preferred) return item.format?.toUpperCase();
  return [preferred.codec, preferred.kbps && preferred.kbps + 'k'].filter(Boolean).join(' ');
}

function Queue({ queue, current, playing, onPlay, onShuffle, onClear, onRestore, expanded }) {
  const list = useRef(null);
  useEffect(() => {
    const box = list.current;
    const row = box?.querySelector('[aria-current="true"]');
    if (!row) return;
    const top = row.offsetTop;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (top + row.offsetHeight > box.scrollTop + box.clientHeight) {
      box.scrollTop = top + row.offsetHeight - box.clientHeight;
    }
  }, [current?.id, queue, expanded]);

  if (!queue.length) return <div className="room-blank">
    <Icon name="queue" size={24}/><p>队列为空</p>
    <button onClick={onRestore}><Icon name="refresh" size={15}/>恢复曲库队列</button>
  </div>;

  return <>
    <div className="room-scroll room-queue" ref={list}>
      {queue.map(item => {
        const active = item.id === current?.id;
        return <button key={item.id} className="room-row" aria-current={active} onClick={() => onPlay(item)}>
          <TrackArt item={item}/>
          <span className="room-name">
            <strong>{active && <span className="room-meter" data-playing={playing} aria-hidden="true">
              <i/><i/><i/><i/>
            </span>}<span title={item.title}>{item.title}</span></strong>
            <small>{item.artist || item.album || item.subtitle || item.category || '未知艺术家'}</small>
          </span>
          <span className="room-info">
            {item.live ? 'LIVE' : item.duration > 0 ? timecode(item.duration) : '–:––'}
            <small>{encoding(item)}</small>
          </span>
        </button>;
      })}
    </div>
    <div className="room-actions">
      <button onClick={onShuffle} disabled={queue.length < 2}><Icon name="shuffle" size={16}/>打乱</button>
      <button onClick={onClear} title="仅清空播放队列"><Icon name="trash" size={15}/>清空</button>
    </div>
  </>;
}

export default function RoomPanel({ music, current, queue, playing, transportRef, onLyrics, admin, ...props }) {
  const [lyrics, setLyrics] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const showLyrics = music && current && lyrics;
  const tabs = music && current ? ['queue', 'lyrics'] : ['queue'];
  const selected = showLyrics ? 'lyrics' : 'queue';

  function select(id) {
    setLyrics(id === 'lyrics');
    setExpanded(true);
  }

  return <aside className="room-panel" aria-label="播放列表与歌词" data-expanded={expanded}>
    <div className="room-tabs">
      <div role="tablist" aria-label="播放信息">
        {tabs.map(id => <button key={id} id={'room-tab-' + id} role="tab" aria-selected={selected === id}
          tabIndex={selected === id ? 0 : -1} aria-controls="room-content" onClick={() => select(id)}
          onKeyDown={event => {
            if (tabs.length < 2 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === 'Home' ? 'queue' : event.key === 'End' ? 'lyrics'
              : id === 'lyrics' ? 'queue' : 'lyrics';
            select(next);
            document.getElementById('room-tab-' + next).focus();
          }}>
          <Icon name={id} size={17}/>
          {id === 'lyrics' ? '同步歌词' : <>播放队列<small>{queue.length}</small></>}
        </button>)}
      </div>
      <button className="room-expand" aria-controls="room-content" aria-expanded={expanded}
        aria-label={expanded ? '收起面板' : '展开面板'} onClick={() => setExpanded(!expanded)}>
        <Icon name={expanded ? 'up' : 'down'} size={17}/>
      </button>
    </div>
    <div id="room-content" role="tabpanel" aria-labelledby={'room-tab-' + selected}>
      {showLyrics ? <Lyrics key={current.id} {...{ current, playing, expanded, transportRef, onLyrics, admin }}/> :
        <Queue {...props} {...{ queue, current, playing, expanded }}/>}
    </div>
  </aside>;
}
