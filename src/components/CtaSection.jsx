import { useRef } from 'react';
import { motion } from 'framer-motion';
import Reveal from './Reveal.jsx';

export default function CtaSection() {
  const ref = useRef(null);

  const onMove = (e) => {
    const r = ref.current.getBoundingClientRect();
    ref.current.style.setProperty('--mx', e.clientX - r.left + 'px');
    ref.current.style.setProperty('--my', e.clientY - r.top + 'px');
  };

  return (
    <section className="section" id="cta">
      <div className="container">
        <Reveal>
          <motion.div
            ref={ref}
            className="cta-panel"
            onMouseMove={onMove}
            whileHover={{ scale: 1.008 }}
            transition={{ duration: 0.3 }}
          >
            <h2 className="cta-title">准备好驱动机器人了吗？</h2>
            <p className="cta-desc">加入 LinkBot AI，获得免费开发者账号与 30 天遥操作试用。</p>
            <div className="cta-actions">
              <a href="mailto:hello@linkbot.ai" className="btn btn-primary">
                联系商务 <span className="btn-arrow">→</span>
              </a>
              <a href="#" className="btn btn-ghost">阅读文档</a>
            </div>
          </motion.div>
        </Reveal>
      </div>
    </section>
  );
}