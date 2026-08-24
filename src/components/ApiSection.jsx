import { motion } from 'framer-motion';
import SectionHead from './SectionHead.jsx';
import Reveal from './Reveal.jsx';

const CODE_LINES = [
  { cls: 'tok-c', text: '# pip install linkbot' },
  { cls: '', text: '' },
  { cls: '', text: '' },
  { cls: 'tok-k', text: 'from' },
  { cls: '', text: ' linkbot ' },
  { cls: 'tok-k', text: 'import' },
  { cls: '', text: ' Robot' },
];

const STATS = [
  { num: 'REST + WS', label: '双协议接入' },
  { num: 'C++ / Python / TS', label: '多语言 SDK' },
  { num: '1 : N', label: '一控多机' },
];

const stagger = {
  hidden: {},
  show: { transition: { staggerChildren: 0.1 } },
};

const lineItem = {
  hidden: { opacity: 0, x: -16 },
  show: { opacity: 1, x: 0, transition: { duration: 0.45, ease: 'easeOut' } },
};

export default function ApiSection() {
  return (
    <section className="section" id="api">
      <div className="container">
        <SectionHead
          tag="DEVELOPER API"
          title="三行代码，接入机器人"
          desc="面向开发者的控制 API，文档完善、示例齐全，从原型到量产一路顺畅。"
        />
        <div className="api-wrap">
          <Reveal>
            <div className="terminal">
              <div className="terminal-head">
                <span className="terminal-dots"><i /><i /><i /></span>
                <span className="terminal-name">api.py</span>
              </div>
              <pre className="terminal-body">
                <motion.code
                  variants={stagger}
                  initial="hidden"
                  whileInView="show"
                  viewport={{ once: true, margin: '-60px' }}
                >
                  <motion.span variants={lineItem} className="tok-c"># pip install linkbot</motion.span>
                  {'\n'}
                  <motion.span variants={lineItem}><span className="tok-k">from</span> linkbot <span className="tok-k">import</span> Robot</motion.span>
                  {'\n\n'}
                  <motion.span variants={lineItem}>bot = Robot.connect(<span className="tok-s">"wss://api.linkbot.ai/v1/robot"</span>)</motion.span>
                  {'\n\n'}
                  <motion.span variants={lineItem}><span className="tok-c"># 机械臂移动到目标位姿 (毫秒级延迟)</span></motion.span>
                  {'\n'}
                  <motion.span variants={lineItem}>bot.arm.move_to(x=<span className="tok-n">0.42</span>, y=<span className="tok-n">0.18</span>, z=<span className="tok-n">0.75</span>,</motion.span>
                  {'\n'}
                  <motion.span variants={lineItem}>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;mode=<span className="tok-s">"teleop"</span>)</motion.span>
                  {'\n\n'}
                  <motion.span variants={lineItem}><span className="tok-c"># 订阅实时状态流</span></motion.span>
                  {'\n'}
                  <motion.span variants={lineItem}><span className="tok-k">for</span> state <span className="tok-k">in</span> bot.stream.pose():</motion.span>
                  {'\n'}
                  <motion.span variants={lineItem}>&nbsp;&nbsp;&nbsp;&nbsp;<span className="tok-b">print</span>(state.position, state.gripper)</motion.span>
                </motion.code>
              </pre>
            </div>
          </Reveal>

          <div className="api-side">
            {STATS.map((s, i) => (
              <Reveal key={s.label} delay={i * 0.1}>
                <div className="api-stat">
                  <span className="api-stat-num">{s.num}</span>
                  <span className="api-stat-label">{s.label}</span>
                </div>
              </Reveal>
            ))}
            <Reveal delay={0.3}>
              <a href="#cta" className="btn btn-primary btn-block">
                获取 API Key <span className="btn-arrow">→</span>
              </a>
            </Reveal>
          </div>
        </div>
      </div>
    </section>
  );
}