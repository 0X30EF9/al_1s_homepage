// ============================================================
// AL-1S Robotics & Embedded Core Math & Protocol Utilities
// ============================================================

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// ------------------------------------------------------------
// 1. 3D Orientation: Quaternion <-> ZYX Euler (ROS REP-103) <-> Mat3
// ------------------------------------------------------------

export function normalizeQuaternion(q) {
  const norm = Math.hypot(q.w, q.x, q.y, q.z);
  if (norm < 1e-12) return { w: 1, x: 0, y: 0, z: 0 };
  const sign = q.w < 0 ? -1 : 1;
  return {
    w: (q.w / norm) * sign,
    x: (q.x / norm) * sign,
    y: (q.y / norm) * sign,
    z: (q.z / norm) * sign,
  };
}

// Intrinsic Z-Y-X (extrinsic X-Y-Z): roll around X, pitch around Y, yaw around Z (radians)
export function eulerToQuaternion(roll, pitch, yaw) {
  const cr = Math.cos(roll * 0.5);
  const sr = Math.sin(roll * 0.5);
  const cp = Math.cos(pitch * 0.5);
  const sp = Math.sin(pitch * 0.5);
  const cy = Math.cos(yaw * 0.5);
  const sy = Math.sin(yaw * 0.5);

  return normalizeQuaternion({
    w: cr * cp * cy + sr * sp * sy,
    x: sr * cp * cy - cr * sp * sy,
    y: cr * sp * cy + sr * cp * sy,
    z: cr * cp * sy - sr * sp * cy,
  });
}

export function quaternionToEuler(rawQ) {
  const { w, x, y, z } = normalizeQuaternion(rawQ);
  const sinrCosp = 2 * (w * x + y * z);
  const cosrCosp = 1 - 2 * (x * x + y * y);
  const roll = Math.atan2(sinrCosp, cosrCosp);

  const sinp = clamp(2 * (w * y - z * x), -1, 1);
  const pitch = Math.asin(sinp);

  const sinyCosp = 2 * (w * z + x * y);
  const cosyCosp = 1 - 2 * (y * y + z * z);
  const yaw = Math.atan2(sinyCosp, cosyCosp);

  return { roll, pitch, yaw };
}

