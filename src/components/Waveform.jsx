import { useMemo, useState } from 'react';
import { timecode } from '../utils/media';

const clamp = value => Math.min(1, Math.max(0, value));

export function getPeaks(item) {
  const data = item.waveform?.peaks || item.waveform;
  let seed = Array.from(item.id).reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 137);
  return Array.from({ length: 100 }, (_, i) => {
    if (Array.isArray(data) && data.length) {
      const pos = i / 99 * (data.length - 1);
      const lo = Math.floor(pos);
      const delta = pos - lo;
      const value = data[lo] * (1 - delta) + data[Math.ceil(pos)] * delta;
      return clamp(Math.abs(value) || 0);
    }
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const phrase = .18 + .43 * Math.sin(i * .109) ** 2 + .39 * Math.sin(i * .237) ** 2;
    return phrase * (.35 + .65 * seed / 4294967296);
  });
}

export default function Waveform({ item, current, duration, ranges, seek }) {
  const peaks = useMemo(() => getPeaks(item), [item]);
  const [hover, setHover] = useState(null);
  const played = duration ? clamp(current / duration) : 0;
  function update(event, commit) {
    if (!duration) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const position = clamp((event.clientX - bounds.left) / bounds.width);
    setHover(position);
    if (commit) seek(position * duration);
  }
  return <div className="timeline">
    <div role="slider" className="waveform" tabIndex={0} aria-label="音轨进度"
      aria-valuetext={timecode(current)} aria-valuemin={0} aria-valuemax={duration}
      aria-valuenow={Math.min(current, duration)} aria-disabled={!duration}
      onPointerDown={event => {
        if (event.button !== 0 || !duration) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        update(event, true);
      }}
      onPointerMove={event => update(event, event.currentTarget.hasPointerCapture(event.pointerId))}
      onPointerUp={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) update(event, true); setHover(null); }}
      onPointerLeave={() => setHover(null)} onPointerCancel={() => setHover(null)}
      onKeyDown={event => {
        if (['Home', 'End'].includes(event.key)) { event.preventDefault(); seek(event.key === 'Home' ? 0 : duration); }
      }}>
      {peaks.map((peak, i) => {
        const at = (i + .5) * duration / peaks.length;
        const buffered = ranges.some(([a, b]) => at >= a && at <= b);
        return <i key={i} className={i < played * 100 ? 'heard' : buffered ? 'loaded' : ''}
          style={{ height: 9 + peak * 91 + '%' }}/>;
      })}
      {hover !== null && <span style={{left: hover * 100 + '%'}}><b>{timecode(hover * duration)}</b></span>}
    </div>
    <div className="time-readout"><span>{timecode(current)}</span><span>{item.live ? 'LIVE' : timecode(duration)}</span></div>
  </div>;
}
