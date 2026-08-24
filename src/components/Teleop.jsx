import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import SectionHead from './SectionHead.jsx';
import Reveal from './Reveal.jsx';

const CHECKS = [
  '6DoF 空间位姿实时解析与映射',
  'C++ 高频链路 + Zero-Copy 零拷贝传输',
  '主从位姿偏差与碰撞预测保护',
  '网络自适应降级与断线重连',
];

export default function Teleop() {
  const [angle, setAngle] = useState(90);

  useEffect(() => {
    let raf = 0;
    let t = 0;
    const loop = () => {
      t += 0.018;
      setAngle(90 + Math.sin(t * 1.6) * 45);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <section className="section section-alt" id="teleop">
      <div className="container">
        <div className="split">
          <div className="split-text">
            <SectionHead
              noMargin
              tag="TELEOPERATION"
              title="千里之外，操控如手"
              desc="通过 VR 或任意设备捕捉操作者手部与空间位姿，经运动学模型映射到机械臂。高频数据链路保证每一次动作都顺滑、跟手、可复现。"
            />
            <motion.ul
              className="check-list"
              initial="hidden"
              whileInView="show"
              viewport={{ once: true, margin: '-60px' }}
              variants={{
                hidden: {},
                show: { transition: { staggerChildren: 0.1 } },
              }}
            >
              {CHECKS.map((c) => (
                <motion.li
                  key={c}
                  variants={{
                    hidden: { opacity: 0, x: -22 },
                    show: { opacity: 1, x: 0, transition: { duration: 0.5, ease: 'easeOut' } },
                  }}
                >
                  {c}
                </motion.li>
              ))}
            </motion.ul>
            <a href="#cta" className="btn btn-ghost">
              申请演示 <span className="btn-arrow">→</span>
            </a>
          </div>

          <div className="teleop-visual">
            <Reveal>
              <div className="teleop-frame">
                <div className="teleop-top">
                  <span className="teleop-dot" />
                  <span className="teleop-title">LIVE · 遥操作会话</span>
                  <span className="teleop-lat">6ms</span>
                </div>
                <div className="teleop-body">
                  <svg viewBox="0 0 260 220" className="arm-svg" aria-hidden="true">
                    <g className="arm-group">
                      <line className="arm-link l1" x1="60" y1="200" x2="150" y2="150" />
                      <line className="arm-link l2" x1="150" y1="150" x2="210" y2="80" />
                      <circle className="arm-joint" cx="60" cy="200" r="6" />
                      <circle className="arm-joint" cx="150" cy="150" r="6" />
                      <circle className="arm-joint" cx="210" cy="80" r="6" />
                      <circle className="arm-grip" cx="210" cy="80" r="12" />
                    </g>
                    <path className="arm-target" d="M232 52 a16 16 0 1 0 4 12" />
                  </svg>
                  <div className="teleop-overlay">
                    <span className="teleop-val">{angle.toFixed(2).padStart(6, '0')}°</span>
                    <span className="teleop-axis">X / Y / Z · 实时位姿</span>
                  </div>
                </div>
              </div>
            </Reveal>

            <Reveal delay={0.15}>
              <div className="demo-video">
                <div className="demo-video-top">
                  <span className="demo-video-label">▶ 遥操作演示视频</span>
                  <span className="demo-video-meta">teleop-demo.mp4</span>
                </div>
                <video controls preload="metadata" playsInline>
                  <source src="./videos/teleop-demo.mp4" type="video/mp4" />
                  您的浏览器不支持视频播放
                </video>
              </div>
            </Reveal>
          </div>
        </div>
      </div>
    </section>
  );
}