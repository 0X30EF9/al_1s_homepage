import { useEffect, useState } from 'react';

const NAV_ITEMS = [
  { id: 'workbench', label: '在线实验台' },
  { id: 'teleop-demo', label: '遥操作实录' },
  { id: 'projects', label: '工程履历' },
  { id: 'ops', label: '工作空间' },
];

export default function Navbar({ onOpenTool }) {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState('workbench');

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 18);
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
      { rootMargin: '-35% 0px -55% 0px' }
    );
    NAV_ITEMS.forEach((item) => {
      const el = document.getElementById(item.id);
      if (el) obs.observe(el);
    });
    return () => obs.disconnect();
  }, []);

  const jumpTo = (id) => {
    setOpen(false);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <header className={`site-header${scrolled ? ' scrolled' : ''}`}>
      <nav className="nav container" aria-label="主导航">
        <a
          className="brand"
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        >
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none">
              <path d="M5 18L12 5l7 13h-3.6L12 11.4 8.6 18H5z" fill="currentColor" />
              <circle cx="12" cy="17.5" r="2" fill="#10b981" />
            </svg>
          </span>
          <span className="brand-name">
            AL-1S<em>.LAB</em>
          </span>
        </a>

        <ul className="nav-links">
          {NAV_ITEMS.map((item) => (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                className={`nav-link${active === item.id ? ' active' : ''}`}
                onClick={(e) => {
                  e.preventDefault();
                  jumpTo(item.id);
                }}
              >
                {item.label}
              </a>
            </li>
          ))}
        </ul>

        <div className="nav-actions">
          <a className="btn btn-ghost btn-sm" href="./documents/resume.pdf" target="_blank" rel="noopener noreferrer">
            简历 PDF
          </a>
          <button type="button" className="btn btn-primary btn-sm" onClick={onOpenTool}>
            打开实验台
          </button>
          <button
            type="button"
            className={`nav-toggle${open ? ' open' : ''}`}
            onClick={() => setOpen((v) => !v)}
            aria-label="切换导航菜单"
            aria-expanded={open}
          >
            <span />
            <span />
            <span />
          </button>
        </div>
      </nav>

      {open && (
        <ul className="nav-links-mobile">
          {NAV_ITEMS.map((item) => (
            <li key={item.id}>
              <a
                href={`#${item.id}`}
                className="nav-link"
                onClick={(e) => {
                  e.preventDefault();
                  jumpTo(item.id);
                }}
              >
                {item.label}
              </a>
            </li>
          ))}
        </ul>
      )}
    </header>
  );
}
