import { useMemo, useState } from 'react';
import {
  buildBitmaskExpression,
  checksumSum8,
  checksumXor,
  crc16CcittFalse,
  crc16Modbus,
  crc8Maxim,
  decodePayloadAt,
  formatHexByte,
  parseHexInput,
} from '../utils/roboticsMath.js';

const FRAME_PRESETS = [
  { id: 'modbus', label: 'Modbus RTU 读寄存器', hex: '01 03 00 00 00 0A' },
  { id: 'imu', label: 'IMU Float32 帧 (π≈3.14159)', hex: 'AA 55 01 04 D0 0F 49 40' },
  { id: 'can', label: 'CAN 伺服指令帧', hex: '01 64 00 00 80 3F 10 27' },
];

export default function ProtocolLab() {
  const [hexInput, setHexInput] = useState('AA 55 01 04 D0 0F 49 40');
  const [offset, setOffset] = useState(4);
  const [littleEndian, setLittleEndian] = useState(true);
  const [copiedKey, setCopiedKey] = useState('');

  // 32-bit Register inspector state (default STM32-style bit pattern)
  const [regVal, setRegVal] = useState(0x40020015 >>> 0);

  const parsed = useMemo(() => parseHexInput(hexInput), [hexInput]);
  const bytes = parsed.bytes;

  const checksums = useMemo(() => {
    if (bytes.length === 0) return null;
    const modbus = crc16Modbus(bytes);
    const ccitt = crc16CcittFalse(bytes);
    const crc8 = crc8Maxim(bytes);
    const xor = checksumXor(bytes);
    const sum8 = checksumSum8(bytes);

    const modbusLo = modbus & 0xff;
    const modbusHi = (modbus >>> 8) & 0xff;
    const ccittHi = (ccitt >>> 8) & 0xff;
    const ccittLo = ccitt & 0xff;

    return {
      modbusHex: `0x${modbus.toString(16).toUpperCase().padStart(4, '0')}`,
      modbusWireLE: `${formatHexByte(modbusLo)} ${formatHexByte(modbusHi)}`,
      ccittHex: `0x${ccitt.toString(16).toUpperCase().padStart(4, '0')}`,
      ccittWireBE: `${formatHexByte(ccittHi)} ${formatHexByte(ccittLo)}`,
      crc8Hex: `0x${formatHexByte(crc8)}`,
      xorHex: `0x${formatHexByte(xor)}`,
      sum8Hex: `0x${formatHexByte(sum8)}`,
      fullModbusFrame: [...bytes.map(formatHexByte), formatHexByte(modbusLo), formatHexByte(modbusHi)].join(' '),
      fullCcittFrame: [...bytes.map(formatHexByte), formatHexByte(ccittHi), formatHexByte(ccittLo)].join(' '),
    };
  }, [bytes]);

  const safeOffset = Math.min(Math.max(0, offset), Math.max(0, bytes.length - 1));
  const decoded = useMemo(
    () => decodePayloadAt(bytes, safeOffset, littleEndian),
    [bytes, safeOffset, littleEndian]
  );

  const copyText = async (key, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(''), 1500);
    } catch {
      setCopiedKey('');
    }
  };

  const toggleBit = (bit) => {
    setRegVal((prev) => ((prev ^ (1 << bit)) >>> 0));
  };

  const regHex = `0x${regVal.toString(16).toUpperCase().padStart(8, '0')}`;
  const regSigned = regVal | 0;
  const regBinGrouped = regVal
    .toString(2)
    .padStart(32, '0')
    .match(/.{4}/g)
    .join(' ');
  const regMaskExpr = buildBitmaskExpression(regVal);

  return (
    <div className="tool-grid">
      <div className="tool-viewport-card">
        <div className="card-bar">
          <span className="card-bar-title">
            <span className="status-led" />串口 / CAN / Modbus 协议帧 CRC 与字节序解析
          </span>
          <span className="mono-dim">{bytes.length} Bytes</span>
        </div>

        <div className="control-block">
          <div className="preset-row compact">
            {FRAME_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                className="preset-chip"
                onClick={() => {
                  setHexInput(p.hex);
                  setOffset(p.id === 'imu' ? 4 : 0);
                }}
              >
                {p.label}
              </button>
            ))}
          </div>

          <textarea
            className="hex-textarea"
            rows={3}
            value={hexInput}
            onChange={(e) => setHexInput(e.target.value)}
            placeholder="输入十六进制字节，例如: AA 55 01 04 D0 0F 49 40 或 0x01, 0x03..."
            aria-label="十六进制协议帧输入框"
          />

          {parsed.error && <div className="inline-alert warn">⚠ {parsed.error}</div>}

          {bytes.length > 0 && (
            <div className="byte-strip" aria-label="字节索引选择">
              {bytes.map((b, idx) => (
                <button
                  key={`${idx}-${b}`}
                  type="button"
                  className={`byte-pill${idx >= safeOffset && idx < safeOffset + 4 ? ' in-window' : ''}${idx === safeOffset ? ' active' : ''}`}
                  onClick={() => setOffset(idx)}
                  title={`点击从 Byte[${idx}] 开始解析`}
                >
                  <span className="byte-idx">[{idx}]</span>
                  <span>{formatHexByte(b)}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {checksums && (
          <div className="control-block">
            <div className="sub-label">
              <span>实时校验和 (CRC / Checksum)</span>
              <div className="inline-flex-gap">
                <button
                  type="button"
                  className={`mini-btn${copiedKey === 'modbus' ? ' active' : ''}`}
                  onClick={() => copyText('modbus', checksums.fullModbusFrame)}
                >
                  {copiedKey === 'modbus' ? '✓ 已复制' : '复制含 Modbus CRC 完整帧'}
                </button>
              </div>
            </div>

            <div className="crc-grid">
              <div className="crc-item">
                <span>CRC-16/MODBUS</span>
                <strong>{checksums.modbusHex}</strong>
                <em>线序 LE: {checksums.modbusWireLE}</em>
              </div>
              <div className="crc-item">
                <span>CRC-16/CCITT-FALSE</span>
                <strong>{checksums.ccittHex}</strong>
                <em>线序 BE: {checksums.ccittWireBE}</em>
              </div>
              <div className="crc-item">
                <span>CRC-8/MAXIM</span>
                <strong>{checksums.crc8Hex}</strong>
                <em>Poly 0x31</em>
              </div>
              <div className="crc-item">
                <span>XOR / SUM8</span>
                <strong>{checksums.xorHex} / {checksums.sum8Hex}</strong>
                <em>8-bit 异或与累加</em>
              </div>
            </div>
          </div>
        )}

        <div className="control-block">
          <div className="sub-label">
            <span>IEEE-754 & 整型解码（起始偏移 Byte[{safeOffset}]）</span>
            <div className="seg-switch" role="group" aria-label="字节序切换">
              <button type="button" className={littleEndian ? 'active' : ''} onClick={() => setLittleEndian(true)}>
                小端 (LE · ARM/x86)
              </button>
              <button type="button" className={!littleEndian ? 'active' : ''} onClick={() => setLittleEndian(false)}>
                大端 (BE · 网络序)
              </button>
            </div>
          </div>

          {decoded ? (
            <div className="decode-grid">
              <div className="decode-cell">
                <span>float32 (4B)</span>
                <strong>
                  {decoded.float32 !== null
                    ? Number.isFinite(decoded.float32)
                      ? decoded.float32.toPrecision(7)
                      : String(decoded.float32)
                    : '不足 4 字节'}
                </strong>
              </div>
              <div className="decode-cell">
                <span>int16 / uint16 (2B)</span>
                <strong>
                  {decoded.int16 !== null ? `${decoded.int16} / ${decoded.uint16}` : '不足 2 字节'}
                </strong>
              </div>
              <div className="decode-cell">
                <span>int32 (4B)</span>
                <strong>{decoded.int32 !== null ? decoded.int32 : '不足 4 字节'}</strong>
              </div>
              <div className="decode-cell">
                <span>uint32 (4B)</span>
                <strong>{decoded.uint32 !== null ? decoded.uint32 : '不足 4 字节'}</strong>
              </div>
            </div>
          ) : (
            <p className="mono-dim">输入有效十六进制字节即可解析。</p>
          )}
        </div>
      </div>

      <div className="tool-controls-card">
        <div className="card-bar">
          <span className="card-bar-title">32-bit MCU 寄存器位域编辑器</span>
          <div className="card-bar-actions">
            <button type="button" className="mini-btn" onClick={() => setRegVal((v) => ((v << 1) >>> 0))}>
              &lt;&lt; 1
            </button>
            <button type="button" className="mini-btn" onClick={() => setRegVal((v) => (v >>> 1))}>
              &gt;&gt; 1
            </button>
            <button type="button" className="mini-btn" onClick={() => setRegVal((v) => ((~v) >>> 0))}>
              ~取反
            </button>
            <button type="button" className="mini-btn" onClick={() => setRegVal(0)}>
              清零
            </button>
          </div>
        </div>

        <div className="control-block">
          <div className="reg-readout-row">
            <label className="reg-input-wrap">
              <span>HEX</span>
              <input
                type="text"
                value={regHex}
                onChange={(e) => {
                  const clean = e.target.value.trim().replace(/^0x/i, '');
                  if (clean === '') {
                    setRegVal(0);
                    return;
                  }
                  if (/^[0-9a-fA-F]{1,8}$/.test(clean)) {
                    setRegVal(Number.parseInt(clean, 16) >>> 0);
                  }
                }}
              />
            </label>
            <div className="reg-stat">
              <span>UINT32</span>
              <strong>{regVal}</strong>
            </div>
            <div className="reg-stat">
              <span>INT32</span>
              <strong>{regSigned}</strong>
            </div>
          </div>

          <div className="bit-grid-section">
            <div className="bit-row-label">Bits 31 — 16 (High Halfword)</div>
            <div className="bit-grid">
              {Array.from({ length: 16 }, (_, idx) => 31 - idx).map((bit) => {
                const on = Boolean((regVal >>> bit) & 1);
                return (
                  <button
                    key={bit}
                    type="button"
                    className={`bit-cell${on ? ' on' : ''}${bit % 4 === 0 && bit !== 16 ? ' nibble-gap' : ''}`}
                    onClick={() => toggleBit(bit)}
                    title={`Bit ${bit} (1U << ${bit})`}
                  >
                    <span className="bit-idx">{bit}</span>
                    <strong>{on ? '1' : '0'}</strong>
                  </button>
                );
              })}
            </div>

            <div className="bit-row-label">Bits 15 — 0 (Low Halfword)</div>
            <div className="bit-grid">
              {Array.from({ length: 16 }, (_, idx) => 15 - idx).map((bit) => {
                const on = Boolean((regVal >>> bit) & 1);
                return (
                  <button
                    key={bit}
                    type="button"
                    className={`bit-cell${on ? ' on' : ''}${bit % 4 === 0 && bit !== 0 ? ' nibble-gap' : ''}`}
                    onClick={() => toggleBit(bit)}
                    title={`Bit ${bit} (1U << ${bit})`}
                  >
                    <span className="bit-idx">{bit}</span>
                    <strong>{on ? '1' : '0'}</strong>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="control-block">
          <div className="sub-label">
            <span>C 位掩码表达式</span>
            <button
              type="button"
              className={`mini-btn${copiedKey === 'bitmask' ? ' active' : ''}`}
              onClick={() => copyText('bitmask', regMaskExpr)}
            >
              {copiedKey === 'bitmask' ? '✓ 已复制' : '复制宏表达式'}
            </button>
          </div>
          <pre className="code-preview">
{`uint32_t reg = ${regMaskExpr};
// BIN: ${regBinGrouped}`}
          </pre>
        </div>
      </div>
    </div>
  );
}
