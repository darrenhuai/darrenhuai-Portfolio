// lounge.js -- the card room page: the loading card, the tags on the objects, and the panels.
//
// The panels read their copy from index.html when the page loads, so the room says what the main
// site says and never needs a second copy kept in step. Without WebGL the tags become a plain list
// and the panels still work.

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const coarse = window.matchMedia('(pointer: coarse)').matches;

// Each thing in the room, the section it opens, and where that section lives on the main site.
const SPOTS = [
  { id: 'work', thing: 'The cards', title: 'Work', href: 'index.html#projects' },
  { id: 'oss', thing: 'The pot', title: 'Open source', href: 'index.html#open-source' },
  { id: 'about', thing: 'The portrait', title: 'About', href: 'index.html#about' },
  { id: 'experience', thing: 'The ledger', title: 'Experience', href: 'index.html#experience' },
  { id: 'resume', thing: 'The evening paper', title: 'Resume', href: 'resume.html' },
  { id: 'contact', thing: 'The telephone', title: 'Contact', href: 'index.html#contact' },
  { id: 'exit', thing: 'The door', title: 'Back to the site', href: 'index.html' },
];
const byId = new Map(SPOTS.map((s) => [s.id, s]));

const $ = (id) => document.getElementById(id);
const canvas = $('lounge-canvas');
const tagsNav = $('tags');
const panel = $('panel');
const panelTitle = $('panel-title');
const panelKicker = $('panel-kicker');
const panelBody = $('panel-body');
const intro = $('intro');
const enter = $('intro-enter');
const pct = $('intro-pct');
const hint = $('hint');

let room = null;
let openId = null;
let opener = null;

// ---------- Tags ----------
const tags = new Map();
for (const s of SPOTS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'tag';
  b.dataset.id = s.id;
  b.innerHTML = `<span class="tag-dot" aria-hidden="true"></span><span class="tag-label"><span class="tag-thing">${s.thing}</span> ${s.title}</span>`;
  b.addEventListener('click', () => select(s.id, b));
  b.addEventListener('pointerenter', () => room?.highlight(s.id));
  b.addEventListener('pointerleave', () => room?.highlight(null));
  b.addEventListener('focus', () => room?.highlight(s.id));
  b.addEventListener('blur', () => room?.highlight(null));
  tagsNav.append(b);
  tags.set(s.id, b);
}

function placeTags(positions) {
  for (const [id, b] of tags) {
    const p = positions[id];
    const show = p && p.visible && !openId;
    b.classList.toggle('is-off', !show);
    if (p) b.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
  }
}

// ---------- Content from the main page ----------
let homeDoc = null;
const homeReady = fetch('index.html', { credentials: 'same-origin' })
  .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
  .then((html) => { homeDoc = new DOMParser().parseFromString(html, 'text/html'); })
  .catch(() => { homeDoc = null; });

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) e.append(k);
  return e;
}

// Copy a node out of the main page without the bits that only make sense there.
function take(node) {
  if (!node) return null;
  const c = document.importNode(node, true);
  for (const e of [c, ...c.querySelectorAll('*')]) {
    e.removeAttribute('id');
    e.removeAttribute('data-reveal');
    e.removeAttribute('data-hover-video');
  }
  const walker = document.createTreeWalker(c, NodeFilter.SHOW_COMMENT);
  const comments = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  comments.forEach((n) => n.remove());
  return c;
}

const text = (n) => (n ? n.textContent.replace(/\s+/g, ' ').trim() : '');

const BUILD = {
  about(d) {
    return [...d.querySelectorAll('#about .about-text > p')].map(take);
  },
  experience(d) {
    return [...d.querySelectorAll('#experience .row')].map((row) => {
      const title = row.querySelector('.row-title').cloneNode(true);
      title.querySelectorAll('.row-sub').forEach((s) => s.replaceWith(' ' + s.textContent));
      return el('article', { class: 'entry' },
        el('h3', {}, text(title)),
        el('p', { class: 'meta' }, text(row.querySelector('.row-meta'))),
        el('p', {}, text(row.querySelector('.row-body'))));
    });
  },
  work(d) {
    const out = [...d.querySelectorAll('#projects .work-row')].map((row) => {
      const link = row.querySelector('.card-link');
      const caption = row.querySelector('.caption');
      return el('article', { class: 'entry' },
        el('h3', {}, el('a', { href: link.getAttribute('href') }, text(link))),
        el('p', {}, text(row.querySelector('.row-lead'))),
        ...(caption ? [el('p', { class: 'meta' }, text(caption))] : []));
    });
    const small = d.querySelector('#projects .small-repos');
    if (small) out.push(el('h3', { class: 'sub' }, text(small.querySelector('h3'))), take(small.querySelector('ul')));
    return out;
  },
  oss(d) {
    const out = [take(d.querySelector('#open-source .lead'))];
    for (const col of d.querySelectorAll('#open-source .oss-col')) {
      const h = col.querySelector('h3');
      const name = text(h.querySelector('a')).replace(' (opens in a new tab)', '');
      const count = text(h.querySelector('.count'));
      const det = el('details', {}, el('summary', {}, `${name}, ${count}`), take(col.querySelector('.oss-desc')), take(col.querySelector('.oss-list')));
      out.push(det);
    }
    const note = d.querySelector('#open-source > .sheet > .oss-note');
    if (note) out.push(take(note));
    return out;
  },
  resume(d) {
    const out = [];
    const lead = d.querySelector('#resume .lead');
    if (lead) out.push(take(lead));
    out.push(el('a', { class: 'resume-thumb', href: 'resume.html' },
      el('img', { src: 'img/resume-page-1-800.webp', width: '734', height: '950', alt: 'The first page of the resume', loading: 'lazy' })));
    const links = d.querySelector('#resume .links');
    if (links) out.push(take(links));
    return out;
  },
  contact(d) {
    return [take(d.querySelector('#contact .lead')), take(d.querySelector('#contact .links'))].filter(Boolean);
  },
};

