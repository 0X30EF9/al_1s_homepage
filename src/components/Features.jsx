import { useRef } from 'react';
import { motion, useMotionValue, useSpring, useTransform } from 'framer-motion';
import SectionHead from './SectionHead.jsx';

const FEATURES = [
  {
    icon: '◉',
    title: '毫秒级遥操作',
    desc: '基于 6DoF 位姿映射与运动学解算的实时遥操作，低延迟、高精度，主从操控如臂使指。',
    points: ['端到端延迟 < 6ms', 'VR / 手柄 / 触控多端接入', '力反馈与安全限位'],
  },
  {
    icon: '◈',
    title: '机器人控制 API',
    desc: 'REST + WebSocket 双协议，秒级接入机械臂、移动底盘与无人机，一套代码控制所有机型。',
    points: ['统一动作原语', '多语言 SDK', '实时状态回传'],
  },
  {
    icon: '✦',
    title: '可视化与回放',
    desc: '遥操作全过程云端录制，3D 姿态回放、轨迹分析与一键复演，让调试从「猜」变成「看」。',
    points: ['3D 姿态实时可视化', '轨迹记录与回放', '多机协同视图'],
  },
];

function TiltCard({ children, ...props }) {
  const ref = useRef(null);
  const px = useMotionValue(0.5);
  const py = useMotionValue(0.5);
  const rx = useTransform(py, [0, 1], [6, -6]);
  const ry = useTransform(px, [0, 1], [-6, 6]);
  const srx = useSpring(rx, { stiffness: 250, damping: 20 });
  const sry = useSpring(ry, { stiffness: 250, damping: 20 });

  const onMove = (e) => {
    const r = ref.current.getBoundingClientRect();
    px.set((e.clientX - r.left) / r.width);
    py.set((e.clientY - r.top) / r.height);
    ref.current.style.setProperty('--mx', e.clientX - r.left + 'px');
    ref.current.style.setProperty('--my', e.clientY - r.top + 'px');
  };

  const onLeave = () => {
    px.set(0.5);
    py.set(0.5);
  };

  return (
    <motion.article
      ref={ref}
      className="feature-card"
      style={{ rotateX: srx, rotateY: sry, transformPerspective: 800 }}
      onMouseMove={onMove}
      onMouseLeave={onLeave}
      initial={{ opacity: 0, y: 40 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-60px' }}
      transition={{ duration: 0.7, ease: [0.2, 0.7, 0.2, 1] }}
      whileHover={{ y: -6 }}
      {...props}
    >
      {children}
    </motion.article>
  );
}

export default function Features() {
  return (
    <section className="section" id="product">
      <div className="container">
        <SectionHead
          tag="PRODUCT"
          title="一套平台，连接人与机器人"
          desc="从 VR 到触控屏，从云端到边缘，LinkBot AI 统一你的机器人接入方式。"
        />
        <div className="feature-grid">
          {FEATURES.map((f, i) => (
            <TiltCard key={f.title} transition={{ duration: 0.7, delay: i * 0.12, ease: [0.2, 0.7, 0.2, 1] }}>
              <div className="feature-icon">{f.icon}</div>
              <h3>{f.title}</h3>
              <p>{f.desc}</p>
              <ul className="feature-points">
                {f.points.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </TiltCard>
          ))}
        </div>
      </div>
    </section>
  );
}