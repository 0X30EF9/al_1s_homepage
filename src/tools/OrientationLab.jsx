import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEG2RAD,
  RAD2DEG,
  eulerToQuaternion,
  normalizeQuaternion,
  quaternionToAxisAngle,
  quaternionToEuler,
  quaternionToMatrix3,
  rotateVecByMat3,
} from '../utils/roboticsMath.js';

const PRESETS = [
  { id: 'identity', label: '归零 (Identity)', eulerDeg: [0, 0, 0] },
  { id: 'ros-front', label: 'Yaw +90°', eulerDeg: [0, 0, 90] },
  { id: 'tilt', label: '倾转 (25°, -35°, 40°)', eulerDeg: [25, -35, 40] },
  { id: 'gimbal', label: '万向锁临界 (Pitch 88°)', eulerDeg: [15, 88, 30] },
  { id: 'flip', label: '翻转 (180°, 0°, 0°)', eulerDeg: [180, 0, 0] },
];

function project3D(pt, camYaw, camPitch, cx, cy, scale) {
  // World coordinate: Z up, X forward-right, Y left-back (ROS REP-103 visual)
  const cyaw = Math.cos(camYaw);
  const syaw = Math.sin(camYaw);
  const cp = Math.cos(camPitch);
  const sp = Math.sin(camPitch);

  const x1 = pt[0] * cyaw - pt[1] * syaw;
  const y1 = pt[0] * syaw + pt[1] * cyaw;
  const z1 = pt[2];

  const y2 = y1 * cp - z1 * sp;
  const z2 = y1 * sp + z1 * cp;

  const dist = 5.4;
  const perspective = dist / Math.max(1.2, dist - y2);
  return {
    x: cx + x1 * scale * perspective,
    y: cy - z2 * scale * perspective,
    depth: y2,
  };
}

