import { useEffect, useMemo, useRef, useState } from 'react';
import { RAD2DEG, solvePlanarIK } from '../utils/roboticsMath.js';

export default function KinematicsLab() {
  const [L1, setL1] = useState(140);
  const [L2, setL2] = useState(110);
  const [elbowUp, setElbowUp] = useState(true);
  const [target, setTarget] = useState({ x: 155, y: 115 });
  const [recording, setRecording] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [trajectory, setTrajectory] = useState([]);

  const canvasRef = useRef(null);
  const draggingRef = useRef(false);
  const trailRef = useRef([]);

  const ik = useMemo(
    () => solvePlanarIK(target.x, target.y, L1, L2, elbowUp),
    [target.x, target.y, L1, L2, elbowUp]
  );

  // Playback loop for recorded teleop trajectory
  useEffect(() => {
    if (!playing || trajectory.length < 2) return undefined;
    let idx = 0;
    const timer = window.setInterval(() => {
      const pt = trajectory[idx];
      if (pt) setTarget(pt);
      idx = (idx + 1) % trajectory.length;
    }, 32);
    return () => window.clearInterval(timer);
  }, [playing, trajectory]);

  // Append live trail points
  useEffect(() => {
    trailRef.current.push({ x: ik.endEffector.x, y: ik.endEffector.y });
    if (trailRef.current.length > 70) {
      trailRef.current.shift();
    }
  }, [ik.endEffector.x, ik.endEffector.y]);

  // Draw 2D workspace & manipulator
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(300, Math.floor(rect.width * dpr));
    const h = Math.max(280, Math.floor(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    ctx.clearRect(0, 0, w, h);
    const maxScaleRadius = Math.max(L1 + L2 + 45, 280);
    const pxPerMm = (Math.min(w, h) * 0.44) / maxScaleRadius;
    const ox = w * 0.5;
    const oy = h * 0.54;

    const toScreen = (x, y) => ({ x: ox + x * pxPerMm, y: oy - y * pxPerMm });

    // Grid every 50mm
    ctx.strokeStyle = 'rgba(148, 179, 224, 0.08)';
    ctx.lineWidth = 1 * dpr;
    for (let mm = -300; mm <= 300; mm += 50) {
      const vA = toScreen(mm, -300);
      const vB = toScreen(mm, 300);
      ctx.beginPath();
      ctx.moveTo(vA.x, vA.y);
      ctx.lineTo(vB.x, vB.y);
      ctx.stroke();

      const hA = toScreen(-300, mm);
      const hB = toScreen(300, mm);
      ctx.beginPath();
      ctx.moveTo(hA.x, hA.y);
      ctx.lineTo(hB.x, hB.y);
      ctx.stroke();
    }

    // Main X/Y axes
    ctx.strokeStyle = 'rgba(148, 179, 224, 0.22)';
    ctx.lineWidth = 1.2 * dpr;
    ctx.beginPath();
    ctx.moveTo(0, oy);
    ctx.lineTo(w, oy);
    ctx.moveTo(ox, 0);
    ctx.lineTo(ox, h);
    ctx.stroke();

    // Outer reach circle (L1 + L2)
    ctx.save();
    ctx.setLineDash([5 * dpr, 5 * dpr]);
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.32)';
    ctx.lineWidth = 1.3 * dpr;
    ctx.beginPath();
    ctx.arc(ox, oy, ik.maxReach * pxPerMm, 0, Math.PI * 2);
    ctx.stroke();

    // Inner dead-zone circle (|L1 - L2|)
    if (ik.minReach > 2) {
      ctx.strokeStyle = 'rgba(248, 113, 113, 0.35)';
      ctx.fillStyle = 'rgba(248, 113, 113, 0.06)';
      ctx.beginPath();
      ctx.arc(ox, oy, ik.minReach * pxPerMm, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    // Recorded trajectory path
    if (trajectory.length > 1) {
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.55)';
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      trajectory.forEach((pt, idx) => {
        const s = toScreen(pt.x, pt.y);
        if (idx === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      ctx.stroke();
    }

    // Recent live trail
    const trail = trailRef.current;
    if (trail.length > 1) {
      for (let i = 1; i < trail.length; i += 1) {
        const p0 = toScreen(trail[i - 1].x, trail[i - 1].y);
        const p1 = toScreen(trail[i].x, trail[i].y);
        ctx.strokeStyle = `rgba(34, 211, 238, ${(i / trail.length) * 0.45})`;
        ctx.lineWidth = 2 * dpr;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
    }

    // Arm base, elbow, end-effector
    const baseS = toScreen(0, 0);
    const elbowS = toScreen(ik.elbow.x, ik.elbow.y);
    const eeS = toScreen(ik.endEffector.x, ik.endEffector.y);
    const tgtS = toScreen(target.x, target.y);

    // Link 1
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#60a5fa';
    ctx.lineWidth = 9 * dpr;
    ctx.beginPath();
    ctx.moveTo(baseS.x, baseS.y);
    ctx.lineTo(elbowS.x, elbowS.y);
    ctx.stroke();

    // Link 2
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = 7 * dpr;
    ctx.beginPath();
    ctx.moveTo(elbowS.x, elbowS.y);
    ctx.lineTo(eeS.x, eeS.y);
    ctx.stroke();

    // Joints
    const drawJoint = (pt, r, fill) => {
      ctx.fillStyle = '#0b1220';
      ctx.strokeStyle = fill;
      ctx.lineWidth = 2.6 * dpr;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, r * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    };
    drawJoint(baseS, 8, '#60a5fa');
    drawJoint(elbowS, 6.5, '#22d3ee');
    drawJoint(eeS, 5.5, '#10b981');

    // Target crosshair
    ctx.strokeStyle = ik.clamped ? '#f59e0b' : '#f43f5e';
    ctx.lineWidth = 1.6 * dpr;
    ctx.beginPath();
    ctx.arc(tgtS.x, tgtS.y, 11 * dpr, 0, Math.PI * 2);
    ctx.moveTo(tgtS.x - 16 * dpr, tgtS.y);
    ctx.lineTo(tgtS.x + 16 * dpr, tgtS.y);
    ctx.moveTo(tgtS.x, tgtS.y - 16 * dpr);
    ctx.lineTo(tgtS.x, tgtS.y + 16 * dpr);
    ctx.stroke();

    // Labels
    ctx.font = `${10.5 * dpr}px "JetBrains Mono", monospace`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`Base (0,0)`, baseS.x + 10 * dpr, baseS.y + 16 * dpr);
    ctx.fillStyle = '#22d3ee';
    ctx.fillText(`EE (${ik.endEffector.x.toFixed(0)}, ${ik.endEffector.y.toFixed(0)})`, eeS.x + 12 * dpr, eeS.y - 10 * dpr);
  }, [ik, L1, L2, target, trajectory]);

  const updateTargetFromEvent = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const maxScaleRadius = Math.max(L1 + L2 + 45, 280);
    const pxPerMm = (Math.min(rect.width, rect.height) * 0.44) / maxScaleRadius;
    const ox = rect.width * 0.5;
    const oy = rect.height * 0.54;

    const x = (e.clientX - rect.left - ox) / pxPerMm;
    const y = (oy - (e.clientY - rect.top)) / pxPerMm;
    const pt = { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
    setTarget(pt);

    if (recording) {
      setTrajectory((prev) => {
        const last = prev[prev.length - 1];
        if (last && Math.hypot(last.x - pt.x, last.y - pt.y) < 3) return prev;
        return [...prev.slice(-260), pt];
      });
    }
  };

  const handlePointerDown = (e) => {
    setPlaying(false);
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateTargetFromEvent(e);
  };

  const handlePointerMove = (e) => {
    if (!draggingRef.current) return;
    updateTargetFromEvent(e);
  };

  const handlePointerUp = () => {
    draggingRef.current = false;
  };

  const toggleRecording = () => {
    if (!recording) {
      setPlaying(false);
      setTrajectory([target]);
      setRecording(true);
    } else {
      setRecording(false);
    }
  };

  return (
    <div className="tool-grid">
      <div className="tool-viewport-card">
        <div className="card-bar">
          <span className="card-bar-title">
            <span className="status-led" />2-DoF 平面机械臂逆运动学实时沙盒
          </span>
          <div className="card-bar-actions">
            <button
              type="button"
              className={`mini-btn${recording ? ' danger-active' : ''}`}
              onClick={toggleRecording}
            >
              {recording ? `● 录制中 (${trajectory.length})` : '录制轨迹'}
            </button>
            <button
              type="button"
              className={`mini-btn${playing ? ' active' : ''}`}
              disabled={trajectory.length < 2}
              onClick={() => {
                setRecording(false);
                setPlaying((v) => !v);
              }}
            >
              {playing ? '停止回放' : '回放轨迹'}
            </button>
            <button
              type="button"
              className="mini-btn"
              onClick={() => {
                setPlaying(false);
                setRecording(false);
                setTrajectory([]);
                trailRef.current = [];
              }}
            >
              清空
            </button>
          </div>
        </div>

        <div className="canvas-box">
          <canvas
            ref={canvasRef}
            className="interactive-canvas crosshair"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            aria-label="机械臂逆运动学画布，拖拽目标点实时解算关节角"
          />
          <span className="canvas-hint">
            直接点击或拖拽画布控制末端目标点 · 虚线圆为工作空间边界 [{ik.minReach.toFixed(0)}, {ik.maxReach.toFixed(0)} mm]
          </span>
        </div>

        <div className="preset-row">
          <button type="button" className="preset-chip" onClick={() => setTarget({ x: 155, y: 115 })}>
            工作区中心
          </button>
          <button type="button" className="preset-chip" onClick={() => setTarget({ x: -120, y: 130 })}>
            左上方拾取点
          </button>
          <button type="button" className="preset-chip" onClick={() => setTarget({ x: L1 + L2 - 2, y: 0 })}>
            边界奇异点 (θ2≈0°)
          </button>
          <button type="button" className="preset-chip" onClick={() => setTarget({ x: 20, y: 10 })}>
            内死区测试
          </button>
        </div>
      </div>

      <div className="tool-controls-card">
        <div className="card-bar">
          <span className="card-bar-title">解析逆解与雅可比状态</span>
          <div className="seg-switch" role="group" aria-label="肘部构型切换">
            <button type="button" className={elbowUp ? 'active' : ''} onClick={() => setElbowUp(true)}>
              肘部向上
            </button>
            <button type="button" className={!elbowUp ? 'active' : ''} onClick={() => setElbowUp(false)}>
              肘部向下
            </button>
          </div>
        </div>

        <div className="telemetry-grid">
          <div className="telemetry-card">
            <span className="telemetry-label">关节 1 (θ1)</span>
            <strong className="telemetry-val">{(ik.theta1 * RAD2DEG).toFixed(2)}°</strong>
            <span className="telemetry-sub">{ik.theta1.toFixed(4)} rad</span>
          </div>
          <div className="telemetry-card">
            <span className="telemetry-label">关节 2 (θ2)</span>
            <strong className="telemetry-val">{(ik.theta2 * RAD2DEG).toFixed(2)}°</strong>
            <span className="telemetry-sub">{ik.theta2.toFixed(4)} rad</span>
          </div>
          <div className="telemetry-card">
            <span className="telemetry-label">可操作度 |sin θ2|</span>
            <strong className={`telemetry-val${ik.nearSingularity ? ' text-warn' : ''}`}>
              {(ik.manipulability * 100).toFixed(1)}%
            </strong>
            <span className="telemetry-sub">det(J) = {ik.detJ.toFixed(0)}</span>
          </div>
          <div className="telemetry-card">
            <span className="telemetry-label">末端可达状态</span>
            <strong className={`telemetry-val${ik.clamped ? ' text-warn' : ' text-ok'}`}>
              {ik.clamped ? '边界钳位' : '工作区内'}
            </strong>
            <span className="telemetry-sub">
              目标 ({target.x.toFixed(0)}, {target.y.toFixed(0)}) mm
            </span>
          </div>
        </div>

        {(ik.clamped || ik.nearSingularity) && (
          <div className="inline-alert warn">
            {ik.clamped
              ? `⚠ 目标超出有效半径 [${ik.minReach.toFixed(0)}, ${ik.maxReach.toFixed(0)} mm]，已自动投影至最近可达边界。`
              : '⚠ 当前姿态接近运动学奇异点 (sin θ2 → 0)，雅可比矩阵趋于病态，末端沿径向速度可控性下降。'}
          </div>
        )}

        <div className="control-block">
          <div className="slider-row">
            <div className="slider-head">
              <label htmlFor="link-l1">大臂长度 L1 (mm)</label>
              <span className="mono-val">{L1} mm</span>
            </div>
            <input
              id="link-l1"
              type="range"
              min="60"
              max="200"
              step="2"
              value={L1}
              onChange={(e) => setL1(Number(e.target.value))}
            />
          </div>

          <div className="slider-row">
            <div className="slider-head">
              <label htmlFor="link-l2">小臂长度 L2 (mm)</label>
              <span className="mono-val">{L2} mm</span>
            </div>
            <input
              id="link-l2"
              type="range"
              min="50"
              max="180"
              step="2"
              value={L2}
              onChange={(e) => setL2(Number(e.target.value))}
            />
          </div>

          <div className="slider-row">
            <div className="slider-head">
              <label>目标坐标微调 (mm)</label>
              <div className="inline-flex-gap">
                <input
                  type="number"
                  className="num-input"
                  value={target.x}
                  onChange={(e) => setTarget((p) => ({ ...p, x: Number(e.target.value) || 0 }))}
                  aria-label="目标 X 坐标"
                />
                <input
                  type="number"
                  className="num-input"
                  value={target.y}
                  onChange={(e) => setTarget((p) => ({ ...p, y: Number(e.target.value) || 0 }))}
                  aria-label="目标 Y 坐标"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="control-block">
          <div className="sub-label">
            <span>运动学闭式解公式</span>
            <span className="mono-dim">余弦定理解析解</span>
          </div>
          <pre className="code-preview">
{`cos(θ2) = (x² + y² - L1² - L2²) / (2·L1·L2)
θ1 = atan2(y, x) - atan2(L2·sin(θ2), L1 + L2·cos(θ2))
FK: x = ${ik.endEffector.x.toFixed(1)} mm, y = ${ik.endEffector.y.toFixed(1)} mm`}
          </pre>
        </div>
      </div>
    </div>
  );
}
