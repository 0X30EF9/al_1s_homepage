const QUICK_TOOLS = [
  { id: 'orientation', icon: '◈', title: '四元数 3D 姿态台', sub: 'Euler / Quat / R3×3' },
  { id: 'kinematics', icon: '◎', title: '机械臂 IK 沙盒', sub: '解析逆解 · 轨迹回放' },
  { id: 'pid', icon: '∿', title: 'PID 阶跃示波器', sub: 'RK4 仿真 · C++ 导出' },
  { id: 'protocol', icon: '⌗', title: '协议 CRC / 寄存器', sub: 'Modbus · IEEE-754 · 32b' },
];

const CORE_TAGS = ['C++17', 'ROS2 Humble', 'VR 6DoF 遥操作', 'Nav2 / MPPI', 'FAST-LIO2', 'Linux BSP', 'STM32 / FreeRTOS'];

export default function Hero({ activeTool, onSelectTool }) {
  return (
    <section className="hero" id="top">
      <div className="container hero-layout">
        <div className="hero-main">
          <p className="hero-eyebrow">
            <span className="status-led" />
            AL-1S.TOP · 具身智能与嵌入式在线实验台
          </p>
          <h1 className="hero-title">
            把调试台搬进浏览器
            <br />
            <span className="accent-text">零延迟</span> 机器人工程工具集
          </h1>
          <p className="hero-desc">
            告别空壳宣传页。这里是 <strong>AL-1S</strong> 的个人工程工作台——集成日常高频使用的
            <strong>四元数 3D 姿态解算</strong>、<strong>机械臂逆运动学仿真</strong>、
            <strong>PID 闭环调参</strong>与<strong>串口/CAN 协议 CRC 解码</strong>，全部本地实时计算，同时收录真实工程实录与服务器调试入口。
          </p>

          <div className="quick-launch-grid" role="list" aria-label="快捷启动实验台工具">
            {QUICK_TOOLS.map((tool) => (
              <button
                key={tool.id}
                type="button"
                className={`quick-launch-card${activeTool === tool.id ? ' active' : ''}`}
                onClick={() => onSelectTool(tool.id)}
              >
                <span className="ql-icon" aria-hidden="true">{tool.icon}</span>
                <span className="ql-text">
                  <strong>{tool.title}</strong>
                  <span>{tool.sub}</span>
                </span>
                <span className="ql-arrow" aria-hidden="true">→</span>
              </button>
            ))}
          </div>
        </div>

        <aside className="profile-card" aria-label="工程师信息卡">
          <div className="profile-head">
            <img src="./images/avatar.jpg" alt="AL-1S 头像" className="profile-avatar" />
            <div>
              <div className="profile-name">
                董正阳 <span className="mono-tag">AL-1S</span>
              </div>
              <p className="profile-role">机器人与嵌入式软件工程师</p>
              <p className="profile-org">具身智能 · 底层系统 / 遥操作 / ROS2</p>
            </div>
          </div>

          <div className="profile-tags">
            {CORE_TAGS.map((tag) => (
              <span key={tag} className="tech-pill">
                {tag}
              </span>
            ))}
          </div>

          <div className="profile-highlights">
            <div>
              <strong>VR 6DoF</strong>
              <span>机械臂实时遥操作落地</span>
            </div>
            <div>
              <strong>i.MX93 / Orin</strong>
              <span>多核 SoC 与边缘端部署</span>
            </div>
            <div>
              <strong>+35%</strong>
              <span>MPPI 窄道导航通过率</span>
            </div>
          </div>

          <div className="profile-links">
            <a className="btn btn-primary btn-sm" href="./documents/resume.pdf" target="_blank" rel="noopener noreferrer">
              查看完整简历 (PDF)
            </a>
            <a
              className="btn btn-ghost btn-sm"
              href="https://github.com/0X30EF9"
              target="_blank"
              rel="noopener noreferrer"
            >
              GitHub ↗
            </a>
          </div>
        </aside>
      </div>
    </section>
  );
}