export default function OrientationLab() {
  const [unit, setUnit] = useState('deg');
  const [eulerRad, setEulerRad] = useState({ roll: 18 * DEG2RAD, pitch: -24 * DEG2RAD, yaw: 36 * DEG2RAD });
  const [rawQuatInput, setRawQuatInput] = useState(null);
  const [autoSpin, setAutoSpin] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  const canvasRef = useRef(null);
  const cameraRef = useRef({ yaw: -0.68, pitch: 0.44, dragging: false, lastX: 0, lastY: 0 });

  const quat = useMemo(
    () => (rawQuatInput ? normalizeQuaternion(rawQuatInput) : eulerToQuaternion(eulerRad.roll, eulerRad.pitch, eulerRad.yaw)),
    [eulerRad, rawQuatInput]
  );

  const rawNorm = rawQuatInput
    ? Math.hypot(rawQuatInput.w, rawQuatInput.x, rawQuatInput.y, rawQuatInput.z)
    : 1;

  const matrix = useMemo(() => quaternionToMatrix3(quat), [quat]);
  const axisAngle = useMemo(() => quaternionToAxisAngle(quat), [quat]);
  const gimbalWarning = Math.abs(eulerRad.pitch * RAD2DEG) >= 84;

  // Optional smooth demo oscillation
  useEffect(() => {
    if (!autoSpin) return undefined;
    let raf = 0;
    let t = 0;
    const step = () => {
      t += 0.016;
      const roll = Math.sin(t * 0.9) * 38 * DEG2RAD;
      const pitch = Math.sin(t * 0.65) * 32 * DEG2RAD;
      const yaw = ((t * 42) % 360 - 180) * DEG2RAD;
      setRawQuatInput(null);
      setEulerRad({ roll, pitch, yaw });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [autoSpin]);

  // 3D wireframe renderer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    let raf = 0;

    const render = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(280, Math.floor(rect.width * dpr));
      const h = Math.max(260, Math.floor(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      ctx.clearRect(0, 0, w, h);
      const cx = w * 0.5;
      const cy = h * 0.52;
      const scale = Math.min(w, h) * 0.25;
      const { yaw: camYaw, pitch: camPitch } = cameraRef.current;

      const proj = (pt) => project3D(pt, camYaw, camPitch, cx, cy, scale);

      // Reference ground grid (z = -0.85)
      ctx.strokeStyle = 'rgba(148, 179, 224, 0.11)';
      ctx.lineWidth = 1 * dpr;
      for (let g = -1.6; g <= 1.61; g += 0.4) {
        const a = proj([g, -1.6, -0.85]);
        const b = proj([g, 1.6, -0.85]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();

        const c = proj([-1.6, g, -0.85]);
        const d = proj([1.6, g, -0.85]);
        ctx.beginPath();
        ctx.moveTo(c.x, c.y);
        ctx.lineTo(d.x, d.y);
        ctx.stroke();
      }

      // World axes (subtle dashed)
      const origin = proj([0, 0, 0]);
      const worldAxes = [
        { vec: [1.55, 0, 0], color: 'rgba(248, 113, 113, 0.36)', label: 'Xw' },
        { vec: [0, 1.55, 0], color: 'rgba(52, 211, 153, 0.36)', label: 'Yw' },
        { vec: [0, 0, 1.55], color: 'rgba(96, 165, 250, 0.36)', label: 'Zw' },
      ];
      ctx.save();
      ctx.setLineDash([4 * dpr, 4 * dpr]);
      ctx.lineWidth = 1.2 * dpr;
      ctx.font = `${10 * dpr}px "JetBrains Mono", monospace`;
      for (const ax of worldAxes) {
        const end = proj(ax.vec);
        ctx.strokeStyle = ax.color;
        ctx.beginPath();
        ctx.moveTo(origin.x, origin.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();
        ctx.fillStyle = ax.color;
        ctx.fillText(ax.label, end.x + 4 * dpr, end.y - 4 * dpr);
      }
      ctx.restore();

      // Rotated IMU sensor chassis (rectangular prism: X length, Y width, Z height)
      const hx = 0.78;
      const hy = 0.52;
      const hz = 0.16;
      const localVerts = [
        [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
        [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz],
      ];
      const worldVerts = localVerts.map((v) => rotateVecByMat3(matrix, v));
      const pVerts = worldVerts.map((v) => proj(v));

      const faces = [
        { idx: [0, 1, 2, 3], fill: 'rgba(30, 41, 59, 0.55)' },
        { idx: [4, 5, 6, 7], fill: 'rgba(34, 211, 238, 0.18)' }, // Top face
        { idx: [1, 2, 6, 5], fill: 'rgba(248, 113, 113, 0.25)' }, // Front (+X) face
        { idx: [0, 3, 7, 4], fill: 'rgba(15, 23, 42, 0.5)' },
        { idx: [0, 1, 5, 4], fill: 'rgba(52, 211, 153, 0.12)' },
        { idx: [2, 3, 7, 6], fill: 'rgba(96, 165, 250, 0.12)' },
      ];

      // Painter's algorithm sort by average depth
      faces
        .map((face) => ({
          ...face,
          avgDepth: face.idx.reduce((acc, idx) => acc + pVerts[idx].depth, 0) / face.idx.length,
        }))
        .sort((a, b) => a.avgDepth - b.avgDepth)
        .forEach((face) => {
          ctx.beginPath();
          face.idx.forEach((vIdx, idx) => {
            const p = pVerts[vIdx];
            if (idx === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
          });
          ctx.closePath();
          ctx.fillStyle = face.fill;
          ctx.fill();
          ctx.strokeStyle = 'rgba(125, 211, 252, 0.55)';
          ctx.lineWidth = 1.25 * dpr;
          ctx.stroke();
        });

      // Forward nose indicator on top face
      const noseBase = proj(rotateVecByMat3(matrix, [0.15, 0, hz + 0.01]));
      const noseTip = proj(rotateVecByMat3(matrix, [0.68, 0, hz + 0.01]));
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2.4 * dpr;
      ctx.beginPath();
      ctx.moveTo(noseBase.x, noseBase.y);
      ctx.lineTo(noseTip.x, noseTip.y);
      ctx.stroke();

      // Rotated Body Frame RGB Axes
      const bodyAxes = [
        { vec: [1.3, 0, 0], color: '#f87171', label: 'X (Roll)' },
        { vec: [0, 1.3, 0], color: '#34d399', label: 'Y (Pitch)' },
        { vec: [0, 0, 1.3], color: '#60a5fa', label: 'Z (Yaw)' },
      ];
      ctx.font = `600 ${11 * dpr}px "JetBrains Mono", monospace`;
      for (const ax of bodyAxes) {
        const end = proj(rotateVecByMat3(matrix, ax.vec));
        ctx.strokeStyle = ax.color;
        ctx.lineWidth = 2.4 * dpr;
        ctx.beginPath();
        ctx.moveTo(origin.x, origin.y);
        ctx.lineTo(end.x, end.y);
        ctx.stroke();

        ctx.fillStyle = ax.color;
        ctx.beginPath();
        ctx.arc(end.x, end.y, 3.2 * dpr, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillText(ax.label, end.x + 6 * dpr, end.y + 3 * dpr);
      }

      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [matrix]);

  const handlePointerDown = (e) => {
    cameraRef.current.dragging = true;
    cameraRef.current.lastX = e.clientX;
    cameraRef.current.lastY = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e) => {
    if (!cameraRef.current.dragging) return;
    const dx = e.clientX - cameraRef.current.lastX;
    const dy = e.clientY - cameraRef.current.lastY;
    cameraRef.current.lastX = e.clientX;
    cameraRef.current.lastY = e.clientY;
    cameraRef.current.yaw += dx * 0.008;
    cameraRef.current.pitch = Math.max(-1.2, Math.min(1.2, cameraRef.current.pitch + dy * 0.008));
  };

  const handlePointerUp = () => {
    cameraRef.current.dragging = false;
  };

  const updateEulerAxis = (axis, rawValue) => {
    const num = Number.parseFloat(rawValue);
    if (!Number.isFinite(num)) return;
    setAutoSpin(false);
    setRawQuatInput(null);
    const rad = unit === 'deg' ? num * DEG2RAD : num;
    setEulerRad((prev) => ({ ...prev, [axis]: rad }));
  };

  const updateQuatField = (field, rawValue) => {
    const num = Number.parseFloat(rawValue);
    if (!Number.isFinite(num)) return;
    setAutoSpin(false);
    const base = rawQuatInput || quat;
    const next = { ...base, [field]: num };
    setRawQuatInput(next);
    setEulerRad(quaternionToEuler(next));
  };

  const applyPreset = (degTuple) => {
    setAutoSpin(false);
    setRawQuatInput(null);
    setEulerRad({
      roll: degTuple[0] * DEG2RAD,
      pitch: degTuple[1] * DEG2RAD,
      yaw: degTuple[2] * DEG2RAD,
    });
  };

  const copySnippet = async (key, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(''), 1600);
    } catch {
      setCopiedKey('');
    }
  };

  const qDisplay = rawQuatInput || quat;
  const f = (n, d = 4) => (Object.is(n, -0) ? 0 : n).toFixed(d);

  const snippets = {
    ros2: `orientation:\n  x: ${f(quat.x, 6)}\n  y: ${f(quat.y, 6)}\n  z: ${f(quat.z, 6)}\n  w: ${f(quat.w, 6)}`,
    eigen: `Eigen::Quaterniond q(${f(quat.w, 6)}, ${f(quat.x, 6)}, ${f(quat.y, 6)}, ${f(quat.z, 6)}); // (w, x, y, z)`,
    scipy: `R.from_quat([${f(quat.x, 6)}, ${f(quat.y, 6)}, ${f(quat.z, 6)}, ${f(quat.w, 6)}])  # [x, y, z, w]`,
    cstruct: `const quat_t q = { .w = ${f(quat.w, 6)}f, .x = ${f(quat.x, 6)}f, .y = ${f(quat.y, 6)}f, .z = ${f(quat.z, 6)}f };`,
  };

  return (
    <div className="tool-grid">
      <div className="tool-viewport-card">
        <div className="card-bar">
          <span className="card-bar-title">
            <span className="status-led" />3D 姿态可视化 · ROS REP-103 (ZYX)
          </span>
          <div className="card-bar-actions">
            <button
              type="button"
              className={`mini-btn${autoSpin ? ' active' : ''}`}
              onClick={() => setAutoSpin((v) => !v)}
            >
              {autoSpin ? '暂停演示' : '演示旋转'}
            </button>
            <button
              type="button"
              className="mini-btn"
              onClick={() => {
                cameraRef.current.yaw = -0.68;
                cameraRef.current.pitch = 0.44;
              }}
            >
              重置视角
            </button>
          </div>
        </div>

        <div className="canvas-box">
          <canvas
            ref={canvasRef}
            className="interactive-canvas grab"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            aria-label="3D 姿态可视化画布，可拖拽旋转观察视角"
          />
          <span className="canvas-hint">拖拽画布自由旋转视角 · 黄色箭头为 +X 机头方向</span>
        </div>

        <div className="preset-row">
          {PRESETS.map((p) => (
            <button key={p.id} type="button" className="preset-chip" onClick={() => applyPreset(p.eulerDeg)}>
              {p.label}
            </button>
          ))}
        </div>

        <div className="matrix-panel">
          <div className="sub-label">
            <span>3×3 旋转矩阵 R (Body → World)</span>
            <span className="mono-dim">
              轴角: [{f(axisAngle.axis[0], 2)}, {f(axisAngle.axis[1], 2)}, {f(axisAngle.axis[2], 2)}] ·{' '}
              {(axisAngle.angle * RAD2DEG).toFixed(1)}°
            </span>
          </div>
          <div className="matrix-grid">
            {matrix.flat().map((val, idx) => (
              <span key={idx} className="matrix-cell">
                {f(val, 4)}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="tool-controls-card">
        <div className="card-bar">
          <span className="card-bar-title">欧拉角 / 四元数双向解算</span>
          <div className="seg-switch" role="group" aria-label="角度单位切换">
            <button type="button" className={unit === 'deg' ? 'active' : ''} onClick={() => setUnit('deg')}>
              DEG (°)
            </button>
            <button type="button" className={unit === 'rad' ? 'active' : ''} onClick={() => setUnit('rad')}>
              RAD
            </button>
          </div>
        </div>

        <div className="control-block">
          {[
            { key: 'roll', label: 'Roll (绕 X 轴)', minDeg: -180, maxDeg: 180, color: '#f87171' },
            { key: 'pitch', label: 'Pitch (绕 Y 轴)', minDeg: -89.9, maxDeg: 89.9, color: '#34d399' },
            { key: 'yaw', label: 'Yaw (绕 Z 轴)', minDeg: -180, maxDeg: 180, color: '#60a5fa' },
          ].map((axis) => {
            const val = unit === 'deg' ? eulerRad[axis.key] * RAD2DEG : eulerRad[axis.key];
            const min = unit === 'deg' ? axis.minDeg : axis.minDeg * DEG2RAD;
            const max = unit === 'deg' ? axis.maxDeg : axis.maxDeg * DEG2RAD;
            const step = unit === 'deg' ? 0.5 : 0.01;
            return (
              <div className="slider-row" key={axis.key}>
                <div className="slider-head">
                  <label htmlFor={`euler-${axis.key}`}>
                    <span className="axis-dot" style={{ background: axis.color }} />
                    {axis.label}
                  </label>
                  <input
                    id={`euler-${axis.key}`}
                    type="number"
                    step={step}
                    className="num-input"
                    value={Number(val.toFixed(unit === 'deg' ? 2 : 4))}
                    onChange={(e) => updateEulerAxis(axis.key, e.target.value)}
                  />
                </div>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={val}
                  onChange={(e) => updateEulerAxis(axis.key, e.target.value)}
                />
              </div>
            );
          })}
          {gimbalWarning && (
            <div className="inline-alert warn">
              ⚠ Pitch 接近 ±90°，欧拉角已进入万向锁 (Gimbal Lock) 奇异区，建议在底层控制中直接使用四元数。
            </div>
          )}
        </div>

        <div className="control-block">
          <div className="sub-label">
            <span>四元数 Quaternion (w, x, y, z)</span>
            <div className="inline-flex-gap">
              <span className="mono-dim">||q|| = {rawNorm.toFixed(4)}</span>
              <button
                type="button"
                className="mini-btn"
                onClick={() => setRawQuatInput(null)}
                title="归一化当前四元数"
              >
                归一化
              </button>
            </div>
          </div>
          <div className="quat-inputs">
            {['w', 'x', 'y', 'z'].map((field) => (
              <label key={field} className="quat-field">
                <span>{field}</span>
                <input
                  type="number"
                  step="0.01"
                  value={Number(qDisplay[field].toFixed(4))}
                  onChange={(e) => updateQuatField(field, e.target.value)}
                />
              </label>
            ))}
          </div>
        </div>

        <div className="control-block">
          <div className="sub-label">
            <span>一键复制工程代码</span>
            <span className="mono-dim">已自动归一化</span>
          </div>
          <div className="copy-grid">
            {[
              { key: 'ros2', label: 'ROS2 YAML' },
              { key: 'eigen', label: 'Eigen C++' },
              { key: 'scipy', label: 'Python SciPy' },
              { key: 'cstruct', label: 'C Struct' },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                className={`copy-btn${copiedKey === item.key ? ' copied' : ''}`}
                onClick={() => copySnippet(item.key, snippets[item.key])}
              >
                {copiedKey === item.key ? '✓ 已复制' : `复制 ${item.label}`}
              </button>
            ))}
          </div>
          <pre className="code-preview">{snippets.eigen}</pre>
        </div>
      </div>
    </div>
  );
}
