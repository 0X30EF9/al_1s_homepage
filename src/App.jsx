import Background from './components/Background.jsx';
import CursorDot from './components/CursorDot.jsx';
import Navbar from './components/Navbar.jsx';
import Hero from './components/Hero.jsx';
import Features from './components/Features.jsx';
import Teleop from './components/Teleop.jsx';
import ApiSection from './components/ApiSection.jsx';
import Showcase from './components/Showcase.jsx';
import CtaSection from './components/CtaSection.jsx';
import Footer from './components/Footer.jsx';

export default function App() {
  return (
    <>
      <Background />
      <CursorDot />
      <Navbar />
      <main>
        <Hero />
        <Features />
        <Teleop />
        <ApiSection />
        <Showcase />
        <CtaSection />
      </main>
      <Footer />
    </>
  );
}