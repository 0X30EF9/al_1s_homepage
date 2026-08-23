(() => {
  'use strict';

  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));

  /* ---------- Typing effect ---------- */
  const roles = [
    '机器人 / 嵌入式系统工程师',
    'ROS 2 · 运动控制 · 实时系统',
    'C/C++ · Python · Linux',
    '把想法变成会动的机器',
  ];
  const typedEl = $('#typed');
  let roleIndex = 0;
  let charIndex = 0;
  let deleting = false;

  function typeLoop() {
    const word = roles[roleIndex];
    typedEl.textContent = word.slice(0, charIndex);

    if (!deleting && charIndex < word.length) {
      charIndex += 1;
      setTimeout(typeLoop, 70);
    } else if (!deleting && charIndex === word.length) {
      deleting = true;
      setTimeout(typeLoop, 1800);
    } else if (deleting && charIndex > 0) {
      charIndex -= 1;
      setTimeout(typeLoop, 32);
    } else {
      deleting = false;
      roleIndex = (roleIndex + 1) % roles.length;
      setTimeout(typeLoop, 350);
    }
  }
  typeLoop();

  /* ---------- Header scroll state ---------- */
  const header = $('#siteHeader');
  function onScrollHeader() {
    header.classList.toggle('scrolled', window.scrollY > 24);
  }
  window.addEventListener('scroll', onScrollHeader, { passive: true });
  onScrollHeader();

  /* ---------- Mobile nav ---------- */
  const navToggle = $('#navToggle');
  const navLinks = $('#navLinks');
  navToggle.addEventListener('click', () => {
    const open = navLinks.classList.toggle('open');
    navToggle.classList.toggle('open', open);
    navToggle.setAttribute('aria-expanded', String(open));
  });
  $$('.nav-link').forEach((link) => {
    link.addEventListener('click', () => {
      navLinks.classList.remove('open');
      navToggle.classList.remove('open');
      navToggle.setAttribute('aria-expanded', 'false');
    });
  });

  /* ---------- Active nav on scroll ---------- */
  const sections = $$('main section[id]');
  const navMap = new Map(
    $$('.nav-link').map((a) => [a.getAttribute('href').slice(1), a])
  );
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          $$('.nav-link').forEach((a) => a.classList.remove('active'));
          navMap.get(entry.target.id)?.classList.add('active');
        }
      });
    },
    { rootMargin: '-40% 0px -55% 0px' }
  );
  sections.forEach((sec) => observer.observe(sec));

  /* ---------- Reveal on scroll ---------- */
  const revealEls = $$('.reveal');
  const revealObserver = new IntersectionObserver(
    (entries, obs) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          const group = entry.target.closest('.about-grid, .skill-cols, .project-grid, .stats') ||
                        entry.target.parentElement;
          const siblings = group ? Array.from(group.querySelectorAll(':scope > .reveal')) : [entry.target];
          const idx = siblings.indexOf(entry.target);
          entry.target.style.transitionDelay = Math.min(idx * 80, 400) + 'ms';
          entry.target.classList.add('visible');
          setTimeout(() => { entry.target.style.transitionDelay = ''; }, 900);
          obs.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.12 }
  );
  revealEls.forEach((el) => revealObserver.observe(el));

  /* ---------- Skill level dots ---------- */
  const skillGroups = $$('.skill-group');
  const lightLevels = (group) => {
    $$('.skill-level', group).forEach((level) => {
      const dots = $$('i', level);
      const levelCount = parseInt(level.dataset.level || '0', 10);
      dots.forEach((dot, i) => {
        // 初始全暗
        dot.style.transition = 'none';
        dot.style.background = 'rgba(120,150,190,0.2)';
        dot.style.boxShadow = 'none';
        // 逐个点亮: 每个点延迟 (i * 500ms), 只有前 levelCount 个会点亮
        const lit = i < levelCount;
        setTimeout(() => {
          dot.style.transition = `background 0.35s ease, box-shadow 0.35s ease`;
          if (lit) {
            dot.style.background = 'linear-gradient(135deg, var(--accent-dim), var(--accent))';
            dot.style.boxShadow = '0 0 6px rgba(255,255,255,0.25)';
          } else {
            dot.style.background = 'rgba(120,150,190,0.2)';
            dot.style.boxShadow = 'none';
          }
        }, i * 500);
      });
    });
  };
  const skillObserver = new IntersectionObserver(
    (entries, obs) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          lightLevels(entry.target);
          obs.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.2 }
  );
  skillGroups.forEach((g) => skillObserver.observe(g));

  /* ---------- Stats counter ---------- */
  const animateCount = (el) => {
    const target = parseInt(el.dataset.count || '0', 10);
    const duration = 1200;
    const start = performance.now();
    const tick = (now) => {
      const p = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(target * eased);
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  const statsObserver = new IntersectionObserver(
    (entries, obs) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          $$('.stat-num', entry.target).forEach(animateCount);
          obs.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.4 }
  );
  const statsEl = $('.stats');
  if (statsEl) statsObserver.observe(statsEl);

  /* ---------- Resume modal ---------- */
  const modal = $('#resumeModal');
  let resumeLoaded = false;
  const closeModal = () => {
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  };
  const openModal = () => {
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    if (!resumeLoaded) {
      resumeLoaded = true;
      window.ResumeRenderer.init($('#resumeContent'));
    }
  };
  $$('[data-open-resume]').forEach((el) =>
    el.addEventListener('click', (e) => {
      e.preventDefault();
      openModal();
    })
  );
  $$('[data-close]', modal).forEach((el) =>
    el.addEventListener('click', closeModal)
  );
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('open')) closeModal();
  });

  /* ---------- Cursor glow ---------- */
  const glow = document.createElement('div');
  glow.className = 'cursor-glow';
  document.body.appendChild(glow);
  let gx = innerWidth / 2;
  let gy = innerHeight / 3;
  const glowStyle = document.createElement('style');
  glowStyle.textContent = `
    .cursor-glow {
      position: fixed;
      width: 22rem;
      height: 22rem;
      left: 0;
      top: 0;
      border-radius: 50%;
      background: radial-gradient(circle, rgba(255, 255, 255, 0.04), transparent 60%);
      transform: translate(-50%, -50%);
      pointer-events: none;
      z-index: 0;
      will-change: transform;
    }
  `;
  document.head.appendChild(glowStyle);
  let mx = gx;
  let my = gy;
  window.addEventListener(
    'pointermove',
    (e) => {
      mx = e.clientX;
      my = e.clientY;
    },
    { passive: true }
  );
  (function moveGlow() {
    gx += (mx - gx) * 0.06;
    gy += (my - gy) * 0.06;
    glow.style.transform = `translate(${gx}px, ${gy}px) translate(-50%, -50%)`;
    requestAnimationFrame(moveGlow);
  })();

  /* ---------- Footer cat jelly ---------- */
  const cat = $('#footerCat');
  if (cat) {
    cat.addEventListener('click', () => {
      cat.classList.remove('jelly');
      void cat.offsetWidth; /* 强制重绘, 使动画可重复触发 */
      cat.classList.add('jelly');
      setTimeout(() => cat.classList.remove('jelly'), 650);
    });
  }
})();
