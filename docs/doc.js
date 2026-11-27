// Documentation ECU Analyse : sommaire, recherche, thème, copier, visionneuse.

const THEME_KEY = 'ecu-doc-theme';
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const sections = $$('.doc-section[id]');
const PARTS = { guide: 'Guide utilisateur', reference: 'Référence technique' };

// ---------- Numérotation et sommaire ----------

function buildToc() {
  const toc = $('#toc');
  const groups = new Map();
  sections.forEach((section, index) => {
    const num = String(index + 1).padStart(2, '0');
    const title = $('h2', section).textContent.trim();
    section.dataset.num = num;
    $('.section-num', section).textContent = num;
    const part = section.dataset.part;
    if (!groups.has(part)) {
      const group = document.createElement('div');
      group.className = 'toc-group';
      group.dataset.part = part;
      group.innerHTML = `<span class="group-label">${PARTS[part]}</span>`;
      groups.set(part, group);
      toc.append(group);
    }
    const link = document.createElement('a');
    link.href = `#${section.id}`;
    link.dataset.target = section.id;
    link.innerHTML = `<span class="num">${num}</span><span></span>`;
    link.lastChild.textContent = title;
    groups.get(part).append(link);
  });
}

// ---------- Section active ----------

function watchSections() {
  const links = new Map($$('#toc a').map((link) => [link.dataset.target, link]));
  const subtitle = $('#current-section');
  let frame = 0;
  const update = () => {
    frame = 0;
    const shown = sections.filter((section) => !section.classList.contains('is-hidden'));
    const line = innerHeight * 0.35;
    const atBottom = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
    const current = atBottom
      ? shown.at(-1)
      : shown.filter((section) => section.getBoundingClientRect().top <= line).pop() || shown[0];
    for (const [id, link] of links) {
      if (id === current?.id) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
    if (current) subtitle.textContent = `${current.dataset.num} · ${$('h2', current).textContent.trim()}`;
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  addEventListener('scroll', schedule, { passive: true });
  addEventListener('resize', schedule);
  addEventListener('load', update);
  return update;
}

// ---------- Recherche ----------

// Un caractère donne un caractère : une position trouvée dans le texte replié vaut dans le DOM.
function foldChar(c) {
  const f = c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return f.length === 1 ? f : c.toLowerCase();
}
const fold = (text) => [...text].map(foldChar).join('');

function clearMarks() {
  for (const mark of $$('mark.hit')) {
    const parent = mark.parentNode;
    parent.replaceChild(document.createTextNode(mark.textContent), mark);
    parent.normalize();
  }
}

function markIn(root, query) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
      if (node.parentElement.closest('script, style, mark, .section-num, .copy')) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  let count = 0;
  for (const node of nodes) {
    const text = node.nodeValue;
    const folded = [...text].map(foldChar);
    const chars = [...text];
    const hay = folded.join('');
    let from = 0;
    let at = hay.indexOf(query, from);
    if (at < 0) continue;
    const frag = document.createDocumentFragment();
    let last = 0;
    while (at >= 0) {
      frag.append(chars.slice(last, at).join(''));
      const mark = document.createElement('mark');
      mark.className = 'hit';
      mark.textContent = chars.slice(at, at + query.length).join('');
      frag.append(mark);
      count++;
      last = at + query.length;
      from = last;
      at = hay.indexOf(query, from);
    }
    frag.append(chars.slice(last).join(''));
    node.replaceWith(frag);
  }
  return count;
}

function setupSearch(onChange) {
  const input = $('#search');
  const counter = $('#search-count');
  const empty = $('#empty-search');
  const intro = $$('.hero, .features');
  const parts = $$('.part, .toc-group');
  const texts = new Map(sections.map((section) => [section.id, fold(section.textContent)]));
  let timer = null;

  const run = () => {
    clearMarks();
    const terms = fold(input.value.trim()).split(/\s+/).filter((term) => term.length >= 2);
    if (!terms.length) {
      sections.forEach((section) => section.classList.remove('is-hidden'));
      $$('#toc a').forEach((link) => link.classList.remove('is-hidden'));
      parts.forEach((part) => { part.hidden = false; });
      intro.forEach((block) => { block.hidden = false; });
      empty.classList.remove('is-visible');
      counter.hidden = true;
      return;
    }
    let hits = 0;
    let shown = 0;
    for (const section of sections) {
      const text = texts.get(section.id);
      const match = terms.every((term) => text.includes(term));
      section.classList.toggle('is-hidden', !match);
      $(`#toc a[data-target="${section.id}"]`).classList.toggle('is-hidden', !match);
      if (match) {
        shown++;
        for (const term of terms) hits += markIn(section, term);
      }
    }
    for (const part of parts) {
      part.hidden = !sections.some((s) => s.dataset.part === part.dataset.part && !s.classList.contains('is-hidden'));
    }
    intro.forEach((block) => { block.hidden = true; });
    for (const mark of $$('details mark.hit')) mark.closest('details').open = true;
    empty.classList.toggle('is-visible', shown === 0);
    $('#empty-query').textContent = input.value.trim();
    counter.hidden = false;
    counter.textContent = shown
      ? `${hits} résultat${hits > 1 ? 's' : ''} · ${shown} section${shown > 1 ? 's' : ''}`
      : 'Aucun résultat';
  };

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      run();
      window.scrollTo({ top: 0 });
      onChange();
    }, 120);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      input.value = '';
      run();
      onChange();
      input.blur();
    }
    if (event.key === 'Enter') {
      const first = $('mark.hit');
      if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  });
  document.addEventListener('keydown', (event) => {
    const typing = event.target.closest('input, textarea, [contenteditable="true"]');
    if (event.key === '/' && !typing) {
      event.preventDefault();
      input.focus();
      input.select();
    }
  });
}

