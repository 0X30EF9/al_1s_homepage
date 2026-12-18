import { useEffect, useRef } from 'react';

export default function Spectrum({ analyser, playing }) {
  const ref = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const count = 26;
    const data = analyser && new Uint8Array(analyser.frequencyBinCount);
    const bins = data && Array.from({ length: count + 1 }, (_, i) =>
      Math.round(2 * Math.pow(data.length * .36, i / count)));
    const smooth = new Float32Array(count);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame;
    function draw(t) {
      if (playing && analyser) analyser.getByteFrequencyData(data);
      const live = playing && data?.some(Boolean);
      ctx.clearRect(0, 0, count * 4, 28);
      ctx.fillStyle = '#E85D3F';
      for (let i = 0; i < count; i++) {
        let peak = 0;
        if (live) {
          for (let j = bins[i]; j <= bins[i + 1]; j++) peak = Math.max(peak, data[j]);
          peak = peak / 255;
        } else {
          peak = .12 + .35 * Math.sin(t * .003 + i * .42) ** 2 + .52 * Math.sin(i * 1.74 - t * .004) ** 2;
        }
        smooth[i] = Math.max(peak, smooth[i] * .91);
        const height = Math.round(3 + smooth[i] * 23);
        ctx.fillRect(4 * i, (28 - height) / 2, 2, height);
      }
      if (playing && !reduced) frame = requestAnimationFrame(draw);
    }
    function size() {
      cancelAnimationFrame(frame);
      if (!canvas.clientWidth || !canvas.clientHeight) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(canvas.clientWidth * dpr);
      canvas.height = Math.round(canvas.clientHeight * dpr);
      ctx.setTransform(canvas.width / (4 * count), 0, 0, canvas.height / 28, 0, 0);
      draw(0);
    }
    const observer = new ResizeObserver(size);
    observer.observe(canvas);
    size();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [analyser, playing]);
  return <canvas className="spectrum" ref={ref} aria-hidden="true"/>;
}
