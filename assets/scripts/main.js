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
        // 逐个点亮: 每个点延迟 (i * 90ms), 只有前 levelCount 个会点亮
        const lit = i < levelCount;
        setTimeout(() => {
          dot.style.transition = `background 0.35s ease, box-shadow 0.35s ease`;
          if (lit) {
            dot.style.background = 'linear-gradient(135deg, var(--accent-dim), var(--accent))';
            dot.style.boxShadow = '0 0 6px rgba(56,242,200,0.4)';
          } else {
            dot.style.background = 'rgba(120,150,190,0.2)';
            dot.style.boxShadow = 'none';
          }
        }, i * 90 + Math.random() * 60);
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

  /* ---------- Robot cursor ---------- */
  const dot = document.createElement('div');
  dot.className = 'cursor-dot';
  document.body.appendChild(dot);

  const bot = document.createElement('div');
  bot.className = 'bot';
  bot.innerHTML = `
    <div class="bot-inner">
      <svg class="bot-svg" width="62" height="47" viewBox="0 0 96 72" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="botBody" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#2b426b"/>
            <stop offset="1" stop-color="#182338"/>
          </linearGradient>
        </defs>
        <g class="bot-legs-back">
          <rect class="bot-leg lb1" x="30" y="46" width="8" height="18" rx="4" fill="#121b2e"/>
          <rect class="bot-leg lb2" x="56" y="46" width="8" height="18" rx="4" fill="#121b2e"/>
        </g>
        <path class="bot-tail" d="M20 38 C6 38 4 22 13 16" stroke="#38f2c8" stroke-width="5" stroke-linecap="round" fill="none"/>
        <rect x="22" y="22" width="52" height="26" rx="13" fill="url(#botBody)" stroke="#31466e" stroke-width="1.5"/>
        <ellipse cx="48" cy="43" rx="17" ry="6" fill="#1d2b45"/>
        <path class="bot-ear bot-ear-far" d="M73 14 L77 2 L84 13 Z" fill="#182338"/>
        <rect x="58" y="15" width="30" height="23" rx="11" fill="url(#botBody)" stroke="#31466e" stroke-width="1.5"/>
        <path class="bot-ear" d="M61 16 L63 4 L71 14 Z" fill="url(#botBody)" stroke="#31466e" stroke-width="1.5" stroke-linejoin="round"/>
        <circle class="bot-eye" cx="77" cy="26" r="3.4" fill="#38f2c8"/>
        <circle cx="78.2" cy="24.6" r="1.1" fill="#0a0e17"/>
        <circle cx="84" cy="29" r="1.9" fill="#38f2c8"/>
        <g class="bot-whiskers" stroke="#38f2c8" stroke-width="1.2" stroke-linecap="round">
          <line x1="82" y1="28.5" x2="89" y2="27"/>
          <line x1="82" y1="30" x2="89" y2="31"/>
        </g>
        <g class="bot-legs-front">
          <rect class="bot-leg lf1" x="40" y="46" width="8" height="18" rx="4" fill="#243a61" stroke="#31466e" stroke-width="1"/>
          <rect class="bot-leg lf2" x="52" y="46" width="8" height="18" rx="4" fill="#243a61" stroke="#31466e" stroke-width="1"/>
        </g>
      </svg>
    </div>
    <span class="bot-shadow"></span>
  `;
  document.body.appendChild(bot);

  let px = innerWidth / 2;
  let py = innerHeight / 3;
  let bx = px;
  let by = py;
  let vx = 0;
  let vy = 0;
  let lastX = px;
  let lastY = py;
  let facing = 1;
  window.addEventListener(
    'pointermove',
    (e) => {
      px = e.clientX;
      py = e.clientY;
      dot.style.left = px + 'px';
      dot.style.top = py + 'px';
    },
    { passive: true }
  );
  document.addEventListener(
    'pointerover',
    (e) => {
      bot.classList.toggle(
        'excited',
        !!e.target.closest(
          'a, button, input, textarea, label, .chip, .skill-name'
        )
      );
    },
    { passive: true }
  );
  (function moveBot() {
    bx += (px - bx) * 0.12;
    by += (py - by) * 0.12;
    vx = px - lastX;
    vy = py - lastY;
    lastX = px;
    lastY = py;

    const speed = Math.hypot(vx, vy);
    bot.classList.toggle('walk', speed > 0.4);

    if (Math.abs(vx) > 0.15) facing = vx > 0 ? 1 : -1;
    const tilt = Math.max(-10, Math.min(10, vy * 1.6));
    const trail = speed > 0.4 ? speed * 0.6 : 0;
    const lean = Math.max(-16, Math.min(16, tilt + trail * facing));
    bot.style.transform =
      `translate(${bx}px, ${by}px) ` +
      `translate(-50%, -50%) ` +
      `rotate(${lean}deg) scaleX(${facing})`;
    requestAnimationFrame(moveBot);
  })();

  /* ---------- Cursor glow ---------- */
  const glow = document.createElement('div');
  glow.className = 'cursor-glow';
  document.body.appendChild(glow);
  let gx = cx;
  let gy = cy;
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
    }
  `;
  document.head.appendChild(glowStyle);
  (function moveGlow() {
    gx += (px - gx) * 0.06;
    gy += (py - gy) * 0.06;
    glow.style.transform = `translate(${gx}px, ${gy}px) translate(-50%, -50%)`;
    requestAnimationFrame(moveGlow);
  })();
})();
