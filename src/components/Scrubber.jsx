import { useState } from 'react';
import { timecode } from '../utils/media';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export default function Scrubber({ videoRef, start, end, current, ranges, onDrag }) {
  const [hover, setHover] = useState(null);
  const [drag, setDrag] = useState(null);
  const length = end - start;
  const ratio = time => length > 0 ? clamp((time - start) / length, 0, 1) : 0;
  const time = drag ?? current;
  const seek = value => {
    if (length > 0) videoRef.current.currentTime = clamp(value, start, end);
  };

  function move(event, dragging) {
    if (!length) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const value = start + length * clamp((event.clientX - rect.left) / rect.width, 0, 1);
    setHover(value);
    if (dragging) {
      setDrag(value);
      seek(value);
    }
  }

  function finish() {
    setDrag(null);
    setHover(null);
    onDrag(false);
  }

  return <div className="scrub" tabIndex={length ? 0 : -1}
    role="slider" aria-label="播放进度" aria-disabled={!length}
    aria-valuemin={start} aria-valuemax={end} aria-valuenow={clamp(time, start, end)}
    aria-valuetext={timecode(time)} data-dragging={drag != null}
    onKeyDown={event => {
      if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        seek(event.key === 'Home' ? start : end);
      }
    }}
    onPointerDown={event => {
      if (event.button !== 0 || !length) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      onDrag(true);
      move(event, true);
    }}
    onPointerMove={event => move(event, event.currentTarget.hasPointerCapture(event.pointerId))}
    onPointerLeave={() => { if (drag == null) setHover(null); }}
    onPointerUp={event => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event, true);
      finish();
    }}
    onLostPointerCapture={finish} onPointerCancel={finish}>
    <div className="rail">
      {ranges.map(([from, to]) => <i className="buffered" key={from}
        style={{ left: ratio(from) * 100 + '%', width: (ratio(to) - ratio(from)) * 100 + '%' }} />)}
      <i className="elapsed" style={{ width: ratio(time) * 100 + '%' }}/>
    </div>
    {hover != null && length > 0 && <span className="scrub-tip"
      style={{ left: 'clamp(36px,' + ratio(hover) * 100 + '%,100% - 36px)' }}>{timecode(hover)}</span>}
  </div>;
}
