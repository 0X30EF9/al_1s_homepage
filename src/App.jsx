import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchLibrary, fetchSystemStatus } from './api/mediaApi';
import { demoTracks } from './data/fallback';
import Icon from './components/Icon';
import AudioStage from './components/AudioStage';
import MediaShelf from './components/MediaShelf';
import RoomPanel from './components/RoomPanel';
import MiniDock from './components/MiniDock';
import useMediaSession from './hooks/useMediaSession';

const CinemaPlayer = lazy(() => import('./components/CinemaPlayer'));
const MediaDrawer = lazy(() => import('./components/MediaDrawer'));
const adminStorage = 'al-1s:admin';
function savedKey() {
  try { return sessionStorage.getItem(adminStorage) || ''; }
  catch { return ''; }
}

function Header({ music, offline, pending, status, onOpen, switchRoom }) {
  return <header className="masthead">
    <div className="wrap masthead-inner">
      <a href="#top" className="brand" aria-label="AL-1S CINEMA">
        <svg width="32" height="30" viewBox="0 0 32 30" fill="none" aria-hidden="true">
          <path d="M2 12v6M7.5 7v16M13 3v24M18.5 9v12M24 6v18M29.5 11v8" stroke="var(--accent)" strokeWidth="3.3" strokeLinecap="round"/>
        </svg>
        <strong>AL-1S</strong><span>CINEMA</span>
      </a>
      <nav className="rooms" aria-label="播放空间">
        <button aria-current={music} onClick={() => switchRoom('audio')}><Icon name="headphones" size={17}/>听音室</button>
        <button aria-current={!music} onClick={() => switchRoom('video')}><Icon name="film" size={18}/>影院</button>
      </nav>
      <div className="status" role="status">
        <i data-online={!!status || (!pending && !offline)}/>
        {status ? <>{status.ffmpegReady ? 'FFmpeg 就绪' : 'FFmpeg 未就绪'} · {status.bandwidthMbps} Mbps ABR
          {!!status.transcoding && <span>转码中 {status.transcoding}</span>}</>
          : pending ? '正在读取曲库' : offline ? '离线试听 · 3 Mbps 省流模式' : '曲库在线 · 3 Mbps'}
      </div>
      <button className="open-drawer" onClick={onOpen}><Icon name="plus" size={17}/>上传 / 网盘</button>
    </div>
  </header>;
}

function Colophon() {
  return <footer className="wrap colophon">
    <span>AL-1S CINEMA <b>·</b> al-1s.top</span>
    <nav aria-label="相关链接">
      <a href="/monitor/">监控</a><a href="/terminal">终端</a>
      <a href="./documents/resume.pdf" target="_blank" rel="noreferrer">简历</a>
      <a href="https://github.com/0X30EF9" target="_blank" rel="noreferrer">GitHub <Icon name="arrow" size={13}/></a>
    </nav>
  </footer>;
}

