const solid = { fill: 'currentColor', stroke: 'none' };

function seek(forward) {
  return <>
    <path transform={forward ? 'translate(24 0) scale(-1 1)' : undefined}
      d="M10.5 3.8A9 9 0 1 1 3.3 10.5M13.4 1.3l-2.9 2.5 3.35 2.1" />
    <g strokeWidth="1.45">
      <path d="m7.6 11.3 1.9-1.4v6" />
      <rect x="12.5" y="9.9" width="4" height="6" rx="2" />
    </g>
  </>;
}

const icons = {
  compass: <><circle cx="12" cy="12" r="9.5"/><path d="m16.2 7.8-2.4 6-6 2.4 2.4-6z"/></>,
  cloud: <path d="M7 19a5 5 0 1 1 0-10 6.5 6.5 0 0 1 12.6 1.9A4.2 4.2 0 0 1 18 19Z"/>,
  folder: <path d="M2 6a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2Z"/>,
  headphones: <><path d="M3 15v-3a9 9 0 1 1 18 0v3"/><rect x="3" y="12" width="5" height="9" rx="2"/><rect x="16" y="12" width="5" height="9" rx="2"/></>,
  film: <><rect x="2" y="4" width="20" height="16" rx="3"/><path d="m10 9 5 3-5 3z" fill="currentColor" /></>,
  prev: <g {...solid}><path d="M20.7 5.15c0-1.18-1.3-1.83-2.26-1.18L7.84 10.82a1.4 1.4 0 0 0 0 2.36l10.6 6.85c.96.65 2.26 0 2.26-1.18Z"/><rect x="3.5" y="3.75" width="3.1" height="16.5" rx="1.15"/></g>,
  shuffle: <path d="M3 6h2c6 0 8 12 13 12h3m-3-3 3 3-3 3M3 18h2q2.3 0 4.4-3m5.2-6Q16 6 18 6h3m-3-3 3 3-3 3"/>,
  repeat1: <><path d="M3 12V9a3 3 0 0 1 3-3h12l-3-3m6 9v3a3 3 0 0 1-3 3H6l3 3M11 11l2-1.5v5"/></>,
  heart: <path d="M20.3 5.5a5.3 5.3 0 0 0-7.6 0L12 6.3l-.7-.8a5.3 5.3 0 1 0-7.5 7.6L12 21l8.3-8a5.3 5.3 0 0 0 0-7.5Z"/>,
  disc: <><circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12a6 6 0 0 1 6-6m6 6a6 6 0 0 1-6 6"/></>,
  sleeve: <><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 3v18"/><circle cx="14" cy="12" r="3"/></>,
  grid: <>{[4,14].flatMap(x=>[4,14].map(y=><rect key={x+'-'+y} x={x} y={y} width="6.5" height="6.5" rx="1"/>))}</>,
  list: <path d="M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5"/>,
  down: <path d="m6 9 6 6 6-6"/>,
  up: <path d="m6 15 6-6 6 6"/>,
  moon: <path d="M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z"/>,
  eq: <path d="M5 3v4m0 4v10M2 9h6m4-6v10m0 4v4m-3-6h6m4-12v5m0 4v9m-3-11h6"/>,
  note: <><path d="M9 17V6l12-3v11M9 10l12-3"/><ellipse cx="6" cy="18" rx="3" ry="2.5"/><ellipse cx="18" cy="15" rx="3" ry="2.5"/></>,
  addqueue: <path d="M3 5h18M3 11h9M3 17h6m8-5v9m-4.5-4.5h9"/>,
  lyrics: <><path d="M5 5h14M5 10h9M5 15h5m10 0V9l2 1"/><circle cx="17" cy="17" r="3"/></>,
  play: <path {...solid} d="M5.5 4.55c0-1.4 1.5-2.2 2.7-1.48l12 7.44a1.75 1.75 0 0 1 0 2.98l-12 7.44c-1.2.72-2.7-.08-2.7-1.48Z" />,
  pause: <g {...solid}>
    <rect x="5" y="3.5" width="5" height="17" rx="1.4" />
    <rect x="14" y="3.5" width="5" height="17" rx="1.4" />
  </g>,
  next: <g {...solid}>
    <path d="M3.25 5.15c0-1.18 1.3-1.83 2.26-1.18l10.6 6.85a1.4 1.4 0 0 1 0 2.36l-10.6 6.85c-.96.65-2.26 0-2.26-1.18Z" />
    <rect x="17.9" y="3.75" width="3.1" height="16.5" rx="1.15" />
  </g>,
  back: seek(false),
  forward: seek(true),
  volume: <path d="M2 9h4l5.5-4.5v15L6 15H2ZM15.5 8.4a5 5 0 0 1 0 7.2M18.6 5.5a9 9 0 0 1 0 13" />,
  mute: <path d="M2 9h4l5.5-4.5v15L6 15H2Zm14.5 0 5.5 6m0-6-5.5 6" />,
  loop: <path d="m14.5 2.5 3.3 3.3-3.3 3.3M17.8 5.8H7.3A4.3 4.3 0 0 0 3 10.1V13m6.5 8.5-3.3-3.3 3.3-3.3m-3.3 3.3h10.5a4.3 4.3 0 0 0 4.3-4.3V11" />,
  ambilight: <>
    <rect x="5.5" y="7.5" width="13" height="9" rx="1.35" />
    <path d="M12 2.4v1.8m0 15.6v1.8M1.4 12h1.3m18.6 0h1.3M3 4l1.4 1.3m15.2 13.4L21 20m0-16-1.4 1.3M4.4 18.7 3 20" />
  </>,
  theater: <rect x="1.9" y="5.7" width="20.2" height="12.6" rx="1.7" />,
  sidebar: <>
    <rect x="2" y="4.5" width="20" height="15" rx="2" />
    <path d="M15.5 5v14" />
  </>,
  pip: <>
    <rect x="1.9" y="4.5" width="20.2" height="15" rx="1.8" />
    <rect {...solid} x="11.2" y="10.7" width="8.2" height="6.1" rx=".85" />
  </>,
  fullscreen: <path d="M8.5 3.5h-5v5m12-5h5v5m0 7v5h-5m-12-5v5h5" />,
  collapse: <path d="M3.5 8.5h5v-5m12 5h-5v-5m0 17v-5h5m-12 5v-5h-5" />,
  keyboard: <>
    <rect x="1.5" y="4.8" width="21" height="14.4" rx="2" />
    <path d="M5 9h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1M5 12.2h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1m3.4 0h.1M8.5 15.5h7" />
  </>,
  queue: <>
    <path d="M3 5.5h17M3 12h9M3 18.5h9" />
    <path {...solid} d="M15.5 11.4a.7.7 0 0 1 1.1-.6l5.5 3.7a.7.7 0 0 1 0 1.2l-5.5 3.7a.7.7 0 0 1-1.1-.6Z" />
  </>,
  search: <>
    <circle cx="10.5" cy="10.5" r="7.4" />
    <path d="m16 16 5 5" />
  </>,
  refresh: <path d="M20.7 4.5v5h-5M3.3 19.5v-5h5M20.5 9.2a8.9 8.9 0 0 0-16.6-1m-.4 6.6a8.9 8.9 0 0 0 16.6 1" />,
  plus: <path d="M4.5 12h15M12 4.5v15" />,
  x: <path d="m5.5 5.5 13 13m0-13-13 13" />,
  check: <path d="m3.8 12.5 5.3 5.3L20.3 6.6" />,
  link: <path d="m9.5 14.5 5-5m-3.6-2.2 2.6-2.6a4.1 4.1 0 1 1 5.8 5.8l-2.6 2.6m-3.6 3.6-2.6 2.6a4.1 4.1 0 1 1-5.8-5.8l2.6-2.6" />,
  upload: <path d="M3 14.5v4A1.5 1.5 0 0 0 4.5 20h15a1.5 1.5 0 0 0 1.5-1.5v-4M12 15V3.5m-5 5 5-5 5 5" />,
  lock: <>
    <rect x="4.5" y="10" width="15" height="11" rx="2" />
    <path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4.5v2" />
  </>,
  pencil: <path d="m3.3 20.7 1.1-5.2L16.7 3.2a1.4 1.4 0 0 1 2 0l2.1 2.1a1.4 1.4 0 0 1 0 2L8.5 19.6ZM14 6l4 4" />,
  trash: <path d="M3 6h18M9 6V3h6v3m-9.7 0 .9 13a2 2 0 0 0 2 2h7.6a2 2 0 0 0 2-2l.9-13M10 10v7m4-7v7" />,
  arrow: <path d="M5.5 18.5 18 6M7.5 6H18v10.5" />,
  more: <g {...solid}>
    <circle cx="5" cy="12" r="1.7" />
    <circle cx="12" cy="12" r="1.7" />
    <circle cx="19" cy="12" r="1.7" />
  </g>,
};

export default function Icon({ name, size = 20, ...props }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"
    aria-hidden="true" {...props}>{icons[name]}</svg>;
}
