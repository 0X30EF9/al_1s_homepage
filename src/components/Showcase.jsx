const TELEOP_NOTES = [
  'VR 设备 6DoF 空间位姿实时解析与坐标系标定映射',
  'C++ SDK 高频数据链路直连机械臂，低延迟主从同步',
  '多线程并发冲突与通信异常链路级重构排障',
  '面向具身智能真实场景的稳定交付与现场调试规范',
];

const PROJECTS = [
  {
    period: '2026.05 — 至今',
    org: '具识智能（上海）',
    role: '机器人软件工程师',
    title: '具身智能底层系统与 VR 6DoF 机械臂遥操作',
    summary:
      '独立负责基于 VR 设备的机械臂遥操作方案落地：提取 6DoF 位姿并结合运动学模型经 C++ SDK 驱动机械臂；同时承担跨模块底层多线程与通信链路攻坚排障。',
    tags: ['C++17', 'VR 6DoF', '运动学映射', '高频链路', '系统排障'],
  },
  {
    period: '2026.03 — 2026.05',
    org: '原极科技（上海）',
    role: '嵌入式软件工程师',
    title: '千万级量产动捕服 NXP i.MX93 SoC 基建与 3D 姿态上位机',
    summary:
      '接管 i.MX93 多核 SoC L1–L4 系统服务拓扑，采用 systemd 路由兜底与 SO_BINDTODEVICE 解决双网卡高频动捕断流；自研 Python/PyQt IMU 四元数实时 3D 可视化工具与产测脚本。',
    tags: ['NXP i.MX93', 'Linux 网络栈', 'SO_BINDTODEVICE', 'PyQt 3D', '自动化产测'],
  },
  {
    period: '2025.12 — 2026.03',
    org: '上海龙起未来人工智能',
    role: '机器人软件工程师',
    title: '边缘端 ROS2 Nav2 (MPPI) 导航重构与竞赛官方平台交付',
    summary:
      '将 ROS2 SLAM & Nav2 完整移植至 Jetson Orin Nano / 树莓派边缘平台；以 MPPI 替换默认 DWB 并精细调优，消除终点蠕动，狭窄通道通过率提升约 35%。',
    tags: ['ROS2 Humble', 'Nav2 / MPPI', 'Cartographer', 'Jetson Orin Nano'],
  },
  {
    period: '2024.10 — 2025.11',
    org: '光交澳科技 & 个人开源',
    role: '算法集成 & 独立开发者',
    title: '弱特征工业环境 FAST-LIO + PGO 与 ZYF143 ROS2 Lifecycle IMU 驱动',
    summary:
      '在金属管道密集、无 RTK 的水厂环境落地 FAST-LIO + PGO 建图避障；基于 ROS2 Lifecycle 与 Zero-Copy 重构 ZYF143 串口 IMU 驱动（环形缓冲区 + CRC），200Hz+ 压测零丢包。',
    tags: ['FAST-LIO2', 'ROS2 Lifecycle', 'Zero-Copy', '环形缓冲区', 'CRC 校验'],
  },
];

export default function Showcase() {
  return (
    <>
      <section className="section section-alt" id="teleop-demo">
        <div className="container">
          <div className="teleop-split">
            <div>
              <p className="section-tag">FIELD DEMO · REAL HARDWARE</p>
              <h2 className="section-title">VR 机械臂遥操作实录</h2>
              <p className="section-desc">
                左侧并非虚构宣传，而是真实工程落地的 VR 6DoF 机械臂主从遥操作实拍演示。上方的「机械臂 IK 沙盒」与「四元数 3D 姿态台」正是从这类底层调试场景抽象出来的日常在线工具。
              </p>
              <ul className="engineering-list">
                {TELEOP_NOTES.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
              <div className="inline-flex-gap">
                <a href="#workbench" className="btn btn-primary btn-sm">
                  去沙盒体验逆运动学 ↑
                </a>
                <a href="#projects" className="btn btn-ghost btn-sm">
                  查看全部工程履历 ↓
                </a>
              </div>
            </div>

            <div className="video-card">
              <div className="card-bar">
                <span className="card-bar-title">
                  <span className="status-led" />实机演示 · VR 6DoF Teleoperation
                </span>
                <span className="mono-dim">teleop-demo.mp4</span>
              </div>
              <video controls preload="metadata" playsInline className="demo-video-el">
                <source src="./videos/teleop-demo.mp4" type="video/mp4" />
                当前浏览器不支持 HTML5 视频播放。
              </video>
            </div>
          </div>
        </div>
      </section>

      <section className="section" id="projects">
        <div className="container">
          <div className="section-head-row">
            <div>
              <p className="section-tag">ENGINEERING ARCHIVE</p>
              <h2 className="section-title">真实工程履历</h2>
              <p className="section-desc">
                从多核嵌入式 SoC、Linux 网络栈与实时串口驱动，到 ROS2 导航规划与具身智能 VR 遥操作的全栈实践。
              </p>
            </div>
          </div>

          <div className="project-grid">
            {PROJECTS.map((proj) => (
              <article key={proj.title} className="project-card">
                <div className="project-meta-row">
                  <span className="project-period">{proj.period}</span>
                  <span className="project-org">
                    {proj.org} · {proj.role}
                  </span>
                </div>
                <h3 className="project-title">{proj.title}</h3>
                <p className="project-summary">{proj.summary}</p>
                <div className="project-tags">
                  {proj.tags.map((tag) => (
                    <span key={tag} className="tech-pill">
                      {tag}
                    </span>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
