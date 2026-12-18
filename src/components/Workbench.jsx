import OrientationLab from '../tools/OrientationLab.jsx';
import KinematicsLab from '../tools/KinematicsLab.jsx';
import PidLab from '../tools/PidLab.jsx';
import ProtocolLab from '../tools/ProtocolLab.jsx';

const TOOLS = [
  {
    id: 'orientation',
    badge: '01',
    name: '3D 姿态与四元数',
    desc: 'ROS REP-103 欧拉角 / 四元数 / 旋转矩阵双向实时解算与代码导出',
    Component: OrientationLab,
  },
  {
    id: 'kinematics',
    badge: '02',
    name: '机械臂 IK 沙盒',
    desc: '拖拽目标点实时解析 2-DoF 逆运动学、工作空间边界、奇异点与轨迹回放',
    Component: KinematicsLab,
  },
  {
    id: 'pid',
    badge: '03',
    name: 'PID 闭环示波器',
    desc: '二阶伺服动力学 RK4 实时仿真、超调/调节时间测算与嵌入式 C++ 导出',
    Component: PidLab,
  },
  {
    id: 'protocol',
    badge: '04',
    name: '协议 CRC / 寄存器',
    desc: 'Modbus / CCITT / Maxim CRC 校验、IEEE-754 大小端解析与 32 位寄存器编辑',
    Component: ProtocolLab,
  },
];

export default function Workbench({ activeTool, onChangeTool }) {
  const current = TOOLS.find((t) => t.id === activeTool) || TOOLS[0];
  const ActiveComponent = current.Component;

  return (
    <section className="section" id="workbench">
      <div className="container">
        <div className="section-head-row">
          <div>
            <p className="section-tag">INTERACTIVE WORKBENCH</p>
            <h2 className="section-title">在线工程实验台</h2>
            <p className="section-desc">{current.desc}</p>
          </div>
          <span className="local-badge">纯前端本地计算 · 0ms 响应 · 数据不上传</span>
        </div>

        <div className="tool-tabs" role="tablist" aria-label="实验台工具切换">
          {TOOLS.map((tool) => (
            <button
              key={tool.id}
              type="button"
              role="tab"
              aria-selected={tool.id === current.id}
              className={`tool-tab${tool.id === current.id ? ' active' : ''}`}
              onClick={() => onChangeTool(tool.id)}
            >
              <span className="tool-tab-num">{tool.badge}</span>
              <span className="tool-tab-name">{tool.name}</span>
            </button>
          ))}
        </div>

        <div className="workbench-stage" role="tabpanel">
          <ActiveComponent />
        </div>
      </div>
    </section>
  );
}
