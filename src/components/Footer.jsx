export default function Footer() {
  return (
    <footer className="site-footer">
      <div className="container footer-inner">
        <div className="footer-left">
          <span className="footer-brand">
            AL-1S<em>.LAB</em>
          </span>
          <span className="footer-sep">·</span>
          <p className="footer-copy">al-1s.top · 机器人与嵌入式在线工程实验台</p>
        </div>
        <ul className="footer-links">
          <li><a href="#workbench">实验台</a></li>
          <li><a href="#teleop-demo">遥操作实录</a></li>
          <li><a href="#projects">履历</a></li>
          <li><a href="./documents/resume.pdf" target="_blank" rel="noopener noreferrer">简历</a></li>
          <li><a href="https://github.com/0X30EF9" target="_blank" rel="noopener noreferrer">GitHub</a></li>
        </ul>
      </div>
    </footer>
  );
}
