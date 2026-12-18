import { useState } from 'react';

function sampleCover(image) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 12;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  ctx.drawImage(image, 0, 0, 12, 12);
  const pixels = ctx.getImageData(0, 0, 12, 12).data;
  let weight = 0, red = 0, green = 0, blue = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b] = pixels.subarray(i, i + 3);
    const w = Math.max(0, r - b) * pixels[i + 3] / 255;
    red += r * w;
    green += g * w;
    blue += b * w;
    weight += w;
  }
  if (weight < 150) return;
  return [Math.max(red / weight, 132), Math.min(green / weight, 128), Math.min(blue / weight, 84)]
    .map(Math.round).join(' ');
}

export default function TrackArt({ item, onColor, large = false }) {
  const [broken, setBroken] = useState(null);
  const [plain, setPlain] = useState(null);
  const poster = (!onColor && !large && item?.thumb) || item?.poster || item?.artwork || item?.coverUrl;
  const cross = onColor && plain !== poster;
  const title = item?.title || 'AL-1S';
  const tone = Array.from(title).reduce((v, ch) => (v * 31 + ch.charCodeAt(0)) % 5, 0);
  return <span className="art" title={item?.posterCredit}>
    {poster && broken !== poster ? <img key={poster + !!cross} alt="" src={poster} decoding="async"
      crossOrigin={cross ? 'anonymous' : undefined} loading={onColor ? 'eager' : 'lazy'}
      onError={() => cross ? setPlain(poster) : setBroken(poster)}
      onLoad={onColor && cross ? event => {
        try { onColor(sampleCover(event.currentTarget)); } catch { /* use the warm room tone */ }
      } : undefined} /> :
      <span className="print" aria-hidden="true" data-tone={tone}>
        <b>{title.slice(0, 1)}</b><small>AL-1S　/　{item?.format?.toUpperCase()}</small>
      </span>}
  </span>;
}
