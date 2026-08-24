(() => {
  'use strict';

  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => Array.from(ctx.querySelectorAll(sel));
  const isFine = window.matchMedia('(pointer: fine)').matches;

  /* ================= 动态粒子背景 ================= */
  const canvas = $('#bg');
  const ctx = canvas.getContext('2d');
  let W = 0;
  let H = 0;
  let particles = [];
  const mouse = { x: -9999, y: -9999, active: false };
  const DPR = Math.min(window.devicePixelRatio || 1, 2);

  function resize() {
    W = canvas.width = innerWidth * DPR;
    H = canvas.height = innerHeight * DPR;
    canvas.style.width = innerWidth + 'px';
    canvas.style.height = innerHeight + 'px';
    const count = Math.min(120, Math.floor((innerWidth * innerHeight) / 16000));
    particles = Array.from({ length: count }, () => spawn(true));
  }

  function spawn(anywhere) {
    const edge = Math.random() > 0.5;
    return {
      x: anywhere ? Math.random() * W : edge ? (Math.random() > 0.5 ? 0 : W) : Math.random() * W,
      y: anywhere ? Math.random() * H : edge ? Math.random() * H : Math.random() * H,
      vx: (Math.random() - 0.5) * 0.32 * DPR,
      vy: (Math.random() - 0.5) * 0.32 * DPR,
      r: (Math.random() * 1.6 + 0.6) * DPR,
      c: `hsla(${210 + Math.random() * 40}, 85%, ${60 + Math.random() * 20}%, 1)`,
    };
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    const maxDist = 130 * DPR;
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

      if (isFine && mouse.active) {
        const dm = Math.hypot(p.x - mouse.x * DPR, p.y - mouse.y * DPR);
        if (dm < 180 * DPR) {
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(mouse.x * DPR, mouse.y * DPR);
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
    requestAnimationFrame(draw);
  }

  window.addEventListener('resize', resize);
  window.addEventListener('pointermove', (e) => {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    mouse.active = true;
  });
  window.addEventListener('pointerleave', () => {
    mouse.active = false;
  });
  resize();
  draw();

  /* ================= 鼠标光标 ================= */
  const dot = $('.cursor-dot');
  let dx = innerWidth / 2;
  let dy = innerHeight / 3;
  let px = dx;
  let py = dy;
  window.addEventListener('pointermove', (e) => {
    px = e.clientX;
    py = e.clientY;
  });
  (function moveDot() {
    dx += (px - dx) * 0.25;
    dy += (py - dy) * 0.25;
    dot.style.transform = `translate(${dx}px, ${dy}px) translate(-50%, -50%)`;
    requestAnimationFrame(moveDot);
  })();

  document.addEventListener('pointerover', (e) => {
    dot.classList.toggle(
      'hovering',
      !!e.target.closest('a, button, .feature-card, .api-stat, .showcase-card')
    );
  });

  /* ================= 卡片鼠标光斑 + 倾斜 ================= */
  $$('.feature-card').forEach((card) => {
    card.addEventListener('pointermove', (e) => {
      const r = card.getBoundingClientRect();
      card.style.setProperty('--mx', (e.clientX - r.left) + 'px');
      card.style.setProperty('--my', (e.clientY - r.top) + 'px');
      const rx = ((e.clientY - r.top) / r.height - 0.5) * -6;
      const ry = ((e.clientX - r.left) / r.width - 0.5) * 6;
      card.style.transform = `perspective(800px) rotateX(${rx}deg) rotateY(${ry}deg) translateY(-3px)`;
    });
    card.addEventListener('pointerleave', () => {
      card.style.transform = '';
    });
  });

  const cta = $('.cta-panel');
  if (cta) {
    cta.addEventListener('pointermove', (e) => {
      const r = cta.getBoundingClientRect();
      cta.style.setProperty('--mx', (e.clientX - r.left) + 'px');
      cta.style.setProperty('--my', (e.clientY - r.top) + 'px');
    });
  }

  /* ================= 顶部导航滚动状态 ================= */
  const header = $('#siteHeader');
  window.addEventListener('scroll', () => {
    header.classList.toggle('scrolled', window.scrollY > 24);
  });

  /* ================= 移动端菜单 ================= */
  const navToggle = $('#navToggle');
  const navLinks = $('#navLinks');
  navToggle.addEventListener('click', () => {
    const open = navLinks.classList.toggle('open');
    navToggle.classList.toggle('open', open);
    navToggle.setAttribute('aria-expanded', String(open));
  });
  $$('.nav-link').forEach((link) =>
    link.addEventListener('click', () => {
      navLinks.classList.remove('open');
      navToggle.classList.remove('open');
      navToggle.setAttribute('aria-expanded', 'false');
    })
  );

  /* ================= 滚动高亮导航 ================= */
  const sections = $$('main section[id]');
  const navMap = new Map(
    $$('.nav-link').map((a) => [a.getAttribute('href').slice(1), a])
  );
  const secObs = new IntersectionObserver(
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
  sections.forEach((s) => secObs.observe(s));

  /* ================= 滚动浮现 ================= */
  const revealObs = new IntersectionObserver(
    (entries, obs) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          obs.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.15 }
  );
  $$('.reveal').forEach((el) => revealObs.observe(el));

  /* ================= 数字计数器 ================= */
  const animateCount = (el) => {
    const target = parseInt(el.dataset.count || '0', 10);
    const dur = 1400;
    const start = performance.now();
    const tick = (now) => {
      const p = Math.min((now - start) / dur, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(target * eased);
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };
  const metObs = new IntersectionObserver(
    (entries, obs) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          $$('.metric-num', entry.target).forEach(animateCount);
          obs.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.4 }
  );
  const met = $('.hero-metrics');
  if (met) metObs.observe(met);

  /* ================= 打字机 ================= */
  const roles = [
    '实时遥操作 · 毫秒级低延迟',
    '机器人控制 API · REST + WebSocket',
    'VR 位姿映射 · 运动学解算',
    '一控多机 · 云端协同',
  ];
  const typed = $('#typed');
  let ri = 0;
  let ci = 0;
  let deleting = false;
  function typeLoop() {
    const word = roles[ri];
    typed.textContent = word.slice(0, ci);
    if (!deleting && ci < word.length) {
      ci += 1;
      setTimeout(typeLoop, 65);
    } else if (!deleting) {
      deleting = true;
      setTimeout(typeLoop, 1900);
    } else if (ci > 0) {
      ci -= 1;
      setTimeout(typeLoop, 30);
    } else {
      deleting = false;
      ri = (ri + 1) % roles.length;
      setTimeout(typeLoop, 400);
    }
  }
  typeLoop();

  /* ================= 遥操作动画 ================= */
  const valEl = $('#teleopVal');
  let armAngle = 0;
  if (valEl) {
    (function animateVal() {
      armAngle += 0.018;
      const v = 90 + Math.sin(armAngle * 1.6) * 45;
      valEl.textContent = v.toFixed(2).padStart(6, '0') + '°';
      requestAnimationFrame(animateVal);
    })();
  }
})();
