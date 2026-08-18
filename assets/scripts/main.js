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
          entry.target.classList.add('visible');
          obs.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.12 }
  );
  revealEls.forEach((el) => revealObserver.observe(el));

  /* ---------- Skill bars ---------- */
  const skillGroups = $$('.skill-group');
  const fillSkillBars = (group) => {
    $$('.skill-bar', group).forEach((bar) => {
      if (bar.querySelector('.skill-fill')) return;
      const level = parseInt(bar.dataset.level || '0', 10);
      const fill = document.createElement('div');
      fill.className = 'skill-fill';
      bar.appendChild(fill);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          fill.style.width = level + '%';
        });
      });
    });
  };
  const skillObserver = new IntersectionObserver(
    (entries, obs) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          fillSkillBars(entry.target);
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

  /* ---------- Contact form ---------- */
  const form = $('#contactForm');
  const formStatus = $('#formStatus');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('#cName').value.trim();
    const email = $('#cEmail').value.trim();
    const message = $('#cMessage').value.trim();

    if (!name || !email || !message) {
      formStatus.textContent = '请完整填写表单字段。';
      formStatus.classList.add('error');
      return;
    }
    formStatus.classList.remove('error');
    formStatus.textContent = `已收到你的留言，${name}！(演示环境，未真正发送)`;
    form.reset();
    setTimeout(() => {
      formStatus.textContent = '';
    }, 5000);
  });

  /* ---------- Cursor glow ---------- */
  const glow = document.createElement('div');
  glow.className = 'cursor-glow';
  document.body.appendChild(glow);
  let gx = innerWidth / 2;
  let gy = innerHeight / 3;
  let tx = gx;
  let ty = gy;
  window.addEventListener(
    'pointermove',
    (e) => {
      tx = e.clientX;
      ty = e.clientY;
    },
    { passive: true }
  );
  const glowStyle = document.createElement('style');
  glowStyle.textContent = `
    .cursor-glow {
      position: fixed;
      width: 22rem;
      height: 22rem;
      left: 0;
      top: 0;
      border-radius: 50%;
      background: radial-gradient(circle, rgba(56, 242, 200, 0.07), transparent 60%);
      transform: translate(-50%, -50%);
      pointer-events: none;
      z-index: 0;
    }
  `;
  document.head.appendChild(glowStyle);
  (function moveGlow() {
    gx += (tx - gx) * 0.08;
    gy += (ty - gy) * 0.08;
    glow.style.transform = `translate(${gx}px, ${gy}px) translate(-50%, -50%)`;
    requestAnimationFrame(moveGlow);
  })();
})();
