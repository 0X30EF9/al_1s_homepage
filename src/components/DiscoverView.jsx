import { useEffect, useState } from 'react';
import { fetchDiscoverRadio, fetchDiscoverTracks, isLibraryTrack } from '../api/discoverApi';
import { timecode } from '../utils/media';
import Icon from './Icon';
import TrackArt from './TrackArt';
import '../styles/discover.css';

const tracks = [
  ['热门', ''], ['华语', '华语'], ['电子', 'Electronic'], ['Lo-Fi', 'lofi'], ['爵士', 'Jazz'],
  ['古典', 'Classical'], ['氛围', 'Ambient'], ['摇滚', 'Rock'], ['流行', 'Pop'],
];
const stations = [
  ['热门', ''], ['华语', 'chinese'], ['爵士', 'jazz'], ['古典', 'classical'],
  ['Lo-Fi', 'lofi'], ['电子', 'electronic'], ['流行', 'pop'], ['摇滚', 'rock'],
];

function useDiscovery(cache) {
  const [filters, setFilters] = useState(() => cache.current?.filters || { radio: false, tag: '', q: '' });
  const [items, setItems] = useState(() => cache.current?.items || null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (filters === cache.current?.filters && !attempt && Date.now() - cache.current.time < 120000) return;
    const { radio, tag, q } = filters;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const { signal } = controller;
      try {
        const results = radio
          ? await fetchDiscoverRadio({ q, tag, limit: 30 }, signal)
          : await fetchDiscoverTracks({ q: tag === 'lofi' ? 'lofi' : q, genre: tag === 'lofi' ? '' : tag, limit: 30 }, signal);
        if (signal.aborted) return;
        if (results.length) cache.current = { filters, items: results, time: Date.now() };
        setItems(results);
      } catch {
        if (!signal.aborted) setItems([]);
      }
    }, q.trim() ? 300 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [filters, attempt, cache]);

  function search(next) {
    setItems(null);
    setFilters({ radio: filters.radio, tag: '', q: '', ...next });
  }
  function retry() {
    setItems(null);
    setAttempt(n => n + 1);
  }
  return { filters, search, items, retry };
}

function Collect({ item, saved, adminKey, onUnlock, onRefresh }) {
  const [state, setState] = useState('');
  useEffect(() => {
    if (state !== '已收藏') return;
    const timer = setTimeout(() => setState('完成'), 1800);
    return () => clearTimeout(timer);
  }, [state]);

  async function collect(key) {
    if (!key) return onUnlock(collect);
    setState('收藏中');
    try {
      const { saveStream } = await import('../api/hubApi');
      const { title, artist, album, poster, live, streamUrl } = item;
      await saveStream(key, {
        url: new URL(streamUrl, document.baseURI).href, kind: 'audio', title, artist, album, poster, live,
      });
      setState('已收藏');
      await onRefresh();
    } catch (error) {
      if (error.status === 401 || error.status === 403) {
        setState('');
        onUnlock(collect);
      } else setState('重试');
    }
  }

  const done = saved || state === '完成' || state === '已收藏';
  const label = done ? '已收藏' : state || '收藏';
  return <button className="discover-save" disabled={done || state === '收藏中'}
    title={label} aria-label={label + ' ' + item.title} onClick={() => collect(adminKey)}>
    <span aria-live="polite">
      {state === '已收藏' || state === '重试' ? state :
        <Icon name={done ? 'check' : state ? 'refresh' : 'plus'} size={18}/>}
    </span>
  </button>;
}

function Entry({ item, active, onPlay, featured, ...collect }) {
  const local = isLibraryTrack(item);
  const badge = local ? '曲库' : item.preview ? '试听' : '';
  const length = item.live ? 'LIVE' : item.duration > 0 ? timecode(item.duration) : '';
  const stamp = (length || badge) && <span className="discover-time">
    {badge && <span className="discover-badge">{badge}</span>}{length}
  </span>;
  return <li className="discover-entry">
    <button className="discover-play" onClick={onPlay} aria-current={active}
      aria-label={['播放', item.title, item.artist, badge].filter(Boolean).join(' ')}>
      <span className="discover-cover">
        <TrackArt item={item}/>
        <span className="discover-trigger"><Icon name="play" size={17}/></span>
        {featured && stamp}
      </span>
      <span className="discover-name">
        <strong title={item.title}>{item.title}</strong>
        {item.artist && <small title={item.artist}>{item.artist}</small>}
      </span>
      {!featured && stamp}
    </button>
    {!local && <Collect item={item} {...collect}/>}
  </li>;
}

export default function DiscoverView({ cache, current, playing, library, onPlay, ...collect }) {
  const { filters: { radio, tag, q }, search, items, retry } = useDiscovery(cache);
  const saved = new Set(library.flatMap(item => [item.url, item.streamUrl, item.originalUrl]).filter(Boolean));
  const featured = radio ? 0 : 4;
  const row = (item, isFeatured = false) => <Entry key={item.id} item={item} active={playing && current?.id === item.id}
    featured={isFeatured} onPlay={() => onPlay(item, items)}
    saved={saved.has(item.streamUrl) || (item.streamUrl.startsWith('/') && saved.has(globalThis.location?.origin + item.streamUrl))}
    {...collect}/>;

  return <section className="discover" aria-label="发现">
    <div className="discover-head">
      <div className="discover-modes" role="group" aria-label="发现">
        <button aria-pressed={!radio} onClick={() => search({ radio: false })}>曲库</button>
        <button aria-pressed={radio} onClick={() => search({ radio: true })}>电台</button>
      </div>
      <label className="discover-search">
        <Icon name="search" size={17}/>
        <input type="search" value={q} aria-label={radio ? '搜索电台' : '搜索歌名、艺人'}
          placeholder={radio ? '搜索电台' : '搜索歌名、艺人'} onChange={event => search({ q: event.target.value })}/>
      </label>
    </div>
    <div className="discover-tags" role="group" aria-label="分类">
      {(radio ? stations : tracks).map(([label, value]) => <button key={value}
        aria-pressed={!q.trim() && tag === value} onClick={() => search({ tag: value })}>{label}</button>)}
    </div>
    {!items?.length ? <div className="discover-empty" role="status">
      {!items ? '载入中…' : <>暂无结果<button onClick={retry}>重试</button></>}
    </div> : <>
      {!!featured && <ul className="discover-albums">{items.slice(0, featured).map(item => row(item, true))}</ul>}
      {items.length > featured && <ul className="discover-list">{items.slice(featured).map(item => row(item))}</ul>}
    </>}
  </section>;
}
