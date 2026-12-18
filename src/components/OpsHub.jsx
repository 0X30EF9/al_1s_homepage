import { useState } from 'react';

const EMAIL = 'dongzhengyang114@gmail.com';

const WORKSPACE_CARDS = [
  {
    code: 'MON',
    title: '开发板 / 节点监控',
    path: '/monitor/',
    href: '/monitor/',
    external: true,
    desc: '通过 frp 内网穿透接入的实时硬件监控面板，查看边缘计算节点与服务状态。',
    cta: '进入监控面板 ↗',
  },
  {
    code: 'TTY',
    title: '在线 Web Terminal',
    path: '/terminal',
    href: '/terminal',
    external: true,
    desc: '基于 ttyd 的 WebSocket 远程调试终端入口，随时随地安全接入主机环境。',
    cta: '打开 Web 终端 ↗',
  },
  {
    code: 'PDF',
    title: '完整工程简历',
    path: 'resume.pdf',
    href: './documents/resume.pdf',
    external: true,
    desc: '包含完整教育背景、竞赛奖项、实习与工作经历、技术栈及开源项目的正式版 PDF。',
    cta: '在线预览 / 下载 ↗',
  },
  {
    code: 'GIT',
    title: 'GitHub 开源仓库',
    path: 'github.com/0X30EF9',
    href: 'https://github.com/0X30EF9',
    external: true,
    desc: 'ROS2 Lifecycle IMU 驱动、主页源码与嵌入式工程工具链开源代码。',
    cta: '访问 GitHub ↗',
  },
];

export default function OpsHub() {
  const [copiedEmail, setCopiedEmail] = useState(false);

  const handleCopyEmail = async () => {
    try {
      await navigator.clipboard.writeText(EMAIL);
      setCopiedEmail(true);
      window.setTimeout(() => setCopiedEmail(false), 1800);
    } catch {
      setCopiedEmail(false);
    }
  };

  return (
    <section className="section section-alt" id="ops">
      <div className="container">
        <div className="section-head-row">
          <div>
            <p className="section-tag">LIVE WORKSPACE &amp; CONTACT</p>
            <h2 className="section-title">服务器工作空间与联系</h2>
            <p className="section-desc">
              聚合当前服务器实际运行的调试与监控入口，以及技术交流与合作联系方式。
            </p>
          </div>
          <div className="email-bar">
            <span className="mono-dim">{EMAIL}</span>
            <button
              type="button"
              className={`mini-btn${copiedEmail ? ' active' : ''}`}
              onClick={handleCopyEmail}
            >
              {copiedEmail ? '✓ 已复制邮箱' : '复制邮箱'}
            </button>
            <a className="btn btn-primary btn-sm" href={`mailto:${EMAIL}`}>
              发送邮件
            </a>
          </div>
        </div>

        <div className="ops-grid">
          {WORKSPACE_CARDS.map((card) => (
            <a
              key={card.code}
              className="ops-card"
              href={card.href}
              target={card.external ? '_blank' : undefined}
              rel={card.external ? 'noopener noreferrer' : undefined}
            >
              <div className="ops-card-top">
                <span className="ops-badge">{card.code}</span>
                <span className="ops-path">{card.path}</span>
              </div>
              <h3>{card.title}</h3>
              <p>{card.desc}</p>
              <span className="ops-cta">{card.cta}</span>
            </a>
          ))}
        </div>
      </div>
    </section>
  );
}
