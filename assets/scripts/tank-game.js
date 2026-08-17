(() => {
  const root = document.querySelector('#tank-game');
  if (!root) return;

  const canvas = root.querySelector('.tank-game-canvas');
  const context = canvas?.getContext('2d');
  const backgroundImage = new Image();
  const backgroundOpacity = 0.34;
  const panel = root.querySelector('#tank-game-panel');
  const toggleButton = root.querySelector('.tank-game-toggle');
  const closeButton = root.querySelector('.tank-game-close');
  const startButton = root.querySelector('[data-game-start]');
  const resetButton = root.querySelector('[data-game-reset]');
  const scoreOutput = root.querySelector('[data-game-score]');
  const livesOutput = root.querySelector('[data-game-lives]');
  const waveOutput = root.querySelector('[data-game-wave]');
  const statusOutput = root.querySelector('[data-game-status]');
  const controlButtons = [...root.querySelectorAll('[data-control]')];

  if (!canvas || !context || !panel || !toggleButton || !closeButton || !startButton || !resetButton) {
    return;
  }

  backgroundImage.decoding = 'async';
  backgroundImage.addEventListener('load', () => draw());
  backgroundImage.src = canvas.dataset.background ?? '';

  const WIDTH = canvas.width;
  const HEIGHT = canvas.height;
  const TANK_SIZE = 22;
  const PLAYER_START = { x: WIDTH / 2, y: HEIGHT - 54 };
  const DIRECTIONS = {
    up: { x: 0, y: -1, angle: 0 },
    right: { x: 1, y: 0, angle: Math.PI / 2 },
    down: { x: 0, y: 1, angle: Math.PI },
    left: { x: -1, y: 0, angle: -Math.PI / 2 }
  };
  const KEY_BINDINGS = new Map([
    ['arrowup', 'up'], ['w', 'up'],
    ['arrowright', 'right'], ['d', 'right'],
    ['arrowdown', 'down'], ['s', 'down'],
    ['arrowleft', 'left'], ['a', 'left'],
    [' ', 'fire']
  ]);

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const randomItem = (items) => items[Math.floor(Math.random() * items.length)];
  const rectForTank = ({ x, y }) => ({
    x: x - TANK_SIZE / 2,
    y: y - TANK_SIZE / 2,
    width: TANK_SIZE,
    height: TANK_SIZE
  });
  const intersects = (a, b) => (
    a.x < b.x + b.width
    && a.x + a.width > b.x
    && a.y < b.y + b.height
    && a.y + a.height > b.y
  );
  const pointInRect = ({ x, y }, rect) => (
    x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height
  );

  const createWalls = () => [
    { x: 32, y: 82, width: 62, height: 14, hp: 3 },
    { x: 226, y: 82, width: 62, height: 14, hp: 3 },
    { x: 92, y: 142, width: 14, height: 70, hp: 3 },
    { x: 214, y: 142, width: 14, height: 70, hp: 3 },
    { x: 136, y: 172, width: 48, height: 14, hp: 3 },
    { x: 42, y: 252, width: 74, height: 14, hp: 3 },
    { x: 204, y: 252, width: 74, height: 14, hp: 3 },
    { x: 116, y: 314, width: 24, height: 14, hp: 3 },
    { x: 180, y: 314, width: 24, height: 14, hp: 3 },
    { x: 116, y: 328, width: 14, height: 38, hp: 3 },
    { x: 190, y: 328, width: 14, height: 38, hp: 3 }
  ];

  const createPlayer = () => ({
    ...PLAYER_START,
    direction: 'up',
    speed: 108,
    cooldown: 0,
    invulnerable: 0
  });

  const createInitialState = () => ({
    mode: 'ready',
    score: 0,
    lives: 3,
    wave: 1,
    player: createPlayer(),
    enemies: [],
    bullets: [],
    walls: createWalls(),
    base: { x: WIDTH / 2 - 14, y: HEIGHT - 31, width: 28, height: 25 },
    explosions: [],
    spawnRemaining: 5,
    spawnTimer: 0.35,
    message: '点击开始游戏，守住底部基地。'
  });

  let state = createInitialState();
  let panelOpen = false;
  let animationFrame = 0;
  let lastFrameTime = 0;
  const activeControls = new Set();

  const syncInterface = () => {
    scoreOutput.textContent = String(state.score).padStart(5, '0');
    livesOutput.textContent = String(state.lives).padStart(2, '0');
    waveOutput.textContent = String(state.wave).padStart(2, '0');
    statusOutput.textContent = state.message;
    startButton.textContent = state.mode === 'running'
      ? '暂停任务'
      : state.mode === 'paused'
        ? '继续任务'
        : state.mode === 'over'
          ? '再次出击'
          : '开始游戏';
  };

  const setPanelOpen = (open) => {
    panelOpen = open;
    root.classList.toggle('is-open', open);
    toggleButton.setAttribute('aria-expanded', String(open));
    panel.toggleAttribute('inert', !open);
    panel.setAttribute('aria-hidden', String(!open));

    if (!open && state.mode === 'running') {
      state.mode = 'paused';
      state.message = '任务已暂停。';
      activeControls.clear();
    }

    if (open) {
      window.setTimeout(() => {
        if (panelOpen) canvas.focus({ preventScroll: true });
      }, 460);
    }

    syncInterface();
    draw();
  };

  const tankHitsWorld = (tank) => {
    const bounds = rectForTank(tank);
    const outside = bounds.x < 3
      || bounds.y < 3
      || bounds.x + bounds.width > WIDTH - 3
      || bounds.y + bounds.height > HEIGHT - 3;
    const hitsWall = state.walls.some((wall) => wall.hp > 0 && intersects(bounds, wall));
    const hitsBase = intersects(bounds, state.base);
    return outside || hitsWall || hitsBase;
  };

  const moveTank = (tank, direction, distance) => {
    const vector = DIRECTIONS[direction];
    const candidate = {
      ...tank,
      x: tank.x + vector.x * distance,
      y: tank.y + vector.y * distance,
      direction
    };
    return tankHitsWorld(candidate) ? { ...tank, direction } : candidate;
  };

  const createBullet = (tank, owner) => {
    const vector = DIRECTIONS[tank.direction];
    return {
      x: tank.x + vector.x * 16,
      y: tank.y + vector.y * 16,
      direction: tank.direction,
      owner,
      speed: owner === 'player' ? 235 : 155
    };
  };

  const addExplosion = (x, y, color = '#ffb35c') => {
    state.explosions.push({ x, y, color, age: 0, duration: 0.36 });
  };

  const firePlayer = () => {
    if (state.player.cooldown > 0 || state.mode !== 'running') return;
    const playerBullets = state.bullets.filter((bullet) => bullet.owner === 'player').length;
    if (playerBullets >= 3) return;
    state.bullets.push(createBullet(state.player, 'player'));
    state.player.cooldown = 0.24;
  };

  const spawnEnemy = () => {
    const spawnPoints = [28, 82, 160, 238, 292];
    const available = spawnPoints.filter((x) => (
      !state.enemies.some((enemy) => Math.abs(enemy.x - x) < 34 && enemy.y < 60)
    ));
    if (!available.length) return false;

    state.enemies.push({
      x: randomItem(available),
      y: 28,
      direction: 'down',
      speed: Math.min(72, 42 + state.wave * 2),
      cooldown: 0.8 + Math.random() * 1.1,
      turnTimer: 0.5 + Math.random() * 1.4
    });
    addExplosion(state.enemies.at(-1).x, 28, '#ff665c');
    return true;
  };

  const updatePlayer = (delta) => {
    state.player.cooldown = Math.max(0, state.player.cooldown - delta);
    state.player.invulnerable = Math.max(0, state.player.invulnerable - delta);

    const direction = ['up', 'right', 'down', 'left'].find((item) => activeControls.has(item));
    if (direction) {
      state.player = moveTank(state.player, direction, state.player.speed * delta);
    }
    if (activeControls.has('fire')) firePlayer();
  };

  const updateEnemies = (delta) => {
    state.spawnTimer -= delta;
    if (state.spawnRemaining > 0 && state.enemies.length < 4 && state.spawnTimer <= 0) {
      if (spawnEnemy()) state.spawnRemaining -= 1;
      state.spawnTimer = Math.max(0.45, 1.05 - state.wave * 0.04);
    }

    state.enemies = state.enemies.map((enemy) => {
      let nextEnemy = {
        ...enemy,
        cooldown: enemy.cooldown - delta,
        turnTimer: enemy.turnTimer - delta
      };

      if (nextEnemy.turnTimer <= 0) {
        const preferred = Math.abs(state.player.x - enemy.x) > 48
          ? (state.player.x > enemy.x ? 'right' : 'left')
          : 'down';
        nextEnemy.direction = Math.random() < 0.62
          ? preferred
          : randomItem(['up', 'right', 'down', 'left']);
        nextEnemy.turnTimer = 0.55 + Math.random() * 1.35;
      }

      const movedEnemy = moveTank(nextEnemy, nextEnemy.direction, nextEnemy.speed * delta);
      if (movedEnemy.x === nextEnemy.x && movedEnemy.y === nextEnemy.y) {
        nextEnemy = {
          ...movedEnemy,
          direction: randomItem(['up', 'right', 'down', 'left']),
          turnTimer: 0.25
        };
      } else {
        nextEnemy = movedEnemy;
      }

      if (nextEnemy.cooldown <= 0 && state.bullets.filter((bullet) => bullet.owner === 'enemy').length < 8) {
        state.bullets.push(createBullet(nextEnemy, 'enemy'));
        nextEnemy.cooldown = Math.max(0.65, 1.55 - state.wave * 0.05) + Math.random() * 0.75;
      }

      return nextEnemy;
    });
  };

  const damagePlayer = () => {
    if (state.player.invulnerable > 0) return;
    state.lives -= 1;
    addExplosion(state.player.x, state.player.y, '#75ffe2');

    if (state.lives <= 0) {
      state.mode = 'over';
      state.message = `任务失败，最终得分 ${state.score}。`;
      return;
    }

    state.player = { ...createPlayer(), invulnerable: 1.8 };
    state.message = `装甲受损，剩余 ${state.lives} 条命。`;
  };

  const updateBullets = (delta) => {
    const survivors = [];

    state.bullets.forEach((bullet) => {
      const vector = DIRECTIONS[bullet.direction];
      const nextBullet = {
        ...bullet,
        x: bullet.x + vector.x * bullet.speed * delta,
        y: bullet.y + vector.y * bullet.speed * delta
      };

      if (nextBullet.x < 0 || nextBullet.x > WIDTH || nextBullet.y < 0 || nextBullet.y > HEIGHT) {
        return;
      }

      const wall = state.walls.find((item) => item.hp > 0 && pointInRect(nextBullet, item));
      if (wall) {
        wall.hp -= 1;
        addExplosion(nextBullet.x, nextBullet.y, '#d8a15d');
        return;
      }

      if (bullet.owner === 'player') {
        const enemyIndex = state.enemies.findIndex((enemy) => pointInRect(nextBullet, rectForTank(enemy)));
        if (enemyIndex >= 0) {
          const [destroyed] = state.enemies.splice(enemyIndex, 1);
          state.score += 100;
          state.message = '命中目标：+0100 PTS';
          addExplosion(destroyed.x, destroyed.y, '#ff665c');
          return;
        }
      } else {
        if (pointInRect(nextBullet, state.base)) {
          state.mode = 'over';
          state.message = `基地失守，最终得分 ${state.score}。`;
          addExplosion(state.base.x + state.base.width / 2, state.base.y + state.base.height / 2, '#ffd166');
          return;
        }

        if (pointInRect(nextBullet, rectForTank(state.player))) {
          damagePlayer();
          return;
        }
      }

      survivors.push(nextBullet);
    });

    state.bullets = survivors;
  };

  const updateExplosions = (delta) => {
    state.explosions = state.explosions
      .map((explosion) => ({ ...explosion, age: explosion.age + delta }))
      .filter((explosion) => explosion.age < explosion.duration);
  };

  const advanceWaveIfCleared = () => {
    if (state.spawnRemaining > 0 || state.enemies.length > 0 || state.mode !== 'running') return;
    state.wave += 1;
    state.spawnRemaining = 4 + state.wave;
    state.spawnTimer = 0.8;
    state.score += 500;
    state.message = `WAVE ${String(state.wave).padStart(2, '0')}：敌军增援抵达。`;
  };

  const update = (delta) => {
    updatePlayer(delta);
    updateEnemies(delta);
    updateBullets(delta);
    updateExplosions(delta);
    advanceWaveIfCleared();
    syncInterface();
  };

  const drawGrid = () => {
    context.fillStyle = '#05080d';
    context.fillRect(0, 0, WIDTH, HEIGHT);

    if (backgroundImage.complete && backgroundImage.naturalWidth > 0) {
      const scale = Math.max(WIDTH / backgroundImage.naturalWidth, HEIGHT / backgroundImage.naturalHeight);
      const imageWidth = backgroundImage.naturalWidth * scale;
      const imageHeight = backgroundImage.naturalHeight * scale;
      context.save();
      context.globalAlpha = backgroundOpacity;
      context.drawImage(
        backgroundImage,
        (WIDTH - imageWidth) / 2,
        (HEIGHT - imageHeight) / 2,
        imageWidth,
        imageHeight
      );
      context.restore();
      context.fillStyle = 'rgba(5, 8, 13, 0.5)';
      context.fillRect(0, 0, WIDTH, HEIGHT);
    }

    context.strokeStyle = 'rgba(0, 224, 178, 0.045)';
    context.lineWidth = 1;

    for (let x = 0; x <= WIDTH; x += 20) {
      context.beginPath();
      context.moveTo(x + 0.5, 0);
      context.lineTo(x + 0.5, HEIGHT);
      context.stroke();
    }
    for (let y = 0; y <= HEIGHT; y += 20) {
      context.beginPath();
      context.moveTo(0, y + 0.5);
      context.lineTo(WIDTH, y + 0.5);
      context.stroke();
    }
  };

  const drawTank = (tank, color, accentColor) => {
    if (tank.invulnerable > 0 && Math.floor(tank.invulnerable * 10) % 2 === 0) return;

    context.save();
    context.translate(Math.round(tank.x), Math.round(tank.y));
    context.rotate(DIRECTIONS[tank.direction].angle);
    context.fillStyle = '#1d2937';
    context.fillRect(-11, -10, 5, 20);
    context.fillRect(6, -10, 5, 20);
    context.fillStyle = color;
    context.fillRect(-7, -9, 14, 18);
    context.fillStyle = accentColor;
    context.fillRect(-4, -5, 8, 8);
    context.fillRect(-2, -16, 4, 13);
    context.fillStyle = 'rgba(255,255,255,0.65)';
    context.fillRect(-1, -14, 2, 3);
    context.restore();
  };

  const drawWalls = () => {
    state.walls.forEach((wall) => {
      if (wall.hp <= 0) return;
      const alpha = 0.38 + wall.hp * 0.18;
      context.fillStyle = `rgba(204, 139, 76, ${alpha})`;
      context.fillRect(wall.x, wall.y, wall.width, wall.height);
      context.strokeStyle = 'rgba(255, 194, 120, 0.45)';
      context.strokeRect(wall.x + 0.5, wall.y + 0.5, wall.width - 1, wall.height - 1);
    });
  };

  const drawBase = () => {
    const { x, y, width, height } = state.base;
    context.fillStyle = state.mode === 'over' ? '#6a3131' : '#cfae4c';
    context.fillRect(x, y + 7, width, height - 7);
    context.fillStyle = '#f6dd7c';
    context.beginPath();
    context.moveTo(x + width / 2, y);
    context.lineTo(x + width, y + 11);
    context.lineTo(x, y + 11);
    context.closePath();
    context.fill();
    context.fillStyle = '#101722';
    context.fillRect(x + 11, y + 13, 6, 12);
  };

  const drawBullets = () => {
    state.bullets.forEach((bullet) => {
      context.fillStyle = bullet.owner === 'player' ? '#75ffe2' : '#ff756c';
      context.shadowColor = context.fillStyle;
      context.shadowBlur = 7;
      context.fillRect(Math.round(bullet.x) - 2, Math.round(bullet.y) - 2, 4, 4);
      context.shadowBlur = 0;
    });
  };

  const drawExplosions = () => {
    state.explosions.forEach((explosion) => {
      const progress = explosion.age / explosion.duration;
      context.strokeStyle = explosion.color;
      context.globalAlpha = 1 - progress;
      context.lineWidth = 2;
      context.beginPath();
      context.arc(explosion.x, explosion.y, 3 + progress * 17, 0, Math.PI * 2);
      context.stroke();
      context.globalAlpha = 1;
    });
  };

  const drawOverlay = () => {
    if (state.mode === 'running') return;
    context.fillStyle = 'rgba(3, 6, 10, 0.64)';
    context.fillRect(0, 0, WIDTH, HEIGHT);
    context.textAlign = 'center';
    context.fillStyle = '#75ffe2';
    context.font = '600 16px "JetBrains Mono", monospace';
    const title = state.mode === 'paused'
      ? 'MISSION PAUSED'
      : state.mode === 'over'
        ? 'MISSION FAILED'
        : 'TANK BATTLE 8964';
    context.fillText(title, WIDTH / 2, HEIGHT / 2 - 6);
    context.fillStyle = '#91a3b7';
    context.font = '11px "JetBrains Mono", monospace';
    context.fillText(state.mode === 'over' ? 'PRESS START TO REDEPLOY' : 'PRESS START', WIDTH / 2, HEIGHT / 2 + 18);
  };

  function draw() {
    drawGrid();
    drawWalls();
    drawBase();
    state.enemies.forEach((enemy) => drawTank(enemy, '#b84d48', '#ff756c'));
    drawTank(state.player, '#008f76', '#75ffe2');
    drawBullets();
    drawExplosions();
    drawOverlay();
  }

  const runFrame = (time) => {
    animationFrame = 0;
    if (!panelOpen || state.mode !== 'running') {
      draw();
      return;
    }

    const delta = clamp((time - lastFrameTime) / 1000, 0, 0.034);
    lastFrameTime = time;
    update(delta);
    draw();

    if (state.mode === 'running') {
      animationFrame = requestAnimationFrame(runFrame);
    }
  };

  const startLoop = () => {
    if (animationFrame) return;
    lastFrameTime = performance.now();
    animationFrame = requestAnimationFrame(runFrame);
  };

  const toggleGame = () => {
    if (state.mode === 'running') {
      state.mode = 'paused';
      state.message = '任务已暂停。';
      activeControls.clear();
    } else {
      if (state.mode === 'ready' || state.mode === 'over') {
        state = createInitialState();
      }
      state.mode = 'running';
      state.message = '敌军来袭，守住基地。';
      startLoop();
    }
    syncInterface();
    draw();
  };

  const resetGame = () => {
    state = createInitialState();
    activeControls.clear();
    syncInterface();
    draw();
  };

  const setControl = (control, active) => {
    if (active) activeControls.add(control);
    else activeControls.delete(control);
  };

  toggleButton.addEventListener('click', () => setPanelOpen(!panelOpen));
  closeButton.addEventListener('click', () => setPanelOpen(false));
  startButton.addEventListener('click', () => {
    toggleGame();
    canvas.focus({ preventScroll: true });
  });
  resetButton.addEventListener('click', resetGame);

  window.addEventListener('keydown', (event) => {
    if (!panelOpen) return;
    const key = event.key.toLowerCase();

    if (key === 'escape') {
      event.preventDefault();
      setPanelOpen(false);
      toggleButton.focus();
      return;
    }

    if (event.target instanceof HTMLButtonElement) return;

    if (key === 'p') {
      event.preventDefault();
      if (!event.repeat && (state.mode === 'running' || state.mode === 'paused')) toggleGame();
      return;
    }

    const control = KEY_BINDINGS.get(key);
    if (!control) return;
    event.preventDefault();
    setControl(control, true);
  });

  window.addEventListener('keyup', (event) => {
    const control = KEY_BINDINGS.get(event.key.toLowerCase());
    if (control) setControl(control, false);
  });

  window.addEventListener('blur', () => {
    activeControls.clear();
    if (state.mode === 'running') {
      state.mode = 'paused';
      state.message = '窗口失焦，任务已自动暂停。';
      syncInterface();
      draw();
    }
  });

  controlButtons.forEach((button) => {
    const control = button.dataset.control;
    const release = () => setControl(control, false);

    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      button.setPointerCapture?.(event.pointerId);
      setControl(control, true);
      if (control === 'fire') firePlayer();
    });
    button.addEventListener('pointerup', release);
    button.addEventListener('pointercancel', release);
    button.addEventListener('lostpointercapture', release);
    button.addEventListener('click', (event) => {
      if (event.detail !== 0) return;
      if (control === 'fire') {
        firePlayer();
        return;
      }
      setControl(control, true);
      window.setTimeout(() => setControl(control, false), 120);
    });
  });

  panel.setAttribute('aria-hidden', 'true');
  syncInterface();
  draw();
})();