async function fillPanel(id) {
  const s = byId.get(id);
  panelKicker.textContent = s.thing;
  panelTitle.textContent = s.title;
  panelBody.replaceChildren(el('p', { class: 'meta' }, 'Turning the card over...'));
  await homeReady;
  if (openId !== id) return;
  let kids = [];
  try {
    if (homeDoc) kids = BUILD[id](homeDoc).filter(Boolean);
  } catch {
    kids = [];
  }
  if (!kids.length) kids = [el('p', {}, 'This card would not turn over. The main site has the same thing.')];
  kids.push(el('p', { class: 'panel-foot' }, el('a', { href: s.href }, id === 'resume' ? 'Open the resume page' : 'Read this on the main site')));
  // links that leave the site open in a new tab, as they do on the main page
  for (const a of kids.flatMap((k) => (k.querySelectorAll ? [k, ...k.querySelectorAll('a')] : [])).filter((a) => a.tagName === 'A')) {
    if (/^https?:/.test(a.getAttribute('href') || '')) {
      a.target = '_blank';
      a.rel = 'noopener';
    }
  }
  panelBody.replaceChildren(...kids);
}

// ---------- Opening and closing ----------
function panelInset() {
  if (window.innerWidth >= 900) return [Math.min(460, window.innerWidth * 0.4) / 2, 0];
  return [0, Math.min(window.innerHeight * 0.58, 560) / 2];
}

function select(id, from) {
  if (!id) return close();
  if (id === 'exit') {
    room?.focus('exit');
    window.setTimeout(() => { window.location.href = 'index.html'; }, reduceMotion || !room ? 0 : 900);
    return;
  }
  if (openId === id) return;
  opener = from || tags.get(id);
  openId = id;
  panel.hidden = false;
  requestAnimationFrame(() => panel.classList.add('is-open'));
  document.body.classList.add('has-panel');
  fillPanel(id);
  room?.focus(id);
  room?.setInset(...panelInset());
  panelTitle.focus({ preventScroll: true });
  history.replaceState(null, '', `#${id}`);
}

function close() {
  if (!openId) return;
  openId = null;
  panel.classList.remove('is-open');
  document.body.classList.remove('has-panel');
  const done = () => { if (!openId) panel.hidden = true; };
  if (reduceMotion) done();
  else window.setTimeout(done, 320);
  room?.unfocus();
  room?.setInset(0, 0);
  history.replaceState(null, '', window.location.pathname);
  if (opener && opener.isConnected && !opener.classList.contains('is-off')) opener.focus({ preventScroll: true });
}

$('panel-close').addEventListener('click', close);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') close();
});
window.addEventListener('resize', () => { if (openId) room?.setInset(...panelInset()); });

// ---------- Start ----------
function flat(reason) {
  // no 3D: the tags become a list in the middle of the screen
  document.body.classList.add('is-flat');
  $('intro-text').textContent = reason;
  $('intro-progress').hidden = true;
  enter.textContent = 'Show me the list';
  enter.hidden = false;
}

function hasWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

enter.addEventListener('click', () => {
  intro.classList.add('is-gone');
  document.body.classList.add('is-in');
  window.setTimeout(() => { intro.hidden = true; }, reduceMotion ? 0 : 700);
  const first = location.hash.slice(1);
  if (byId.has(first) && first !== 'exit') select(first);
  else tagsNav.focus({ preventScroll: true });
  if (!document.body.classList.contains('is-flat')) {
    if (coarse) hint.textContent = 'Drag to look around. Tap a sign or a glint.';
    hint.classList.add('is-shown');
    window.setTimeout(() => hint.classList.remove('is-shown'), 6000);
  }
});

if (coarse) document.body.classList.add('is-coarse');

if (!hasWebGL()) {
  flat('Your browser cannot draw the room, so here is the guest list instead.');
} else {
  import('./lounge-scene.js')
    .then(({ mountLounge }) => mountLounge(canvas, {
      reducedMotion: reduceMotion,
      portraitSrc: 'img/pro_pic-480.jpg',
      onProgress: (v) => { pct.textContent = String(Math.round(v * 100)); },
      onHover: (id) => { for (const [k, b] of tags) b.classList.toggle('is-hot', k === id); },
      onSelect: (id) => select(id),
      onFrame: placeTags,
    }))
    .then((r) => {
      room = r;
      document.body.classList.add('is-live');
      $('intro-progress').hidden = true;
      enter.hidden = false;
      enter.focus({ preventScroll: true });
    })
    .catch((err) => {
      console.error(err);
      flat('The room would not load here, so here is the guest list instead.');
    });
}
