import { motion } from 'framer-motion';
import SectionHead from './SectionHead.jsx';

const CASES = [
  { title: '工业机械臂遥操作', desc: '面向窄空间装配场景，操作者佩戴 VR 完成精细装配，成功率较纯自动方案提升 35%。' },
  { title: '多机协同搬运', desc: '一台主机遥操作多台移动底盘协同搬运，统一位姿同步，现场部署零改造。' },
  { title: '远程巡检无人机', desc: '通过 Web 界面跨地域操控巡检无人机，地图标注与飞行参数实时回传。' },
  { title: '教育机器人平台', desc: '为高校实验室提供可视化遥操作与编程 API，已被多所院校采纳为教学平台。' },
];

export default function Showcase() {
  return (
    <section className="section section-alt" id="showcase">
      <div className="container">
        <SectionHead tag="SHOWCASE" title="真实场景，落地有数" />
        <div className="showcase-grid">
          {CASES.map((c, i) => (
            <motion.article
              key={c.title}
              className="showcase-card"
              initial={{ opacity: 0, y: 34 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-60px' }}
              transition={{ duration: 0.6, delay: i * 0.1, ease: [0.2, 0.7, 0.2, 1] }}
              whileHover={{ y: -5 }}
            >
              <h3>{c.title}</h3>
              <p>{c.desc}</p>
            </motion.article>
          ))}
        </div>
      </div>
    </section>
  );
}