export function quaternionToMatrix3(rawQ) {
  const { w, x, y, z } = normalizeQuaternion(rawQ);
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
    [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
    [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
  ];
}

export function quaternionToAxisAngle(rawQ) {
  const q = normalizeQuaternion(rawQ);
  const angle = 2 * Math.acos(clamp(q.w, -1, 1));
  const s = Math.sqrt(Math.max(0, 1 - q.w * q.w));
  if (s < 1e-6) {
    return { axis: [1, 0, 0], angle: 0 };
  }
  return {
    axis: [q.x / s, q.y / s, q.z / s],
    angle,
  };
}

export function rotateVecByMat3(m, v) {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

// ------------------------------------------------------------
// 2. 2-DoF Planar Manipulator Inverse & Forward Kinematics
// ------------------------------------------------------------

export function solvePlanarIK(targetX, targetY, L1, L2, elbowUp = true) {
  const distRaw = Math.hypot(targetX, targetY);
  const maxReach = L1 + L2;
  const minReach = Math.abs(L1 - L2);

  let clamped = false;
  let reachReason = 'ok';
  let x = targetX;
  let y = targetY;

  if (distRaw > maxReach - 1e-4) {
    clamped = true;
    reachReason = 'beyond-outer';
    const scale = (maxReach - 1e-3) / (distRaw || 1);
    x *= scale;
    y *= scale;
  } else if (distRaw < minReach + 1e-4) {
    clamped = true;
    reachReason = 'inside-inner';
    const angle = distRaw > 1e-6 ? Math.atan2(targetY, targetX) : 0;
    const r = minReach + 1e-3;
    x = Math.cos(angle) * r;
    y = Math.sin(angle) * r;
  }

  const r2 = x * x + y * y;
  const cosTheta2 = clamp((r2 - L1 * L1 - L2 * L2) / (2 * L1 * L2), -1, 1);
  const sinTheta2Abs = Math.sqrt(Math.max(0, 1 - cosTheta2 * cosTheta2));
  const theta2 = elbowUp ? -Math.atan2(sinTheta2Abs, cosTheta2) : Math.atan2(sinTheta2Abs, cosTheta2);

  const k1 = L1 + L2 * Math.cos(theta2);
  const k2 = L2 * Math.sin(theta2);
  const theta1 = Math.atan2(y, x) - Math.atan2(k2, k1);

  const elbowX = L1 * Math.cos(theta1);
  const elbowY = L1 * Math.sin(theta1);
  const eeX = elbowX + L2 * Math.cos(theta1 + theta2);
  const eeY = elbowY + L2 * Math.sin(theta1 + theta2);

  // Manipulability measure: |det(J)| = L1 * L2 * |sin(theta2)| normalized to [0, 1]
  const detJ = L1 * L2 * Math.sin(theta2);
  const manipulability = Math.abs(Math.sin(theta2));
  const nearSingularity = manipulability < 0.14;

  return {
    theta1,
    theta2,
    elbow: { x: elbowX, y: elbowY },
    endEffector: { x: eeX, y: eeY },
    clamped,
    reachReason,
    detJ,
    manipulability,
    nearSingularity,
    minReach,
    maxReach,
  };
}

// ------------------------------------------------------------
// 3. Discrete-Time RK4 2nd-Order Plant PID Step-Response Simulator
// Plant: J * y'' + b * y' + k_s * y = u - d(t)
// ------------------------------------------------------------

export function simulatePID({
  kp = 18,
  ki = 6,
  kd = 4.5,
  inertia = 1.0,
  damping = 0.8,
  setpoint = 1.0,
  disturbance = 0.0,
  disturbanceTime = 2.5,
  antiWindup = true,
  maxOutput = 40,
  dt = 0.01,
  duration = 5.0,
}) {
  const steps = Math.floor(duration / dt);
  const series = [];

  let y = 0;
  let v = 0;
  let integral = 0;
  let prevError = setpoint - y;
  let prevDerivative = 0;

  const J = Math.max(0.05, inertia);
  const b = Math.max(0.01, damping);
  const derivAlpha = 0.25; // mild derivative low-pass filter

  for (let i = 0; i <= steps; i += 1) {
    const t = i * dt;
    const error = setpoint - y;

    const rawDeriv = i === 0 ? 0 : (error - prevError) / dt;
    const deriv = prevDerivative + derivAlpha * (rawDeriv - prevDerivative);
    prevDerivative = deriv;
    prevError = error;

    const tentativeIntegral = integral + error * dt;
    const uRaw = kp * error + ki * tentativeIntegral + kd * deriv;
    const u = clamp(uRaw, -maxOutput, maxOutput);

    // Conditional integration anti-windup
    if (!antiWindup || (u === uRaw) || (u >= maxOutput && error < 0) || (u <= -maxOutput && error > 0)) {
      integral = clamp(tentativeIntegral, -200, 200);
    }

    series.push({ t, y, v, u, sp: setpoint });

    const distForce = t >= disturbanceTime ? disturbance : 0;

    // RK4 integration of J * v' + b * v = u - distForce
    const accel = (vel) => (u - distForce - b * vel) / J;
    const k1y = v;
    const k1v = accel(v);

    const k2y = v + 0.5 * dt * k1v;
    const k2v = accel(v + 0.5 * dt * k1v);

    const k3y = v + 0.5 * dt * k2v;
    const k3v = accel(v + 0.5 * dt * k2v);

    const k4y = v + dt * k3v;
    const k4v = accel(v + dt * k3v);

    y += (dt / 6) * (k1y + 2 * k2y + 2 * k3y + k4y);
    v += (dt / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);

    if (!Number.isFinite(y) || Math.abs(y) > 1e4) {
      y = clamp(Number.isFinite(y) ? y : 1e4, -1e4, 1e4);
      v = 0;
    }
  }

  // Compute classic step-response metrics before disturbance kicks in (or full window if disturbance === 0)
  const metricWindowEnd = disturbance !== 0 ? disturbanceTime : duration;
  const metricSamples = series.filter((pt) => pt.t <= metricWindowEnd);
  const absSp = Math.abs(setpoint) || 1;

  let t10 = null;
  let t90 = null;
  let maxVal = -Infinity;
  for (const pt of metricSamples) {
    if (pt.y > maxVal) maxVal = pt.y;
    if (t10 === null && pt.y >= 0.1 * setpoint) t10 = pt.t;
    if (t90 === null && pt.y >= 0.9 * setpoint) t90 = pt.t;
  }

  const riseTime = t10 !== null && t90 !== null && t90 >= t10 ? t90 - t10 : null;
  const overshootPct = setpoint > 0 ? Math.max(0, ((maxVal - setpoint) / absSp) * 100) : 0;

  let settlingTime = null;
  const band = 0.02 * absSp;
  for (let i = metricSamples.length - 1; i >= 0; i -= 1) {
    if (Math.abs(metricSamples[i].y - setpoint) > band) {
      if (i < metricSamples.length - 1) {
        settlingTime = metricSamples[i + 1].t;
      }
      break;
    }
    if (i === 0) settlingTime = 0;
  }

  const finalSample = series[series.length - 1];
  const steadyStateError = setpoint - finalSample.y;
  const unstable = Math.abs(finalSample.y) > absSp * 5;

  return {
    series,
    metrics: {
      riseTime,
      overshootPct,
      settlingTime,
      steadyStateError,
      peak: maxVal,
      unstable,
    },
  };
}

// ------------------------------------------------------------
// 4. Embedded Protocol Codec: Hex Parsing, CRCs & IEEE-754
// ------------------------------------------------------------

export function parseHexInput(rawText) {
  const cleaned = rawText
    .replace(/0x/gi, ' ')
    .replace(/[,;:\-\r\n\t]+/g, ' ')
    .trim();

  if (!cleaned) return { bytes: [], error: null };

  const tokens = cleaned.split(/\s+/);
  const bytes = [];

  for (const token of tokens) {
    if (!/^[0-9a-fA-F]+$/.test(token)) {
      return { bytes: [], error: `包含非法十六进制字符: "${token}"` };
    }
    if (token.length <= 2) {
      bytes.push(Number.parseInt(token, 16));
    } else if (token.length % 2 === 0) {
      for (let i = 0; i < token.length; i += 2) {
        bytes.push(Number.parseInt(token.slice(i, i + 2), 16));
      }
    } else {
      return { bytes: [], error: `连续十六进制段长度为奇数: "${token}"` };
    }
  }

  return { bytes, error: null };
}

export function formatHexByte(n) {
  return (n & 0xff).toString(16).toUpperCase().padStart(2, '0');
}

export function crc16Modbus(bytes) {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte & 0xff;
    for (let bit = 0; bit < 8; bit += 1) {
      if (crc & 0x0001) {
        crc = (crc >>> 1) ^ 0xa001;
      } else {
        crc >>>= 1;
      }
    }
  }
  return crc & 0xffff;
}

export function crc16CcittFalse(bytes) {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= (byte & 0xff) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if (crc & 0x8000) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc & 0xffff;
}

export function crc8Maxim(bytes) {
  let crc = 0x00;
  for (const byte of bytes) {
    let cur = byte & 0xff;
    for (let bit = 0; bit < 8; bit += 1) {
      const mix = (crc ^ cur) & 0x01;
      crc >>>= 1;
      if (mix) crc ^= 0x8c;
      cur >>>= 1;
    }
  }
  return crc & 0xff;
}

export function checksumXor(bytes) {
  return bytes.reduce((acc, b) => (acc ^ b) & 0xff, 0);
}

export function checksumSum8(bytes) {
  return bytes.reduce((acc, b) => (acc + b) & 0xff, 0);
}

export function decodePayloadAt(bytes, offset = 0, littleEndian = true) {
  const remaining = bytes.length - offset;
  if (remaining <= 0) return null;

  const buf = new ArrayBuffer(Math.max(4, remaining));
  const u8 = new Uint8Array(buf);
  for (let i = 0; i < remaining; i += 1) {
    u8[i] = bytes[offset + i];
  }
  const view = new DataView(buf);

  return {
    uint8: view.getUint8(0),
    int8: view.getInt8(0),
    uint16: remaining >= 2 ? view.getUint16(0, littleEndian) : null,
    int16: remaining >= 2 ? view.getInt16(0, littleEndian) : null,
    uint32: remaining >= 4 ? view.getUint32(0, littleEndian) : null,
    int32: remaining >= 4 ? view.getInt32(0, littleEndian) : null,
    float32: remaining >= 4 ? view.getFloat32(0, littleEndian) : null,
  };
}

export function buildBitmaskExpression(valueUint32) {
  const val = valueUint32 >>> 0;
  if (val === 0) return '0U';
  const terms = [];
  for (let bit = 31; bit >= 0; bit -= 1) {
    if ((val >>> bit) & 1) {
      terms.push(`(1U << ${bit})`);
    }
  }
  if (terms.length > 8) {
    return `0x${val.toString(16).toUpperCase().padStart(8, '0')}U  /* ${terms.length} bits set */`;
  }
  return terms.join(' | ');
}
