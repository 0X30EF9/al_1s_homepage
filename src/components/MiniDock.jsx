import { useEffect, useState } from 'react';
import { observeTransport } from '../hooks/useMediaSession';
import { artistAlbum, timecode } from '../utils/media';
import TrackArt from './TrackArt';
import Icon from './Icon';
import '../styles/dock.css';

function DockProgress({ transportRef, item }) {
  const [clock, setClock] = useState({ time: 0, duration: item.duration || 0 });
  useEffect(() => observeTransport(transportRef, (media, time) => {
    setClock({ time, duration: media.duration || item.duration || 0 });
  }), [transportRef, item.duration]);
  const live = item.live || clock.duration === Infinity;
  const duration = live ? 0 : clock.duration;
  const time = Math.max(0, Math.min(clock.time, duration));
  if (live) return <span className="mini-time">LIVE</span>;
  return <div className="mini-time">
    <span>{timecode(time)}</span>
    <input aria-label="迷你播放器进度" type="range" min="0" max={duration || 1}
      step=".1" value={time} disabled={!duration}
      aria-valuetext={timecode(time) + ' / ' + timecode(duration)}
      style={{ '--position': (duration ? time / duration : 0) * 100 + '%' }}
      onChange={event => {
        const seconds = Number(event.target.value);
        setClock({ time: seconds, duration });
        transportRef.current?.seek(seconds);
      }} />
    <span>{timecode(duration)}</span>
  </div>;
}

export default function MiniDock({ screen, transportRef, current, playing, onNext, toTop, discovering }) {
  const [visible, setVisible] = useState(false);
  const [playedId, setPlayedId] = useState(null);
  useEffect(() => {
    if (playing) setPlayedId(current?.id);
  }, [playing, current?.id]);
  useEffect(() => {
    const stage = screen.current;
    if (!stage || discovering) return;
    let frame;
    const sync = () => {
      frame = null;
      const controls = stage.querySelector('[data-transport], .transport') || stage.firstElementChild;
      setVisible(window.scrollY > 0 && !!controls && controls.getBoundingClientRect().bottom <= 0);
    };
    const schedule = () => { frame ??= requestAnimationFrame(sync); };
    const resize = window.ResizeObserver && new ResizeObserver(schedule);
    resize?.observe(stage);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    sync();
    return () => {
      cancelAnimationFrame(frame);
      resize?.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [screen, current?.kind, discovering]);

  if (!current || !(discovering ? playing || playedId === current.id : visible)) return null;
  const audio = current.kind === 'audio';
  const byline = artistAlbum(current) || (!audio && (current.subtitle || current.format?.toUpperCase()));
  return <aside className="mini-dock" aria-label="迷你播放器">
    <div className="mini-inner">
      <button className="mini-track" onClick={toTop} aria-label={'返回播放器 · ' + current.title}>
        <TrackArt item={current} />
        <span>
          <strong>{current.title}</strong>
          {byline && <small title={byline}>{byline}</small>}
        </span>
      </button>
      <button className="mini-toggle" aria-label={playing ? '暂停' : '播放'}
        onClick={() => transportRef.current?.toggle()}>
        <Icon name={playing ? 'pause' : 'play'} size={19} />
      </button>
      <button aria-label={audio ? '下一首' : '下一部'} onClick={onNext}><Icon name="next" size={17}/></button>
      <DockProgress key={current.id} item={current} transportRef={transportRef}/>
      <button onClick={toTop} aria-label={audio ? '返回听音室' : '返回影院'}><Icon name="up" size={21}/></button>
    </div>
  </aside>;
}