function useLibrary() {
  const [library, setLibrary] = useState({ items: [], pending: true });
  const [status, setStatus] = useState(null);
  const [refreshing, setRefreshing] = useState(true);
  const lastFetch = useRef(null);
  const refresh = useCallback(async () => {
    lastFetch.current?.abort();
    const request = lastFetch.current = new AbortController();
    setRefreshing(true);
    try {
      const result = await fetchLibrary(request.signal);
      if (request.signal.aborted) return [];
      // A transient refresh failure shouldn't replace a playing server track.
      setLibrary(prev => result.offline && !prev.pending && prev.items.length
        ? { ...prev, offline: true } : result);
      return result.offline ? [] : result.items;
    } catch (error) {
      if (error.name !== 'AbortError') throw error;
      return [];
    } finally {
      if (!request.signal.aborted) setRefreshing(false);
    }
  }, []);
  useEffect(() => {
    refresh();
    return () => lastFetch.current?.abort();
  }, [refresh]);

  useEffect(() => {
    let timer, previous;
    const controller = new AbortController();
    async function poll() {
      if (document.hidden) return;
      clearTimeout(timer);
      const next = await fetchSystemStatus(controller.signal).catch(() => null);
      if (controller.signal.aborted) return;
      setStatus(next);
      if (previous?.transcoding && previous.transcoding !== next?.transcoding && next) refresh();
      previous = next;
      timer = setTimeout(poll, next?.transcoding ? 5000 : 30000);
    }
    poll();
    document.addEventListener('visibilitychange', poll);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [refresh]);
  return { library, refreshing, status, refresh };
}

function reorder(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export default function App() {
  const { library, refreshing, status, refresh } = useLibrary();
  const [session, setSession] = useState([]);
  const [selection, setSelection] = useState({ kind: 'audio', request: 0 });
  const [queues, setQueues] = useState({});
  const [mode, setMode] = useState('repeat-all');
  const [theater, setTheater] = useState(false);
  const [drawer, setDrawer] = useState(null);
  const [adminKey, setAdminKey] = useState(savedKey);
  const [playing, setPlaying] = useState(false);
  const [favorites, setFavorites] = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem('al-1s:likes') || '[]')); }
    catch { return new Set(); }
  });
  const screen = useRef(null);
  const transportRef = useRef(null);
  const lastId = useRef({});
  const items = useMemo(() => {
    const entries = [...library.items, ...session.filter(s => !library.items.some(i => i.id === s.id))];
    // Only request demo artwork once we know the server has no music.
    return library.pending || library.items.some(i => i.kind === 'audio') ? entries : [...demoTracks, ...entries];
  }, [library, session]);
  const { kind, id, request } = selection;
  const music = kind === 'audio';
  const playlist = useMemo(() => items.filter(item => item.kind === kind), [kind, items]);
  const byId = useMemo(() => new Map(playlist.map(item => [item.id, item])), [playlist]);
  const queue = useMemo(() => queues[kind] ? queues[kind].map(key => byId.get(key)).filter(Boolean) : playlist,
    [byId, queues, playlist, kind]);
  const current = byId.get(id) || playlist[0];
  const pending = library.pending && !current;
  useEffect(() => {
    // Pin even the initially selected track when a library refresh reorders it.
    if (!current || current.id === id) return;
    lastId.current[kind] = current.id;
    setSelection({ kind, id: current.id, request: 0 });
  }, [kind, current, id]);
  const serverItems = library.offline ? [] : library.items;
  const onOpen = () => setDrawer({ initialTab: 'upload' });
  const toTop = () => screen.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  const setQueue = (type, ids) => setQueues(prev => ({ ...prev, [type]: ids }));

  function favorite(track) {
    const next = new Set(favorites);
    if (next.has(track.id)) next.delete(track.id);
    else next.add(track.id);
    setFavorites(next);
    try { localStorage.setItem('al-1s:likes', JSON.stringify([...next])); } catch { /* memory only */ }
  }

  function switchRoom(type) {
    if (type !== kind) {
      setPlaying(false);
      setTheater(false);
      setSelection({ kind: type, id: lastId.current[type], request: 0 });
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function play(item, automatic = false) {
    if (!item) return;
    if (!items.some(entry => entry.id === item.id)) setSession(list => [...list, item]);
    const order = queues[item.kind];
    if (order && !order.includes(item.id)) setQueue(item.kind, [...order, item.id]);
    lastId.current[item.kind] = item.id;
    setSelection(prev => ({ kind: item.kind, id: item.id, request: prev.request + 1 }));
    if (item.kind !== kind) setTheater(false);
    setPlaying(false);
    if (automatic) return;
    setDrawer(null);
    if (!document.fullscreenElement && screen.current.getBoundingClientRect().top < -5) toTop();
  }

  function advance(direction, ended = false) {
    if (!queue.length) return;
    const index = queue.findIndex(item => item.id === current?.id);
    let next = index < 0 ? 0 : (index + direction + queue.length) % queue.length;
    if (music && mode === 'shuffle' && queue.length > 1 && direction > 0) {
      next = (index + 1 + Math.floor(Math.random() * (queue.length - 1))) % queue.length;
    }
    if (ended && !music && next === 0) return;
    play(queue[next], true);
  }

  function changeKey(key) {
    setAdminKey(key);
    try {
      if (key) sessionStorage.setItem(adminStorage, key);
      else sessionStorage.removeItem(adminStorage);
    } catch { /* this tab only */ }
  }

  const onNext = () => advance(1);
  const onPrev = () => advance(-1);
  useMediaSession(current, playing, transportRef, onNext, onPrev);
  const controls = { item: current, playRequest: byId.has(id) ? request : 0, playing, onPlaying: setPlaying,
    disabled: !!drawer, onEnded: () => advance(1, true), onNext, onPrev, transportRef, onOpen };
  const common = { current, playing, onPlay: play, favorites, favorite, onOpen };
  return <div id="top">
    <Header {...{ music, onOpen, status, switchRoom, pending }} offline={library.offline}/>
    <main className="wrap">
      <div ref={screen} className={'screening' + (!music && theater ? ' is-theater' : '')}>
        {pending ? <div className="waiting-room" role="status"><Icon name="disc" size={34}/>正在读取曲库…</div>
          : music ? <AudioStage {...controls} mode={mode} setMode={setMode}
          liked={favorites.has(current?.id)} onLike={() => favorite(current)}/>
          : <Suspense fallback={<div className="cinema"/>}>
            <CinemaPlayer {...controls} theater={theater} onTheater={() => setTheater(t => !t)}/>
          </Suspense>}
        {!pending && (music || !theater) && <RoomPanel {...common} {...{ music, transportRef, queue }}
          onShuffle={() => setQueue(kind, reorder(queue.map(i => i.id)))}
          onClear={() => setQueue(kind, [])} onRestore={() => setQueue(kind, null)}
          onLyrics={serverItems.includes(current) ? () => setDrawer({initialTab:'manage', lyricsId:current.id}) : null}
          admin={!!adminKey}/>}
      </div>
      {!pending && <MediaShelf {...common} {...{ items, refreshing, kind, status }}
        categories={library.categories} offline={library.offline} onRefresh={refresh}
        onToggle={() => transportRef.current?.toggle()}
        canEdit={item => !!adminKey && serverItems.includes(item)}
        onManage={action => setDrawer({ initialTab:'manage', ...action })}
        onAdd={track => {
          const ids = queues[track.kind] || items.filter(i => i.kind === track.kind).map(i => i.id);
          setQueue(track.kind, [...ids.filter(key => key !== track.id), track.id]);
        }}/>}
    </main>
    <Colophon />
    <MiniDock {...{ screen, transportRef, current, playing, onNext, toTop }}/>
    {drawer && <Suspense fallback={<div role="status" className="loading-hub">正在打开上传中心…</div>}>
      <MediaDrawer {...drawer} adminKey={adminKey} onAdminKey={changeKey}
        items={serverItems} offline={library.offline} onPlay={play} onSession={play}
        onClose={() => setDrawer(null)} onRefresh={refresh} />
    </Suspense>}
  </div>;
}
