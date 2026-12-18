import { useEffect, useMemo, useRef, useState } from 'react';
import { simulatePID } from '../utils/roboticsMath.js';

const PID_PRESETS = [
  { id: 'critical', label: '临界阻尼 (推荐)', kp: 25, ki: 0, kd: 9.2, inertia: 1.0, damping: 0.8, disturbance: 0 },
  { id: 'under', label: '欠阻尼震荡', kp: 32, ki: 6, kd: 1.8, inertia: 1.0, damping: 0.4, disturbance: 0 },
  { id: 'p-only', label: '无积分项 (扰动静差)', kp: 16, ki: 0, kd: 4.5, inertia: 1.0, damping: 0.8, disturbance: 5 },
  { id: 'reject', label: 'PID 抗负载扰动', kp: 38, ki: 32, kd: 13.0, inertia: 1.0, damping: 0.8, disturbance: 6 },
];

export default function PidLab() {
  const [kp, setKp] = useState(25);
  const [ki, setKi] = useState(0);
  const [kd, setKd] = useState(9.2);
  const [inertia, setInertia] = useState(1.0);
  const [damping, setDamping] = useState(0.8);
  const [disturbance, setDisturbance] = useState(0);
  const [antiWindup, setAntiWindup] = useState(true);
  const [showControl, setShowControl] = useState(true);
  const [hoverIdx, setHoverIdx] = useState(null);
  const [copied, setCopied] = useState(false);

  const canvasRef = useRef(null);

  const result = useMemo(
    () =>
      simulatePID({
        kp,
        ki,
        kd,
        inertia,
        damping,
        setpoint: 1.0,
        disturbance,
        disturbanceTime: 2.5,
        antiWindup,
        maxOutput: 40,
        dt: 0.01,
        duration: 5.0,
      }),
    [kp, ki, kd, inertia, damping, disturbance, antiWindup]
  );

  // Oscilloscope canvas render
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(320, Math.floor(rect.width * dpr));
    const h = Math.max(260, Math.floor(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    ctx.clearRect(0, 0, w, h);

    const pad = { left: 46 * dpr, right: 18 * dpr, top: 20 * dpr, bottom: 32 * dpr };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;

    const { series } = result;
    const duration = series[series.length - 1]?.t || 5.0;

    let yMax = 1.6;
    let yMin = -0.25;
    for (const pt of series) {
      if (pt.y > yMax && pt.y < 6) yMax = pt.y * 1.12;
      if (pt.y < yMin && pt.y > -4) yMin = pt.y * 1.12;
    }

    const toX = (t) => pad.left + (t / duration) * plotW;
    const toY = (val) => pad.top + ((yMax - val) / (yMax - yMin)) * plotH;
    const toU = (u) => pad.top + ((40 - u) / 80) * plotH;

    // Grid lines
    ctx.strokeStyle = 'rgba(148, 179, 224, 0.1)';
    ctx.lineWidth = 1 * dpr;
    ctx.font = `${10 * dpr}px "JetBrains Mono", monospace`;
    ctx.fillStyle = '#7c8da8';

    for (let sec = 0; sec <= 5; sec += 0.5) {
      const x = toX(sec);
      ctx.beginPath();
      ctx.moveTo(x, pad.top);
      ctx.lineTo(x, pad.top + plotH);
      ctx.stroke();
      if (sec % 1 === 0) {
        ctx.fillText(`${sec}s`, x - 7 * dpr, pad.top + plotH + 18 * dpr);
      }
    }

    const yTicks = [0, 0.5, 1.0, 1.5];
    for (const tick of yTicks) {
      if (tick < yMin || tick > yMax) continue;
      const y = toY(tick);
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();
      ctx.fillText(tick.toFixed(1), 8 * dpr, y + 3.5 * dpr);
    }

    // ±2% settling band around setpoint = 1.0
    const bandTop = toY(1.02);
    const bandBot = toY(0.98);
    ctx.fillStyle = 'rgba(16, 185, 129, 0.09)';
    ctx.fillRect(pad.left, bandTop, plotW, bandBot - bandTop);

    // Disturbance marker line at t = 2.5s
    if (disturbance !== 0) {
      const dx = toX(2.5);
      ctx.save();
      ctx.setLineDash([4 * dpr, 4 * dpr]);
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
      ctx.lineWidth = 1.2 * dpr;
      ctx.beginPath();
      ctx.moveTo(dx, pad.top);
      ctx.lineTo(dx, pad.top + plotH);
      ctx.stroke();
      ctx.fillStyle = '#fbbf24';
      ctx.fillText(`扰动 d=${disturbance}`, dx + 5 * dpr, pad.top + 14 * dpr);
      ctx.restore();
    }

    // Setpoint dashed reference
    ctx.save();
    ctx.setLineDash([6 * dpr, 5 * dpr]);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.7)';
    ctx.lineWidth = 1.4 * dpr;
    ctx.beginPath();
    ctx.moveTo(pad.left, toY(1.0));
    ctx.lineTo(pad.left + plotW, toY(1.0));
    ctx.stroke();
    ctx.restore();

    // Control effort u(t) curve (subtle indigo)
    if (showControl) {
      ctx.strokeStyle = 'rgba(129, 140, 248, 0.5)';
      ctx.lineWidth = 1.5 * dpr;
      ctx.beginPath();
      series.forEach((pt, idx) => {
        const x = toX(pt.t);
        const y = toU(pt.u);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }

    // Plant output y(t) main curve
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = 2.4 * dpr;
    ctx.beginPath();
    series.forEach((pt, idx) => {
      const x = toX(pt.t);
      const y = toY(Math.max(yMin - 0.3, Math.min(yMax + 0.3, pt.y)));
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Hover crosshair
    if (hoverIdx !== null && series[hoverIdx]) {
      const pt = series[hoverIdx];
      const hx = toX(pt.t);
      const hy = toY(Math.max(yMin, Math.min(yMax, pt.y)));
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
      ctx.lineWidth = 1 * dpr;
      ctx.beginPath();
      ctx.moveTo(hx, pad.top);
      ctx.lineTo(hx, pad.top + plotH);
      ctx.stroke();

      ctx.fillStyle = '#22d3ee';
      ctx.beginPath();
      ctx.arc(hx, hy, 4.2 * dpr, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [result, disturbance, showControl, hoverIdx]);

  const handleCanvasMove = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const padLeft = 46;
    const padRight = 18;
    const ratio = (e.clientX - rect.left - padLeft) / (rect.width - padLeft - padRight);
    if (ratio < 0 || ratio > 1) {
      setHoverIdx(null);
      return;
    }
    const idx = Math.round(ratio * (result.series.length - 1));
    setHoverIdx(idx);
  };

  const applyPreset = (p) => {
    setKp(p.kp);
    setKi(p.ki);
    setKd(p.kd);
    setInertia(p.inertia);
    setDamping(p.damping);
    setDisturbance(p.disturbance);
  };

  const cppCode = `struct PIDController {
  float kp = ${kp.toFixed(2)}f, ki = ${ki.toFixed(2)}f, kd = ${kd.toFixed(2)}f;
  float max_out = 40.0f, integral = 0.0f, prev_err = 0.0f;

  float update(float setpoint, float measured, float dt) {
    float err = setpoint - measured;
    float deriv = (err - prev_err) / dt;
    prev_err = err;
    float next_i = integral + err * dt;
    float u = kp * err + ki * next_i + kd * deriv;
    float clamped = std::clamp(u, -max_out, max_out);
    if (clamped == u || (clamped >= max_out && err < 0) || (clamped <= -max_out && err > 0))
      integral = next_i; // Anti-windup
    return clamped;
  }
};`;

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(cppCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  const { metrics } = result;
  const hoverPt = hoverIdx !== null ? result.series[hoverIdx] : null;

  return (
    <div className="tool-grid">
      <div className="tool-viewport-card">
        <div className="card-bar">
          <span className="card-bar-title">
            <span className="status-led" />二阶伺服系统 PID 阶跃响应示波器 (RK4 · 100Hz)
          </span>
          <div className="card-bar-actions">
            <button
              type="button"
              className={`mini-btn${showControl ? ' active' : ''}`}
              onClick={() => setShowControl((v) => !v)}
            >
              {showControl ? '隐藏控制量 u(t)' : '显示控制量 u(t)'}
            </button>
          </div>
        </div>

        <div className="canvas-box">
          <canvas
            ref={canvasRef}
            className="interactive-canvas crosshair"
            onPointerMove={handleCanvasMove}
            onPointerLeave={() => setHoverIdx(null)}
            aria-label="PID 闭环阶跃响应示波器曲线"
          />
          <span className="canvas-hint">
            {hoverPt
              ? `t = ${hoverPt.t.toFixed(2)}s · y(t) = ${hoverPt.y.toFixed(3)} · u(t) = ${hoverPt.u.toFixed(2)}`
              : '青线: 系统输出 y(t) · 紫线: 控制量 u(t) · 绿带: ±2% 稳态误差带 · 悬停查看采样点'}
          </span>
        </div>

        <div className="preset-row">
          {PID_PRESETS.map((p) => (
            <button key={p.id} type="button" className="preset-chip" onClick={() => applyPreset(p)}>
              {p.label}
            </button>
          ))}
        </div>

        <div className="telemetry-grid four-col">
          <div className="telemetry-card">
            <span className="telemetry-label">上升时间 Tr</span>
            <strong className="telemetry-val">
              {metrics.riseTime !== null ? `${(metrics.riseTime * 1000).toFixed(0)} ms` : '—'}
            </strong>
            <span className="telemetry-sub">10% → 90%</span>
          </div>
          <div className="telemetry-card">
            <span className="telemetry-label">超调量 Mp</span>
            <strong className={`telemetry-val${metrics.overshootPct > 20 ? ' text-warn' : ' text-ok'}`}>
              {metrics.overshootPct.toFixed(1)}%
            </strong>
            <span className="telemetry-sub">峰值 {metrics.peak.toFixed(3)}</span>
          </div>
          <div className="telemetry-card">
            <span className="telemetry-label">调节时间 Ts</span>
            <strong className="telemetry-val">
              {metrics.settlingTime !== null ? `${metrics.settlingTime.toFixed(2)} s` : '未收敛'}
            </strong>
            <span className="telemetry-sub">±2% 误差带</span>
          </div>
          <div className="telemetry-card">
            <span className="telemetry-label">稳态误差 ess</span>
            <strong className={`telemetry-val${Math.abs(metrics.steadyStateError) > 0.03 ? ' text-warn' : ''}`}>
              {metrics.steadyStateError.toFixed(4)}
            </strong>
            <span className="telemetry-sub">t = 5.0 s</span>
          </div>
        </div>
      </div>

      <div className="tool-controls-card">
        <div className="card-bar">
          <span className="card-bar-title">PID 参数与被控对象建模</span>
          <label className="toggle-pill">
            <input type="checkbox" checked={antiWindup} onChange={(e) => setAntiWindup(e.target.checked)} />
            <span>抗积分饱和</span>
          </label>
        </div>

        <div className="control-block">
          {[
            { id: 'kp', label: '比例增益 Kp', val: kp, set: setKp, min: 0, max: 60, step: 0.5 },
            { id: 'ki', label: '积分增益 Ki', val: ki, set: setKi, min: 0, max: 40, step: 0.5 },
            { id: 'kd', label: '微分增益 Kd', val: kd, set: setKd, min: 0, max: 20, step: 0.2 },
          ].map((g) => (
            <div className="slider-row" key={g.id}>
              <div className="slider-head">
                <label htmlFor={`pid-${g.id}`}>{g.label}</label>
                <span className="mono-val">{g.val.toFixed(1)}</span>
              </div>
              <input
                id={`pid-${g.id}`}
                type="range"
                min={g.min}
                max={g.max}
                step={g.step}
                value={g.val}
                onChange={(e) => g.set(Number(e.target.value))}
              />
            </div>
          ))}
        </div>

        <div className="control-block">
          <div className="sub-label">
            <span>被控对象动力学：J·y'' + b·y' = u - d(t)</span>
          </div>
          <div className="slider-row">
            <div className="slider-head">
              <label htmlFor="pid-j">转动惯量 J</label>
              <span className="mono-val">{inertia.toFixed(2)}</span>
            </div>
            <input
              id="pid-j"
              type="range"
              min="0.2"
              max="3.0"
              step="0.05"
              value={inertia}
              onChange={(e) => setInertia(Number(e.target.value))}
            />
          </div>
          <div className="slider-row">
            <div className="slider-head">
              <label htmlFor="pid-b">阻尼系数 b</label>
              <span className="mono-val">{damping.toFixed(2)}</span>
            </div>
            <input
              id="pid-b"
              type="range"
              min="0.1"
              max="3.0"
              step="0.05"
              value={damping}
              onChange={(e) => setDamping(Number(e.target.value))}
            />
          </div>
          <div className="slider-row">
            <div className="slider-head">
              <label htmlFor="pid-d">外部阶跃扰动 d (t=2.5s)</label>
              <span className="mono-val">{disturbance.toFixed(1)}</span>
            </div>
            <input
              id="pid-d"
              type="range"
              min="-10"
              max="10"
              step="0.5"
              value={disturbance}
              onChange={(e) => setDisturbance(Number(e.target.value))}
            />
          </div>
        </div>

        <div className="control-block">
          <div className="sub-label">
            <span>嵌入式 C++ 离散 PID 代码</span>
            <button type="button" className={`mini-btn${copied ? ' active' : ''}`} onClick={copyCode}>
              {copied ? '✓ 已复制' : '复制代码'}
            </button>
          </div>
          <pre className="code-preview">{cppCode}</pre>
        </div>
      </div>
    </div>
  );
}
