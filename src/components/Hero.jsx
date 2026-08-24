import { motion } from 'framer-motion';
import useTyping from '../hooks/useTyping.js';
import Counter from './Counter.jsx';

const ROLES = [
  '实时遥操作 · 毫秒级低延迟',
  '机器人控制 API · REST + WebSocket',
  'VR 位姿映射 · 运动学解算',
  '一控多机 · 云端协同',
];

const METRICS = [
  { to: 6, label: 'ms 端到端延迟' },
  { to: 99, label: '.9% 可用性' },
  { to: 3, label: '+ 倍调试效率' },
];

const container = {
  hidden: {},
  show: { transition: { staggerChildren: 0.12, delayChildren: 0.1 } },
};

const item = {
  hidden: { opacity: 0, y: 34 },
  show: { opacity: 1, y: 0, transition: { duration: 0.8, ease: [0.2, 0.7, 0.2, 1] } },
};

export default function Hero() {
  const typed = useTyping(ROLES);

  return (
    <section className="hero" id="home">
      <div className="container hero-inner">
        <motion.div variants={container} initial="hidden" animate="show">
          <motion.p variants={item} className="hero-eyebrow">
            <span className="dot" />正在构建 · 具身智能基础设施
          </motion.p>

          <motion.h1 variants={item} className="hero-title">
            让机器人
            <br />
            像你的<span className="gradient-text">手</span>一样听话
          </motion.h1>

          <motion.div variants={item} className="hero-sub">
            <span className="mono">&gt;</span>
            <span>{typed}</span>
            <span className="caret" />
          </motion.div>

          <motion.p variants={item} className="hero-desc">
            LinkBot AI 是一套面向具身智能的遥操作与机器人控制云平台：
            毫秒级低延迟位姿映射、跨端实时操控、开箱即用的控制 API，
            让任何人在任何地方都能驱动机器人。
          </motion.p>

          <motion.div variants={item} className="hero-actions">
            <a href="#cta" className="btn btn-primary">
              免费开始 <span className="btn-arrow">→</span>
            </a>
            <a href="#api" className="btn btn-ghost">
              查看 API <span className="btn-arrow">→</span>
            </a>
          </motion.div>

          <motion.ul variants={item} className="hero-metrics">
            {METRICS.map((m) => (
              <li key={m.label}>
                <Counter to={m.to} />
                <span className="metric-label">{m.label}</span>
              </li>
            ))}
          </motion.ul>
        </motion.div>
      </div>
    </section>
  );
}