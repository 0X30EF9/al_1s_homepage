import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

const LINKS = [
  { id: 'product', label: '产品' },
  { id: 'teleop', label: '遥操作' },
  { id: 'api', label: 'API' },
  { id: 'showcase', label: '案例' },
];

export default function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState('');

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const obs = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) setActive(entry.target.id);
        });
      },
      { rootMargin: '-40% 0px -55% 0px' }
    );
    LINKS.forEach((l) => {
      const el = document.getElementById(l.id);
      if (el) obs.observe(el);
    });
    return () => obs.disconnect();
  }, []);

  const go = (id) => {
    setOpen(false);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <header className={`site-header${scrolled ? ' scrolled' : ''}`}>
      <nav className="nav container">
        <a className="brand" href="#home" onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
          <span className="brand-mark">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l2.8 2.8M16.2 16.2L19 19M19 5l-2.8 2.8M7.8 16.2L5 19" strokeLinecap="round" />
            </svg>
          </span>
          <span className="brand-name">LinkBot<em>AI</em></span>
        </a>
        <ul className="nav-links" id="navLinks">
          {LINKS.map((l) => (
            <li key={l.id}>
              <a
                className={`nav-link${active === l.id ? ' active' : ''}`}
                onClick={(e) => { e.preventDefault(); go(l.id); }}
              >
                {l.label}
              </a>
            </li>
          ))}
        </ul>
        <div className="nav-cta">
          <a className="btn btn-primary btn-sm" onClick={(e) => { e.preventDefault(); go('cta'); }}>
            立即体验
          </a>
          <button
            className={`nav-toggle${open ? ' open' : ''}`}
            onClick={() => setOpen((v) => !v)}
            aria-label="切换菜单"
            aria-expanded={open}
          >
            <span /><span /><span />
          </button>
        </div>
      </nav>
      <AnimatePresence>
        {open && (
          <motion.ul
            className="nav-links-mobile"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.3, ease: 'easeInOut' }}
          >
            {LINKS.map((l) => (
              <li key={l.id}>
                <a className="nav-link" onClick={(e) => { e.preventDefault(); go(l.id); }}>
                  {l.label}
                </a>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </header>
  );
}