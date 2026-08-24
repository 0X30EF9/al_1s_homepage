import { useEffect, useState } from 'react';

export default function useTyping(roles, { typeMs = 65, deleteMs = 30, holdMs = 1900, gapMs = 400 } = {}) {
  const [text, setText] = useState('');

  useEffect(() => {
    let ri = 0;
    let ci = 0;
    let deleting = false;
    let timer = 0;

    const tick = () => {
      const word = roles[ri];
      setText(word.slice(0, ci));
      if (!deleting && ci < word.length) {
        ci += 1;
        timer = setTimeout(tick, typeMs);
      } else if (!deleting) {
        deleting = true;
        timer = setTimeout(tick, holdMs);
      } else if (ci > 0) {
        ci -= 1;
        timer = setTimeout(tick, deleteMs);
      } else {
        deleting = false;
        ri = (ri + 1) % roles.length;
        timer = setTimeout(tick, gapMs);
      }
    };

    timer = setTimeout(tick, 200);
    return () => clearTimeout(timer);
  }, [roles, typeMs, deleteMs, holdMs, gapMs]);

  return text;
}