// ---------- Thème ----------

function setupTheme() {
  const button = $('#theme-toggle');
  const label = () => (document.documentElement.dataset.theme === 'light' ? 'Passer au thème sombre' : 'Passer au thème clair');
  button.setAttribute('aria-label', label());
  button.title = label();
  button.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem(THEME_KEY, next); } catch { /* stockage indisponible en file:// sur certains navigateurs */ }
    button.setAttribute('aria-label', label());
    button.title = label();
  });
}

// ---------- Copier ----------

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;opacity:0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

function setupCopy() {
  for (const button of $$('.copy')) {
    const label = button.querySelector('span');
    button.addEventListener('click', async () => {
      const code = button.closest('.code-block').querySelector('pre').innerText.replace(/\n$/, '');
      const ok = await copyText(code);
      button.classList.toggle('is-done', ok);
      label.textContent = ok ? 'Copié' : 'Échec';
      setTimeout(() => {
        button.classList.remove('is-done');
        label.textContent = 'Copier';
      }, 1600);
    });
  }
}

// ---------- Visionneuse ----------

function setupLightbox() {
  const dialog = $('#lightbox');
  const img = $('img', dialog);
  const caption = $('#lightbox-caption');
  for (const figure of $$('.shot')) {
    const button = $('button', figure);
    button.setAttribute('aria-label', `Agrandir : ${$('img', figure).alt}`);
    button.addEventListener('click', () => {
      const source = $('img', figure);
      img.src = source.currentSrc || source.src;
      img.alt = source.alt;
      caption.textContent = $('figcaption', figure)?.textContent || source.alt;
      dialog.showModal();
    });
  }
  $('#lightbox-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') dialog.close();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
}

// ---------- Menu mobile ----------

function setupMenu() {
  const toggle = $('#menu-toggle');
  const setOpen = (open) => {
    document.body.classList.toggle('nav-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Fermer le sommaire' : 'Ouvrir le sommaire');
  };
  toggle.setAttribute('aria-controls', 'toc');
  setOpen(false);
  toggle.addEventListener('click', () => setOpen(!document.body.classList.contains('nav-open')));
  $('#toc').addEventListener('click', (event) => {
    if (event.target.closest('a')) setOpen(false);
  });
}

buildToc();
const refreshCurrent = watchSections();
refreshCurrent();
setupSearch(refreshCurrent);
setupTheme();
setupCopy();
setupLightbox();
setupMenu();
