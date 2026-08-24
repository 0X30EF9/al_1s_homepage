import { useEffect, useRef } from 'react';

export default function Background() {
  const canvasRef = useRef(null);
  const mouseRef = useRef({ x: -9999, y: -9999, active: false });

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const isFine = window.matchMedia('(pointer: fine)').matches;
    const DPR = Math.min(window.devicePixelRatio || 1, 2);
    let W = 0;
    let H = 0;
    let particles = [];
    let raf = 0;

    const spawn = (anywhere) => {
      const edge = Math.random() > 0.5;
      return {
        x: anywhere ? Math.random() * W : edge ? (Math.random() > 0.5 ? 0 : W) : Math.random() * W,
        y: anywhere ? Math.random() * H : edge ? Math.random() * H : Math.random() * H,
        vx: (Math.random() - 0.5) * 0.32 * DPR,
        vy: (Math.random() - 0.5) * 0.32 * DPR,
        r: (Math.random() * 1.6 + 0.6) * DPR,
        c: `hsla(${210 + Math.random() * 40}, 85%, ${60 + Math.random() * 20}%, 1)`,
      };
    };

    const resize = () => {
      W = canvas.width = innerWidth * DPR;
      H = canvas.height = innerHeight * DPR;
      canvas.style.width = innerWidth + 'px';
      canvas.style.height = innerHeight + 'px';
      const count = Math.min(120, Math.floor((innerWidth * innerHeight) / 16000));
      particles = Array.from({ length: count }, () => spawn(true));
    };

    const draw = () => {
      ctx.clearRect(0, 0, W, H);
      const maxDist = 130 * DPR;
      const m = mouseRef.current;

      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        if (p.x < -20) p.x = W + 20;
        if (p.x > W + 20) p.x = -20;
        if (p.y < -20) p.y = H + 20;
        if (p.y > H + 20) p.y = -20;

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = p.c;
        ctx.globalAlpha = 0.85;
        ctx.fill();

        if (isFine && m.active) {
          const dm = Math.hypot(p.x - m.x * DPR, p.y - m.y * DPR);
          if (dm < 180 * DPR) {
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(m.x * DPR, m.y * DPR);
            ctx.strokeStyle = 'rgba(95,140,255,0.35)';
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }
      }

      for (let i = 0; i < particles.length; i++) {
        for (let j = i + 1; j < particles.length; j++) {
          const a = particles[i];
          const b = particles[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < maxDist * maxDist) {
            const alpha = (1 - Math.sqrt(d2) / maxDist) * 0.28;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.strokeStyle = `rgba(110, 168, 255, ${alpha})`;
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(draw);
    };

    const onMove = (e) => {
      mouseRef.current.x = e.clientX;
      mouseRef.current.y = e.clientY;
      mouseRef.current.active = true;
    };
    const onLeave = () => {
      mouseRef.current.active = false;
    };

    resize();
    draw();
    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerleave', onLeave);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  return (
    <>
      <canvas id="bg" ref={canvasRef} aria-hidden="true" />
      <div className="aurora" aria-hidden="true">
        <span className="aurora-blob b1" />
        <span className="aurora-blob b2" />
        <span className="aurora-blob b3" />
      </div>
      <div className="grain" aria-hidden="true" />
    </>
  );
}