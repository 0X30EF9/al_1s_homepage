(() => {
  'use strict';

  const TEX_URL = './assets/documents/resume-zh_CN.tex';

  function stripComments(src) {
    return src
      .split('\n')
      .map((line) => {
        const idx = line.indexOf('%');
        if (idx === -1) return line;
        let backslashes = 0;
        for (let i = idx - 1; i >= 0 && line[i] === '\\'; i--) backslashes += 1;
        if (backslashes % 2 === 1) return line;
        return line.slice(0, idx);
      })
      .join('\n');
  }

  function inline(str) {
    let out = String(str || '');
    out = out.replace(/\\(?:textbf|emph)\{([^{}]*)\}/g, '<strong>$1</strong>');
    out = out.replace(/\\textit\{([^{}]*)\}/g, '<em>$1</em>');
    out = out.replace(/\\texttt\{([^{}]*)\}/g, '<code>$1</code>');
    out = out.replace(/\\href\{([^{}]*)\}\{([^{}]*)\}/g, '<a href="$1" target="_blank" rel="noopener">$2</a>');
    out = out.replace(/\\#/g, '#').replace(/\\_/g, '_').replace(/\\%/g, '%');
    out = out.replace(/~/g, '&nbsp;');
    out = out.replace(/\\url\{([^{}]*)\}/g, '<code>$1</code>');
    return out.trim();
  }

  function parse(src) {
    const data = { name: '', contacts: [], sections: [] };
    let current = null;
    let skipIntro = false;

    const lines = stripComments(src).split('\n');
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (/^\\(documentclass|usepackage|begin\{document\}|end\{document\}|pagenumbering)/.test(line)) continue;

      let m = line.match(/^\\name\{(.*)\}$/);
      if (m) {
        data.name = m[1];
        continue;
      }

      m = line.match(/^\\contactInfo\{(.*)\}\{(.*)\}\{(.*)\}$/);
      if (m) {
        data.contacts = [m[1], m[2], m[3]];
        continue;
      }

      m = line.match(/^\\section\{(.*)\}$/);
      if (m) {
        current = { title: m[1], entries: [] };
        data.sections.push(current);
        continue;
      }

      m = line.match(/^\\datedsubsection\{(.*)\}\{(.*)\}$/);
      if (m) {
        if (!current) {
          current = { title: '', entries: [] };
          data.sections.push(current);
        }
        current.entries.push({ type: 'dated', title: m[1], date: m[2], intro: '', items: [] });
        skipIntro = true;
        continue;
      }

      m = line.match(/^\\cvitem\{\}\{(.*)\}$/);
      if (m) {
        if (!current) {
          current = { title: '', entries: [] };
          data.sections.push(current);
        }
        current.entries.push({ type: 'text', text: m[1] });
        continue;
      }

      if (/^\\begin\{itemize\}(\[[^\]]*\])?$/.test(line)) {
        skipIntro = false;
        continue;
      }
      if (line === '\\end{itemize}') continue;

      m = line.match(/^\\item\s?(.*)$/);
      if (m) {
        if (!current) {
          current = { title: '', entries: [] };
          data.sections.push(current);
        }
        let entry = current.entries[current.entries.length - 1];
        if (!entry || entry.type !== 'dated' && entry.type !== 'list') {
          entry = { type: 'list', items: [] };
          current.entries.push(entry);
        }
        entry.items.push(m[1]);
        continue;
      }

      m = line.match(/^\\textit\{(.*)\}$/);
      if (m) {
        if (skipIntro) {
          const entry = current && current.entries[current.entries.length - 1];
          if (entry) entry.intro = m[1];
          continue;
        }
      }

      m = line.match(/^\\textbf\{(.*)\}\{(.*)\}$/);
      if (m) {
        if (current) current.entries.push({ type: 'text', text: `${m[1]}${m[2]}` });
        continue;
      }

      if (current) current.entries.push({ type: 'text', text: line });
    }
    return data;
  }

  function render(data) {
    const parts = ['<div class="resume-doc">'];
    parts.push('<header class="resume-head">');
    if (data.name) parts.push(`<h1 class="resume-name">${inline(data.name)}</h1>`);
    if (data.contacts.length) {
      parts.push('<ul class="resume-contacts">');
      data.contacts.forEach((c) => parts.push(`<li>${inline(c)}</li>`));
      parts.push('</ul>');
    }
    parts.push('</header>');

    data.sections.forEach((sec) => {
      parts.push('<section class="resume-section">');
      parts.push(`<h2 class="resume-sec-title"><span class="resume-sec-mark">&gt;</span>${inline(sec.title)}</h2>`);
      sec.entries.forEach((entry) => {
        if (entry.type === 'dated') {
          parts.push('<div class="resume-entry">');
          parts.push(
            '<div class="resume-entry-head">' +
              `<h3 class="resume-entry-title">${inline(entry.title)}</h3>` +
              `<span class="resume-date">${inline(entry.date)}</span>` +
              '</div>'
          );
          if (entry.intro) parts.push(`<p class="resume-intro">${inline(entry.intro)}</p>`);
          if (entry.items.length) {
            parts.push('<ul class="resume-items">');
            entry.items.forEach((it) => parts.push(`<li>${inline(it)}</li>`));
            parts.push('</ul>');
          }
          parts.push('</div>');
        } else if (entry.type === 'list') {
          if (entry.items.length) {
            parts.push('<ul class="resume-items">');
            entry.items.forEach((it) => parts.push(`<li>${inline(it)}</li>`));
            parts.push('</ul>');
          }
        } else {
          parts.push(`<p class="resume-text">${inline(entry.text)}</p>`);
        }
      });
      parts.push('</section>');
    });

    parts.push('</div>');
    return parts.join('\n');
  }

  async function init(container) {
    try {
      const res = await fetch(TEX_URL, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const src = await res.text();
      container.innerHTML = render(parse(src));
      container.classList.add('ready');
    } catch (err) {
      container.innerHTML =
        '<div class="resume-error"><p>简历在线渲染失败（' +
        err.message +
        '）。</p><a class="btn btn-ghost btn-sm" href="./assets/documents/resume.pdf" download>直接下载 PDF</a></div>';
      container.classList.add('ready');
    }
  }

  window.ResumeRenderer = { init };
})();
