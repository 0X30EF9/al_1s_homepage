import { useEffect } from 'react';

const warm = [[196, 75, 40], [180, 106, 54], [151, 60, 39]];

// Give brighter pixels more weight so letterbox bars don't overwhelm the picture.
function sample(data, start, end) {
  const sum = [0, 0, 0];
  let total = 0;
  for (let y = 0; y < 9; y++) {
    for (let x = start; x < end; x++) {
      const i = 4 * (y * 16 + x);
      const weight = 16 + Math.max(data[i], data[i + 1], data[i + 2]);
      for (let c = 0; c < 3; c++) sum[c] += data[i + c] * weight;
      total += weight;
    }
  }
  return sum.map((channel) => channel / total);
}

export default function useAmbilight(videoRef, stageRef, enabled, item) {
  useEffect(() => {
    const stage = stageRef.current;
    const video = videoRef.current;
    if (!stage || !video || !enabled) return;
    function paint(colors) {
      colors.forEach((rgb, i) => {
        stage.style.setProperty(`--amb-${i + 1}`, `rgb(${rgb.map(Math.round).join(' ')})`);
      });
    }
    let colors = warm;
    paint(colors);
    if (!item?.streamUrl || item.kind === 'audio') return;

    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 9;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    let timer;
    let tainted = false;

    function stop() {
      clearInterval(timer);
      timer = undefined;
    }
    function update() {
      if (document.hidden || video.readyState < 2 || !video.videoWidth || tainted) return;
      try {
        ctx.drawImage(video, 0, 0, 16, 9);
        const { data } = ctx.getImageData(0, 0, 16, 9);
        const next = [sample(data, 0, 5), sample(data, 5, 11), sample(data, 11, 16)];
        colors = next.map((rgb, i) => rgb.map((v, c) => colors[i][c] * 0.7 + v * 0.3));
        paint(colors);
      } catch (error) {
        if (error.name === 'SecurityError') {
          tainted = true;
          stop();
          paint(warm);
        }
      }
    }
    function sync() {
      stop();
      if (video.paused || document.hidden || tainted) return;
      timer = setInterval(update, 200);
      update();
    }
    video.addEventListener('playing', sync);
    video.addEventListener('pause', stop);
    video.addEventListener('waiting', stop);
    document.addEventListener('visibilitychange', sync);
    sync();
    return () => {
      stop();
      video.removeEventListener('playing', sync);
      video.removeEventListener('pause', stop);
      video.removeEventListener('waiting', stop);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [videoRef, stageRef, enabled, item?.kind, item?.streamUrl]);
}
