import { useState } from 'react';
import Navbar from './components/Navbar.jsx';
import Hero from './components/Hero.jsx';
import Workbench from './components/Workbench.jsx';
import Showcase from './components/Showcase.jsx';
import OpsHub from './components/OpsHub.jsx';
import Footer from './components/Footer.jsx';

export default function App() {
  const [activeTool, setActiveTool] = useState('orientation');

  const handleSelectTool = (toolId) => {
    setActiveTool(toolId);
    const el = document.getElementById('workbench');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="app-shell">
      <div className="grid-backdrop" aria-hidden="true" />
      <div className="ambient-glow ambient-glow-1" aria-hidden="true" />
      <div className="ambient-glow ambient-glow-2" aria-hidden="true" />

      <Navbar onOpenTool={() => handleSelectTool(activeTool)} />
      <main>
        <Hero activeTool={activeTool} onSelectTool={handleSelectTool} />
        <Workbench activeTool={activeTool} onChangeTool={setActiveTool} />
        <Showcase />
        <OpsHub />
      </main>
      <Footer />
    </div>
  );
}
