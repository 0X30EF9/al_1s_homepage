import Reveal from './Reveal.jsx';

export default function SectionHead({ tag, title, desc, noMargin = false, align = 'left' }) {
  return (
    <Reveal
      className={`section-head${noMargin ? ' no-margin' : ''}`}
      style={align === 'center' ? { marginInline: 'auto', textAlign: 'center' } : undefined}
    >
      <p className="section-tag">{tag}</p>
      <h2 className="section-title">{title}</h2>
      {desc && <p className="section-desc">{desc}</p>}
    </Reveal>
  );
}