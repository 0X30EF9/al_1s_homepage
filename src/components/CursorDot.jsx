import { useEffect, useState } from 'react';
import { motion, useMotionValue, useSpring } from 'framer-motion';

export default function CursorDot() {
  const [hovering, setHovering] = useState(false);
  const mx = useMotionValue(-100);
  const my = useMotionValue(-100);
  const sx = useSpring(mx, { stiffness: 600, damping: 40 });
  const sy = useSpring(my, { stiffness: 600, damping: 40 });

  useEffect(() => {
    const onMove = (e) => {
      mx.set(e.clientX);
      my.set(e.clientY);
    };
    const onOver = (e) => {
      setHovering(
        !!e.target.closest('a, button, .feature-card, .api-stat, .showcase-card')
      );
    };
    window.addEventListener('pointermove', onMove);
    document.addEventListener('pointerover', onOver);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerover', onOver);
    };
  }, [mx, my]);

  return (
    <motion.div
      className={`cursor-dot${hovering ? ' hovering' : ''}`}
      style={{ x: sx, y: sy }}
      animate={hovering ? { scale: 2.4, background: '#fff' } : { scale: 1, background: '#5f8cff' }}
      transition={{ type: 'spring', stiffness: 500, damping: 30 }}
    />
  );
}