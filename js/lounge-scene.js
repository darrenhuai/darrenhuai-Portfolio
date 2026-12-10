// lounge-scene.js -- an old card room, built from primitives and canvas textures.
//
// Everything is procedural: no models and no image assets beyond the portrait on the wall.
//
// Contract:
//   import { mountLounge } from './lounge-scene.js';
//   const room = await mountLounge(canvas, { reducedMotion, portraitSrc, onHover, onSelect, onFrame });
//   room.focus(id);           // fly to a hotspot
//   room.unfocus();           // back to the wide view
//   room.setInset(x, y);      // shift the picture left/up to make room for a panel (pixels)
//   room.dispose();
//
// onHover(id | null), onSelect(id), onFrame(positions) where positions maps id -> { x, y, visible }
// in CSS pixels, so the page can keep its labels on the objects.
//
// Only dependency: `three` (pinned by the page's import map).

import * as THREE from 'three';

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The diorama: a cut-away corner of a card room on a wooden plinth. Back wall at -z, left wall at -x,
// the front and right sides open. Floor at y = 0; the plinth below it, the ground below that.
const ROOM = { x: 3.2, z: 2.6, h: 3.2 };
const TABLE = { rx: 1.3, rz: 0.78, top: 0.78 };
const PLINTH = 0.32;

const SERIF = '"Playfair Display", "Iowan Old Style", Georgia, serif';

// The wide view orbits this point; each hotspot has its own close view. `anchor` is where its tag sits.
const HOME = { target: [-0.55, 0.85, 0.2], dir: [0.5, 0.52, 0.69], radius: 11.8 };
const VIEWS = {
  work: { pos: [0.05, 1.46, 1.3], target: [-0.05, 0.78, -0.12], anchor: [-0.05, 0.86, -0.08] },
  oss: { pos: [1.25, 1.42, 1.05], target: [0.62, 0.8, 0.12], anchor: [0.66, 0.98, 0.14] },
  about: { pos: [-1.15, 1.8, -0.4], target: [-3.2, 1.75, -0.4], anchor: [-3.15, 2.4, -0.4] },
  experience: { pos: [-1.2, 1.9, -0.4], target: [-1.2, 1.1, -1.75], anchor: [-1.2, 1.26, -1.75] },
  resume: { pos: [-1.35, 1.35, 1.15], target: [-2.08, 0.5, 0.05], anchor: [-2.08, 0.72, 0.05] },
  contact: { pos: [-1.9, 1.4, 2.5], target: [-2.72, 0.98, 1.75], anchor: [-2.72, 1.33, 1.75] },
  exit: { pos: [1.7, 1.75, 0.6], target: [2.3, 1.4, -2.6], anchor: [2.3, 2.55, -2.55] },
};

// The signpost out front: one board per hotspot, top to bottom.
const SIGNS = [
  ['work', 'Work', 1], ['oss', 'Open source', -1], ['about', 'About', 1],
  ['experience', 'Experience', -1], ['resume', 'Resume', 1], ['contact', 'Contact', -1],
];
const SIGNPOST = [-3.95, 0, 3.15];

// ---------------------------------------------------------------------------------------------
// Canvas textures
// ---------------------------------------------------------------------------------------------
function canvasTexture(w, h, draw, { repeat, srgb = true } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  t.anisotropy = 8;
  return t;
}

const rgb = (r, g, b, a = 1) => `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${a})`;

function grain(g, x, y, w, h, r, lines, dark = 0.12) {
  for (let k = 0; k < lines; k++) {
    g.strokeStyle = rgb(25, 12, 4, 0.03 + r() * dark);
    g.lineWidth = 0.6 + r() * 1.6;
    g.beginPath();
    const x0 = x + r() * w;
    const wob = 1 + r() * 4;
    const ph = r() * TAU;
    g.moveTo(x0, y);
    for (let s = 1; s <= 16; s++) g.lineTo(x0 + Math.sin(ph + s * 0.7) * wob, y + (h * s) / 16);
    g.stroke();
  }
}

function floorTexture() {
  return canvasTexture(1024, 1024, (g, w, h) => {
    const r = rng(11);
    const n = 8;
    const pw = w / n;
    for (let i = 0; i < n; i++) {
      let y = -r() * h * 0.8;
      while (y < h) {
        const len = h * (0.35 + r() * 0.45);
        const k = 0.8 + r() * 0.35;
        g.fillStyle = rgb(92 * k, 56 * k, 32 * k);
        g.fillRect(i * pw, y, pw, len);
        grain(g, i * pw, y, pw, len, r, 34);
        g.fillStyle = 'rgba(12,6,2,0.85)';
        g.fillRect(i * pw, y, pw, 3);
        y += len;
      }
      g.fillStyle = 'rgba(12,6,2,0.9)';
      g.fillRect(i * pw, 0, 3, h);
    }
  }, { repeat: [2.5, 2.2] });
}

function wallpaperTexture() {
  return canvasTexture(512, 512, (g, w, h) => {
    g.fillStyle = '#1b3328';
    g.fillRect(0, 0, w, h);
    // faint stripes
    for (let x = 0; x < w; x += 32) {
      g.fillStyle = 'rgba(255,255,255,0.025)';
      g.fillRect(x, 0, 14, h);
    }
    // a gilt diamond lattice with a small four-petal flower at each crossing
    g.strokeStyle = 'rgba(196,160,82,0.35)';
    g.lineWidth = 2;
    const s = 128;
    for (let k = -4; k <= 8; k++) {
      g.beginPath();
      g.moveTo(k * s, 0);
      g.lineTo(k * s + h, h);
      g.moveTo(k * s, 0);
      g.lineTo(k * s - h, h);
      g.stroke();
    }
    const flower = (cx, cy) => {
      g.fillStyle = 'rgba(206,170,92,0.55)';
      for (let p = 0; p < 4; p++) {
        g.save();
        g.translate(cx, cy);
        g.rotate((p * TAU) / 4);
        g.beginPath();
        g.ellipse(0, -11, 5, 10, 0, 0, TAU);
        g.fill();
        g.restore();
      }
      g.beginPath();
      g.arc(cx, cy, 4, 0, TAU);
      g.fill();
    };
    for (let y = 0; y <= h; y += s) for (let x = 0; x <= w; x += s) flower(x, y);
    for (let y = s / 2; y <= h; y += s) for (let x = s / 2; x <= w; x += s) {
      g.fillStyle = 'rgba(206,170,92,0.4)';
      g.beginPath();
      g.arc(x, y, 3, 0, TAU);
      g.fill();
    }
  }, { repeat: [5, 2] });
}

function panelTexture() {
  // wainscot: one raised panel per tile
  return canvasTexture(512, 512, (g, w, h) => {
    const r = rng(5);
    g.fillStyle = '#3a2112';
    g.fillRect(0, 0, w, h);
    grain(g, 0, 0, w, h, r, 120, 0.1);
    const m = 54;
    g.fillStyle = 'rgba(70,40,20,0.55)';
    g.fillRect(m, m, w - 2 * m, h - 2 * m);
    grain(g, m, m, w - 2 * m, h - 2 * m, r, 60, 0.08);
    g.lineWidth = 6;
    g.strokeStyle = 'rgba(0,0,0,0.55)';
    g.beginPath();
    g.moveTo(m, h - m);
    g.lineTo(w - m, h - m);
    g.lineTo(w - m, m);
    g.stroke();
    g.strokeStyle = 'rgba(255,210,150,0.16)';
    g.beginPath();
    g.moveTo(m, h - m);
    g.lineTo(m, m);
    g.lineTo(w - m, m);
    g.stroke();
  }, { repeat: [9, 1] });
}

function darkWoodTexture(seed = 3, repeat = [1, 1]) {
  return canvasTexture(512, 512, (g, w, h) => {
    const r = rng(seed);
    g.fillStyle = '#2e170b';
    g.fillRect(0, 0, w, h);
    g.save();
    g.translate(w, 0);
    g.rotate(Math.PI / 2);
    grain(g, 0, 0, h, w, r, 160, 0.14);
    g.restore();
  }, { repeat });
}

function feltTexture() {
  return canvasTexture(1024, 1024, (g, w, h) => {
    const r = rng(9);
    const grad = g.createRadialGradient(w / 2, h / 2, 40, w / 2, h / 2, w / 2);
    grad.addColorStop(0, '#2b6a45');
    grad.addColorStop(1, '#1b4a30');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 26000; i++) {
      g.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.035)';
      g.fillRect(r() * w, r() * h, 2, 2);
    }
    // the betting line, in faded gilt
    g.strokeStyle = 'rgba(214,180,100,0.55)';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(w / 2, h / 2, w * 0.36, 0, TAU);
    g.stroke();
    g.lineWidth = 2;
    g.beginPath();
    g.arc(w / 2, h / 2, w * 0.375, 0, TAU);
    g.stroke();
  });
}

function rugTexture() {
  return canvasTexture(1024, 768, (g, w, h) => {
    const r = rng(21);
    g.fillStyle = '#5a1a1a';
    g.fillRect(0, 0, w, h);
    const band = (inset, width, color) => {
      g.strokeStyle = color;
      g.lineWidth = width;
      g.strokeRect(inset, inset, w - 2 * inset, h - 2 * inset);
    };
    band(30, 28, '#1f2b3d');
    band(62, 10, '#b88a45');
    band(86, 22, '#2b1610');
    band(112, 6, '#b88a45');
    // a repeating motif in the border
    g.fillStyle = '#c49a52';
    for (let x = 60; x < w - 40; x += 36) {
      for (const y of [44, h - 44]) {
        g.beginPath();
        g.moveTo(x, y - 8);
        g.lineTo(x + 8, y);
        g.lineTo(x, y + 8);
        g.lineTo(x - 8, y);
        g.fill();
      }
    }
    // central medallion
    g.save();
    g.translate(w / 2, h / 2);
    for (let i = 0; i < 16; i++) {
      g.rotate(TAU / 16);
      g.fillStyle = i % 2 ? '#b88a45' : '#1f2b3d';
      g.beginPath();
      g.ellipse(0, -110, 24, 70, 0, 0, TAU);
      g.fill();
    }
    g.fillStyle = '#2b1610';
    g.beginPath();
    g.arc(0, 0, 70, 0, TAU);
    g.fill();
    g.fillStyle = '#c49a52';
    g.beginPath();
    g.arc(0, 0, 26, 0, TAU);
    g.fill();
    g.restore();
    // wear
    for (let i = 0; i < 18000; i++) {
      g.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.08)' : 'rgba(255,230,200,0.04)';
      g.fillRect(r() * w, r() * h, 2, 2);
    }
  });
}

function suitPath(g, suit, cx, cy, s) {
  g.beginPath();
  if (suit === 'H') {
    g.moveTo(cx, cy + s * 0.42);
    g.bezierCurveTo(cx - s * 0.75, cy - s * 0.05, cx - s * 0.45, cy - s * 0.62, cx, cy - s * 0.22);
    g.bezierCurveTo(cx + s * 0.45, cy - s * 0.62, cx + s * 0.75, cy - s * 0.05, cx, cy + s * 0.42);
  } else if (suit === 'D') {
    g.moveTo(cx, cy - s * 0.5);
    g.lineTo(cx + s * 0.36, cy);
    g.lineTo(cx, cy + s * 0.5);
    g.lineTo(cx - s * 0.36, cy);
  } else if (suit === 'S') {
    g.moveTo(cx, cy - s * 0.48);
    g.bezierCurveTo(cx - s * 0.75, cy + s * 0.02, cx - s * 0.42, cy + s * 0.5, cx, cy + s * 0.18);
    g.bezierCurveTo(cx + s * 0.42, cy + s * 0.5, cx + s * 0.75, cy + s * 0.02, cx, cy - s * 0.48);
    g.moveTo(cx, cy + s * 0.1);
    g.lineTo(cx + s * 0.16, cy + s * 0.5);
    g.lineTo(cx - s * 0.16, cy + s * 0.5);
  } else {
    for (const [dx, dy] of [[0, -0.2], [-0.21, 0.07], [0.21, 0.07]]) {
      g.moveTo(cx + dx * s + s * 0.18, cy + dy * s);
      g.arc(cx + dx * s, cy + dy * s, s * 0.18, 0, TAU);
    }
    g.moveTo(cx, cy);
    g.lineTo(cx + s * 0.14, cy + s * 0.5);
    g.lineTo(cx - s * 0.14, cy + s * 0.5);
  }
  g.closePath();
  g.fill();
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function cardTexture(rank, suit) {
  return canvasTexture(256, 358, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    roundRect(g, 2, 2, w - 4, h - 4, 18);
    g.fillStyle = '#f1e6cc';
    g.fill();
    g.strokeStyle = 'rgba(90,60,30,0.35)';
    g.lineWidth = 2;
    g.stroke();
    const red = suit === 'H' || suit === 'D';
    g.fillStyle = red ? '#9b1c1c' : '#1d1712';
    g.font = `600 52px ${SERIF}`;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.fillText(rank, 36, 62);
    suitPath(g, suit, 36, 92, 34);
    g.save();
    g.translate(w - 36, h - 62);
    g.rotate(Math.PI);
    g.fillText(rank, 0, 0);
    g.restore();
    suitPath(g, suit, w - 36, h - 92, 34);
    // a framed centre, like an old court card
    g.strokeStyle = red ? 'rgba(155,28,28,0.5)' : 'rgba(29,23,18,0.45)';
    g.lineWidth = 3;
    g.strokeRect(64, 60, w - 128, h - 120);
    suitPath(g, suit, w / 2, h / 2, 110);
  });
}

function cardBackTexture() {
  return canvasTexture(256, 358, (g, w, h) => {
    roundRect(g, 2, 2, w - 4, h - 4, 18);
    g.fillStyle = '#f1e6cc';
    g.fill();
    roundRect(g, 14, 14, w - 28, h - 28, 10);
    g.fillStyle = '#6b1d1d';
    g.fill();
    g.save();
    g.clip();
    g.strokeStyle = 'rgba(232,206,150,0.45)';
    g.lineWidth = 2;
    for (let k = -h; k < w + h; k += 18) {
      g.beginPath();
      g.moveTo(k, 0);
      g.lineTo(k + h, h);
      g.moveTo(k, 0);
      g.lineTo(k - h, h);
      g.stroke();
    }
    g.restore();
  });
}

function chipTextures(color) {
  const top = canvasTexture(256, 256, (g, w) => {
    const c = w / 2;
    g.fillStyle = color;
    g.beginPath();
    g.arc(c, c, c, 0, TAU);
    g.fill();
    g.fillStyle = '#efe4c8';
    for (let i = 0; i < 6; i++) {
      g.save();
      g.translate(c, c);
      g.rotate((i * TAU) / 6);
      g.fillRect(-14, -c, 28, 30);
      g.restore();
    }
    g.strokeStyle = 'rgba(239,228,200,0.85)';
    g.lineWidth = 6;
    g.beginPath();
    g.arc(c, c, c * 0.56, 0, TAU);
    g.stroke();
    g.fillStyle = 'rgba(0,0,0,0.12)';
    g.beginPath();
    g.arc(c, c, c * 0.5, 0, TAU);
    g.fill();
  });
  const side = canvasTexture(256, 16, (g, w, h) => {
    g.fillStyle = color;
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#efe4c8';
    for (let i = 0; i < 6; i++) g.fillRect((i * w) / 6, 0, w / 24, h);
  });
  return { top, side };
}

function signTexture() {
  return canvasTexture(1024, 256, (g, w, h) => {
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#1a1410');
    bg.addColorStop(1, '#0b0806');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    const gold = g.createLinearGradient(0, 40, 0, h - 40);
    gold.addColorStop(0, '#f3d991');
    gold.addColorStop(0.5, '#b8862f');
    gold.addColorStop(1, '#f0cf7a');
    g.strokeStyle = gold;
    g.lineWidth = 4;
    g.strokeRect(18, 18, w - 36, h - 36);
    g.lineWidth = 1.5;
    g.strokeRect(30, 30, w - 60, h - 60);
    g.fillStyle = gold;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `italic 500 112px ${SERIF}`;
    g.fillText('The Card Room', w / 2, h / 2 - 12);
    g.font = `500 26px ${SERIF}`;
    g.fillText('E S T .   2 0 2 6', w / 2, h - 52);
  });
}

function ledgerTexture() {
  return canvasTexture(1024, 640, (g, w, h) => {
    const r = rng(31);
    g.fillStyle = '#e9dcbc';
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = 'rgba(120,90,40,0.06)';
      g.fillRect(r() * w, r() * h, 2, 2);
    }
    // the gutter
    const gut = g.createLinearGradient(w / 2 - 40, 0, w / 2 + 40, 0);
    gut.addColorStop(0, 'rgba(0,0,0,0)');
    gut.addColorStop(0.5, 'rgba(60,40,20,0.35)');
    gut.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gut;
    g.fillRect(w / 2 - 40, 0, 80, h);
    // ruled lines and a red margin
    for (let y = 120; y < h - 40; y += 34) {
      g.fillStyle = 'rgba(70,100,140,0.35)';
      g.fillRect(40, y, w / 2 - 80, 1.5);
      g.fillRect(w / 2 + 40, y, w / 2 - 80, 1.5);
    }
    g.fillStyle = 'rgba(160,40,40,0.5)';
    g.fillRect(110, 40, 2, h - 80);
    g.fillRect(w / 2 + 110, 40, 2, h - 80);
    g.fillStyle = '#3a2a1a';
    g.font = `italic 500 44px ${SERIF}`;
    g.fillText('Ledger', 130, 88);
    g.font = `italic 400 26px ${SERIF}`;
    const entries = [
      ['2026', 'NASA Armstrong'], ['2026', 'iTradeNetwork'], ['2025', 'Mercor'], ['2023', 'Air Resources Board'],
    ];
    entries.forEach(([y, name], i) => {
      g.fillText(y, 46, 146 + i * 68);
      g.fillText(name, 130, 146 + i * 68);
    });
    // scribbled figures on the right page
    g.strokeStyle = 'rgba(40,30,20,0.6)';
    g.lineWidth = 2;
    for (let line = 0; line < 12; line++) {
      const y = 140 + line * 34;
      let x = w / 2 + 130;
      const end = w - 80 - r() * 160;
      g.beginPath();
      g.moveTo(x, y - 6);
      while (x < end) {
        x += 6 + r() * 8;
        g.lineTo(x, y - 6 - r() * 12);
      }
      g.stroke();
    }
  });
}

function newspaperTexture() {
  return canvasTexture(512, 700, (g, w, h) => {
    const r = rng(41);
    g.fillStyle = '#ddd3bb';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#1e1a15';
    g.textAlign = 'center';
    g.font = `700 52px ${SERIF}`;
    g.fillText('The Evening Huai', w / 2, 70);
    g.fillRect(24, 88, w - 48, 3);
    g.font = `500 15px ${SERIF}`;
    g.fillText('LOS ANGELES     ONE PAGE     ALL THE NEWS THAT FITS', w / 2, 110);
    g.fillRect(24, 120, w - 48, 1.5);
    g.font = `700 38px ${SERIF}`;
    g.fillText('ENGINEER SEEKS', w / 2, 168);
    g.fillText('2027 ROLES', w / 2, 210);
    // columns of body copy
    const cols = 3;
    const cw = (w - 60) / cols;
    for (let c = 0; c < cols; c++) {
      for (let y = 240; y < h - 30; y += 11) {
        const lw = cw - 14 - (r() < 0.12 ? r() * 60 : 0);
        g.fillStyle = 'rgba(30,26,21,0.55)';
        g.fillRect(30 + c * cw, y, lw, 4);
      }
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------------------------
function lathe(profile, segments = 32) {
  return new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), segments);
}

function box(w, h, d, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

function shadowy(obj, cast = true, receive = true) {
  obj.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = cast;
      o.receiveShadow = receive;
    }
  });
  return obj;
}

// ---------------------------------------------------------------------------------------------
// The room
// ---------------------------------------------------------------------------------------------
async function loadPortrait(src) {
  if (!src) return null;
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
  try {
    await img.decode();
  } catch {
    return null;
  }
  // print it like an old photograph: sepia, a little contrast, a soft burn at the edges
  return canvasTexture(480, 600, (g, w, h) => {
    g.filter = 'sepia(0.75) contrast(1.08) brightness(0.95)';
    const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    g.drawImage(img, (w - img.naturalWidth * s) / 2, (h - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
    g.filter = 'none';
    const v = g.createRadialGradient(w / 2, h / 2, w * 0.3, w / 2, h / 2, w * 0.75);
    v.addColorStop(0, 'rgba(40,25,10,0)');
    v.addColorStop(1, 'rgba(40,25,10,0.55)');
    g.fillStyle = v;
    g.fillRect(0, 0, w, h);
  });
}

function buildRoom(world, mats) {
  const { x: X, z: Z, h: H } = ROOM;
  const T = 0.16; // wall thickness

  // the plinth, and the floor on top of it
  const plinth = box(2 * X + 0.3, PLINTH, 2 * Z + 0.3, mats.plinth, -0.075, -PLINTH / 2, -0.075);
  plinth.receiveShadow = true;
  plinth.castShadow = true;
  world.add(plinth);
  const lip = box(2 * X + 0.42, 0.06, 2 * Z + 0.42, mats.trim, -0.075, -PLINTH - 0.0, -0.075);
  world.add(lip);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(2 * X, 2 * Z), mats.floor);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.002;
  floor.receiveShadow = true;
  world.add(floor);

  // the ground the plinth stands on: a pool of lamplight that fades to black
  const ground = new THREE.Mesh(new THREE.CircleGeometry(18, 64), mats.ground);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -PLINTH - 0.03;
  ground.receiveShadow = true;
  world.add(ground);

  // two walls: wallpaper above, wainscot below, dark boards outside, a cut edge on top
  const WAIN = 1.0;
  const walls = [
    { len: 2 * X + T, center: [-T / 2, 0, -Z - T / 2], rotY: 0 },
    { len: 2 * Z, center: [-X - T / 2, 0, 0], rotY: Math.PI / 2 },
  ];
  for (const w of walls) {
    const g = new THREE.Group();
    g.position.set(...w.center);
    g.rotation.y = w.rotY;
    const shell = box(w.len, H, T, mats.exterior, 0, H / 2, 0);
    shell.castShadow = true;
    shell.receiveShadow = true;
    const capTop = box(w.len + 0.02, 0.05, T + 0.04, mats.trim, 0, H + 0.025, 0);
    const paper = new THREE.Mesh(new THREE.PlaneGeometry(w.len, H - WAIN), mats.wallpaper);
    paper.position.set(0, WAIN + (H - WAIN) / 2, T / 2 + 0.002);
    paper.receiveShadow = true;
    const wains = new THREE.Mesh(new THREE.PlaneGeometry(w.len, WAIN), mats.wainscot);
    wains.position.set(0, WAIN / 2, T / 2 + 0.002);
    wains.receiveShadow = true;
    g.add(shell, capTop, paper, wains);
    g.add(box(w.len, 0.07, 0.06, mats.trim, 0, WAIN, T / 2 + 0.03));
    g.add(box(w.len, 0.16, 0.04, mats.trim, 0, 0.08, T / 2 + 0.02));
    g.add(box(w.len, 0.12, 0.1, mats.trim, 0, H - 0.06, T / 2 + 0.05));
    world.add(g);
  }

  // a timber beam across the room for the lamp to hang from, held up by a post on the open side
  world.add(shadowy(box(2 * X, 0.2, 0.2, mats.beam, 0, H - 0.1, 0)));
  world.add(shadowy(box(0.2, H, 0.2, mats.beam, X - 0.1, H / 2, 0)));
  world.add(box(0.28, 0.08, 0.28, mats.trim, X - 0.1, 0.04, 0));

  // rug under the table
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 3.2), mats.rug);
  rug.rotation.x = -Math.PI / 2;
  rug.position.y = 0.008;
  rug.receiveShadow = true;
  world.add(rug);
}

function buildTable(world, mats) {
  const g = new THREE.Group();
  const { rx, rz, top } = TABLE;
  const felt = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.04, 72), [mats.tableWood, mats.felt, mats.tableWood]);
  felt.scale.set(rx, 1, rz);
  felt.position.y = top - 0.02;
  felt.receiveShadow = true;
  const apron = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.97, 0.12, 72), mats.tableWood);
  apron.scale.set(rx + 0.16, 1, rz + 0.16);
  apron.position.y = top - 0.07;
  // the padded leather rail
  const rail = new THREE.Mesh(new THREE.TorusGeometry(1, 0.075, 14, 96), mats.leather);
  rail.rotation.x = Math.PI / 2;
  rail.scale.set(rx + 0.1, rz + 0.1, 1.15);
  rail.position.y = top + 0.01;
  // pedestal
  const column = new THREE.Mesh(lathe([[0, 0.05], [0.42, 0.05], [0.44, 0.12], [0.2, 0.2], [0.16, 0.35], [0.2, 0.5], [0.14, 0.62], [0.32, 0.66], [0, 0.7]]), mats.tableWood);
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.5, 0.06, 32), mats.tableWood);
  foot.position.y = 0.03;
  g.add(felt, apron, rail, column, foot);
  shadowy(g);
  felt.castShadow = false;
  world.add(g);
}

function buildChair(mats) {
  const g = new THREE.Group();
  const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.23, 0.06, 24), mats.leather);
  seat.position.y = 0.48;
  g.add(seat);
  for (const [x, z] of [[-0.16, -0.16], [0.16, -0.16], [-0.16, 0.16], [0.16, 0.16]]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.016, 0.46, 8), mats.chairWood);
    leg.position.set(x, 0.23, z);
    leg.rotation.set(z * 0.25, 0, -x * 0.25);
    g.add(leg);
  }
  // a bentwood back: a hoop and three spindles
  const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.02, 8, 24, Math.PI), mats.chairWood);
  hoop.position.set(0, 0.62, -0.2);
  hoop.scale.set(1, 1.6, 1);
  g.add(hoop);
  for (const x of [-0.08, 0, 0.08]) {
    const sp = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.34, 6), mats.chairWood);
    sp.position.set(x, 0.68, -0.2);
    g.add(sp);
  }
  return shadowy(g);
}

function buildChairs(world, mats) {
  // around the far side and the two ends; the near side stays open for the camera
  const seats = [
    [0, -1.55, 0], [-1.05, -1.3, 0.55], [1.05, -1.3, -0.55], [-2.08, 0.05, Math.PI / 2], [2.08, 0.05, -Math.PI / 2],
  ];
  for (const [x, z, ry] of seats) {
    const c = buildChair(mats);
    c.position.set(x, 0, z);
    c.rotation.y = ry;
    world.add(c);
  }
}

function buildLamp(world, mats) {
  // a two-shade billiard lamp on a brass bar
  const g = new THREE.Group();
  g.position.set(0, ROOM.h, 0);
  const pivot = new THREE.Group();
  g.add(pivot);
  const drop = ROOM.h - 1.98;
  for (const x of [-0.55, 0.55]) {
    const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, drop, 6), mats.brass);
    chain.position.set(x * 0.9, -drop / 2, 0);
    pivot.add(chain);
  }
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.5, 12), mats.brass);
  bar.rotation.z = Math.PI / 2;
  bar.position.y = -drop;
  pivot.add(bar);
  const profile = [[0.04, 0], [0.06, -0.03], [0.14, -0.1], [0.27, -0.2], [0.31, -0.25], [0.315, -0.27]];
  const shadeGeo = lathe(profile, 40);
  const bulbs = [];
  for (const x of [-0.52, 0.52]) {
    const outer = new THREE.Mesh(shadeGeo, mats.shade);
    const inner = new THREE.Mesh(shadeGeo, mats.shadeInner);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.06, 16), mats.brass);
    cap.position.y = 0.02;
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.05, 16, 12), mats.bulb);
    bulb.position.y = -0.12;
    const s = new THREE.Group();
    s.add(outer, inner, cap, bulb);
    s.position.set(x, -drop - 0.04, 0);
    outer.castShadow = true;
    pivot.add(s);
    bulbs.push(bulb);
  }
  world.add(g);

  const spot = new THREE.SpotLight(0xffc98a, 42, 7, 0.95, 0.55, 2);
  spot.position.set(0, ROOM.h - drop - 0.12, 0);
  spot.target.position.set(0, 0, 0);
  spot.castShadow = true;
  spot.shadow.bias = -0.0004;
  spot.shadow.normalBias = 0.02;
  spot.shadow.radius = 4;
  world.add(spot, spot.target);
  return { pivot, spot, bulbs };
}

function buildCards(mats, textures) {
  const g = new THREE.Group();
  const W = 0.09;
  const Hc = 0.126;
  const geo = new THREE.PlaneGeometry(W, Hc);
  const hand = [['A', 'S'], ['K', 'H'], ['Q', 'C'], ['J', 'D'], ['10', 'S']];
  hand.forEach(([rank, suit], i) => {
    const mat = new THREE.MeshStandardMaterial({ map: cardTexture(rank, suit), roughness: 0.55, transparent: true, alphaTest: 0.5 });
    const card = new THREE.Mesh(geo, mat);
    card.rotation.x = -Math.PI / 2;
    card.rotation.z = (i - 2) * 0.03 + (i === 3 ? -0.05 : 0);
    card.position.set((i - 2) * (W + 0.018), 0.0015 + i * 0.0002, (i % 2) * 0.006);
    card.receiveShadow = true;
    g.add(card);
  });
  // the deck, squared up beside them
  const backMat = new THREE.MeshStandardMaterial({ map: textures.cardBack, roughness: 0.6 });
  const deck = new THREE.Mesh(new THREE.BoxGeometry(W, 0.022, Hc), [mats.cardEdge, mats.cardEdge, backMat, mats.cardEdge, mats.cardEdge, mats.cardEdge]);
  deck.position.set(-3.2 * (W + 0.018), 0.011, -0.01);
  deck.rotation.y = 0.12;
  deck.castShadow = true;
  g.add(deck);
  return g;
}

function buildChips(textures, seed, stacks) {
  // stacks: [[x, z, count, colorIndex], ...]
  const g = new THREE.Group();
  const r = rng(seed);
  const geo = new THREE.CylinderGeometry(0.03, 0.03, 0.0062, 28);
  const per = textures.chips.map(() => []);
  for (const [x, z, count, ci] of stacks) {
    for (let i = 0; i < count; i++) {
      per[ci].push([x + (r() - 0.5) * 0.004, 0.0031 + i * 0.0064, z + (r() - 0.5) * 0.004, r() * TAU]);
    }
  }
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  per.forEach((list, ci) => {
    if (!list.length) return;
    const { top, side } = textures.chips[ci];
    const mats = [
      new THREE.MeshStandardMaterial({ map: side, roughness: 0.45 }),
      new THREE.MeshStandardMaterial({ map: top, roughness: 0.4 }),
      new THREE.MeshStandardMaterial({ map: top, roughness: 0.4 }),
    ];
    const inst = new THREE.InstancedMesh(geo, mats, list.length);
    list.forEach(([x, y, z, ry], i) => {
      q.setFromAxisAngle(up, ry);
      m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
      inst.setMatrixAt(i, m);
    });
    inst.castShadow = true;
    inst.receiveShadow = true;
    g.add(inst);
  });
  return g;
}

function buildGlass(mats, fill = 0.35) {
  const g = new THREE.Group();
  const glass = new THREE.Mesh(lathe([[0, 0], [0.038, 0], [0.04, 0.01], [0.042, 0.09], [0.039, 0.09], [0.037, 0.012], [0, 0.012]], 28), mats.glass);
  const liquid = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.034, 0.09 * fill, 24), mats.whiskey);
  liquid.position.y = 0.012 + (0.09 * fill) / 2;
  g.add(liquid, glass);
  glass.castShadow = true;
  return g;
}

function buildAshtray(mats) {
  const g = new THREE.Group();
  const dish = new THREE.Mesh(lathe([[0, 0], [0.07, 0], [0.085, 0.025], [0.075, 0.028], [0.06, 0.01], [0, 0.01]], 28), mats.brass);
  const cigar = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.01, 0.14, 12), mats.cigar);
  cigar.rotation.z = Math.PI / 2 - 0.12;
  cigar.position.set(0.05, 0.032, 0);
  const ember = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.006, 12), mats.ember);
  ember.rotation.z = Math.PI / 2 - 0.12;
  ember.position.set(0.12, 0.0405, 0);
  g.add(dish, cigar, ember);
  shadowy(g);
  return { group: g, ember };
}

function buildBar(world, mats, textures) {
  const Z = -ROOM.z;
  const cx = -0.7; // the back bar's centre along the wall
  const g = new THREE.Group();
  // back bar: a low cabinet, shelves, a mirror, a sign
  g.add(box(3.9, 0.95, 0.42, mats.darkWood, cx, 0.475, Z + 0.21));
  g.add(box(4.0, 0.05, 0.47, mats.trim, cx, 0.975, Z + 0.235));
  const mirror = box(3.0, 1.15, 0.02, mats.mirror, cx, 1.7, Z + 0.02);
  g.add(mirror);
  g.add(box(3.2, 0.09, 0.06, mats.gilt, cx, 2.32, Z + 0.04));
  g.add(box(3.2, 0.09, 0.06, mats.gilt, cx, 1.1, Z + 0.04));
  g.add(box(0.09, 1.3, 0.06, mats.gilt, cx - 1.55, 1.71, Z + 0.04));
  g.add(box(0.09, 1.3, 0.06, mats.gilt, cx + 1.55, 1.71, Z + 0.04));
  for (const y of [1.42, 1.88]) g.add(box(2.9, 0.035, 0.22, mats.darkWood, cx, y, Z + 0.13));
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 0.5), new THREE.MeshStandardMaterial({ map: textures.sign, roughness: 0.35, metalness: 0.4, emissive: 0xffffff, emissiveMap: textures.sign, emissiveIntensity: 0.14 }));
  sign.position.set(cx, 2.72, Z + 0.015);
  g.add(sign);

  // bottles
  const r = rng(77);
  const bottleKinds = [
    lathe([[0, 0], [0.04, 0], [0.042, 0.01], [0.042, 0.2], [0.03, 0.24], [0.014, 0.27], [0.013, 0.32], [0.016, 0.325], [0, 0.325]], 20),
    lathe([[0, 0], [0.05, 0], [0.05, 0.16], [0.03, 0.2], [0.015, 0.22], [0.015, 0.27], [0, 0.27]], 20),
    lathe([[0, 0], [0.045, 0], [0.047, 0.05], [0.04, 0.17], [0.02, 0.2], [0.012, 0.28], [0.014, 0.29], [0, 0.29]], 20),
  ];
  for (const shelfY of [1.0, 1.44, 1.9]) {
    for (let x = cx - 1.35; x <= cx + 1.35; x += 0.16 + r() * 0.1) {
      if (shelfY === 1.0 && Math.abs(x - cx) < 0.25) continue;
      const b = new THREE.Mesh(bottleKinds[Math.floor(r() * 3)], mats.bottles[Math.floor(r() * mats.bottles.length)]);
      b.position.set(x, shelfY, Z + 0.13 + (r() - 0.5) * 0.05);
      b.scale.setScalar(0.85 + r() * 0.35);
      g.add(b);
    }
  }

  // the counter, with panels and a brass foot rail
  const cz = -1.75;
  const ccx = -0.8;
  g.add(box(3.4, 1.04, 0.5, mats.darkWood, ccx, 0.52, cz));
  for (let i = 0; i < 6; i++) g.add(box(0.44, 0.68, 0.012, mats.panelInset, ccx - 1.4 + i * 0.56, 0.55, cz + 0.256));
  g.add(box(3.6, 0.06, 0.64, mats.counterTop, ccx, 1.07, cz + 0.02));
  const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 3.3, 12), mats.brass);
  rail.rotation.z = Math.PI / 2;
  rail.position.set(ccx, 0.18, cz + 0.38);
  g.add(rail);
  // two stools at the bar
  for (const x of [-0.2, 0.55]) {
    const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.06, 20), mats.leather);
    seat.position.set(x, 0.74, cz + 0.62);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.7, 10), mats.brass);
    post.position.set(x, 0.37, cz + 0.62);
    const footing = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.03, 20), mats.brass);
    footing.position.set(x, 0.015, cz + 0.62);
    g.add(seat, post, footing);
  }
  shadowy(g);
  mirror.castShadow = false;
  sign.castShadow = false;

  // things on the counter: two glasses and a decanter
  const gl1 = buildGlass(mats, 0.4);
  gl1.position.set(0.05, 1.1, cz + 0.05);
  const gl2 = buildGlass(mats, 0.2);
  gl2.position.set(0.3, 1.1, cz - 0.05);
  const dec = new THREE.Mesh(lathe([[0, 0], [0.07, 0], [0.085, 0.08], [0.06, 0.18], [0.025, 0.22], [0.025, 0.27], [0.04, 0.3], [0, 0.31]], 28), mats.glass);
  dec.position.set(0.6, 1.1, cz);
  const decLiquid = new THREE.Mesh(lathe([[0, 0.005], [0.066, 0.005], [0.08, 0.08], [0.07, 0.12], [0, 0.12]], 28), mats.whiskey);
  decLiquid.position.copy(dec.position);
  g.add(gl1, gl2, dec, decLiquid);
  world.add(g);
}

function boardTexture(text, color, dir) {
  // painted letters on a weathered board; the arrow's point is drawn by the geometry
  return canvasTexture(512, 128, (g, w, h) => {
    const r = rng(text.length * 13);
    g.fillStyle = color;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.12)' : 'rgba(255,240,210,0.06)';
      g.fillRect(r() * w, r() * h, 1 + r() * 6, 1);
    }
    g.strokeStyle = 'rgba(240,222,180,0.75)';
    g.lineWidth = 4;
    const pad = 14;
    g.beginPath();
    if (dir > 0) {
      g.moveTo(pad, pad); g.lineTo(w - 70, pad); g.lineTo(w - pad - 4, h / 2); g.lineTo(w - 70, h - pad); g.lineTo(pad, h - pad);
    } else {
      g.moveTo(w - pad, pad); g.lineTo(70, pad); g.lineTo(pad + 4, h / 2); g.lineTo(70, h - pad); g.lineTo(w - pad, h - pad);
    }
    g.closePath();
    g.stroke();
    g.fillStyle = '#f1e2bd';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `600 60px ${SERIF}`;
    g.fillText(text.toUpperCase(), w / 2 + (dir > 0 ? -18 : 18), h / 2 + 4, w - 150);
  });
}

function buildSignpost(mats) {
  // a wooden post with arrow boards and a lantern on top; returns the boards by hotspot id
  const g = new THREE.Group();
  const H = 3.6;
  const post = box(0.14, H, 0.14, mats.beam, 0, H / 2, 0);
  const foot = box(0.5, 0.12, 0.5, mats.trim, 0, 0.06, 0);
  g.add(post, foot);
  const colors = ['#6b1d1d', '#1f3f2c', '#283a5a'];
  const boards = {};
  const BW = 1.15;
  const BH = 0.26;
  SIGNS.forEach(([id, label, dir], i) => {
    const shape = new THREE.Shape();
    const x0 = -BW / 2;
    const x1 = BW / 2;
    const y0 = -BH / 2;
    const y1 = BH / 2;
    const tip = 0.16;
    if (dir > 0) {
      shape.moveTo(x0, y0); shape.lineTo(x1 - tip, y0); shape.lineTo(x1, 0); shape.lineTo(x1 - tip, y1); shape.lineTo(x0, y1);
    } else {
      shape.moveTo(x1, y0); shape.lineTo(x0 + tip, y0); shape.lineTo(x0, 0); shape.lineTo(x0 + tip, y1); shape.lineTo(x1, y1);
    }
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.04, bevelEnabled: false });
    const tex = boardTexture(label, colors[i % 3], dir);
    tex.repeat.set(1 / BW, 1 / BH);
    tex.offset.set(0.5, 0.5);
    const face = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75 });
    const mesh = new THREE.Mesh(geo, [face, mats.trim]);
    const board = new THREE.Group();
    board.add(mesh);
    mesh.position.z = -0.02;
    board.position.set(dir * (BW / 2 - 0.05), H - 0.75 - i * 0.37, 0.09);
    board.rotation.y = dir * 0.06 + (i % 2 ? 0.03 : -0.02);
    board.rotation.z = (i % 3 - 1) * 0.025;
    shadowy(board);
    boards[id] = board;
  });
  // the lantern
  const lantern = new THREE.Group();
  lantern.position.y = H;
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.18, 4), mats.blackLacquer);
  cap.position.y = 0.42;
  cap.rotation.y = Math.PI / 4;
  const glassBox = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.09, 0.3, 4, 1, true), mats.lanternGlass);
  glassBox.position.y = 0.2;
  glassBox.rotation.y = Math.PI / 4;
  const flame = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 10), mats.bulb);
  flame.position.y = 0.18;
  flame.scale.y = 1.6;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.07, 0.06, 4), mats.blackLacquer);
  base.position.y = 0.03;
  base.rotation.y = Math.PI / 4;
  lantern.add(cap, glassBox, flame, base);
  g.add(lantern);
  const light = new THREE.PointLight(0xffb060, 3.2, 6, 2);
  light.position.set(0, H + 0.2, 0);
  g.add(light);
  return { group: g, boards, light, flame };
}

function buildLedger(mats, textures) {
  const g = new THREE.Group();
  const cover = box(0.62, 0.03, 0.42, mats.leather, 0, 0.015, 0);
  const pages = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.38), new THREE.MeshStandardMaterial({ map: textures.ledger, roughness: 0.85 }));
  pages.rotation.x = -Math.PI / 2;
  pages.position.y = 0.032;
  // a little curve at the spine
  const spine = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.38, 8), new THREE.MeshStandardMaterial({ color: 0xcfc0a0, roughness: 0.9 }));
  spine.rotation.x = Math.PI / 2;
  spine.position.y = 0.034;
  // an ink pot and a pen
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.06, 16), mats.glassDark);
  pot.position.set(0.4, 0.03, -0.08);
  const pen = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.003, 0.2, 8), mats.blackLacquer);
  pen.rotation.set(0, 0.5, Math.PI / 2 - 0.08);
  pen.position.set(0.18, 0.045, 0.1);
  g.add(cover, pages, spine, pot, pen);
  return shadowy(g);
}

function buildPortrait(mats, texture) {
  const g = new THREE.Group();
  const W = 0.72;
  const Hh = 0.9;
  const picture = new THREE.Mesh(
    new THREE.PlaneGeometry(W, Hh),
    new THREE.MeshStandardMaterial({ map: texture, color: texture ? 0xffffff : 0x6d5a40, roughness: 0.6 }),
  );
  picture.position.z = 0.03;
  g.add(picture);
  // a carved gilt frame: four bevelled bars and a mat
  const mat = box(W + 0.1, Hh + 0.1, 0.02, mats.mat, 0, 0, 0.015);
  g.add(mat);
  const t = 0.1;
  g.add(box(W + 0.1 + 2 * t, t, 0.06, mats.gilt, 0, (Hh + 0.1) / 2 + t / 2, 0.03));
  g.add(box(W + 0.1 + 2 * t, t, 0.06, mats.gilt, 0, -(Hh + 0.1) / 2 - t / 2, 0.03));
  g.add(box(t, Hh + 0.1, 0.06, mats.gilt, (W + 0.1) / 2 + t / 2, 0, 0.03));
  g.add(box(t, Hh + 0.1, 0.06, mats.gilt, -(W + 0.1) / 2 - t / 2, 0, 0.03));
  // a brass picture light above it
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.18, 8), mats.brass);
  arm.rotation.x = Math.PI / 2;
  arm.position.set(0, (Hh + 0.1) / 2 + t + 0.08, 0.09);
  const hood = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.42, 16, 1, false, 0, Math.PI), mats.brass);
  hood.rotation.z = Math.PI / 2;
  hood.position.set(0, (Hh + 0.1) / 2 + t + 0.07, 0.18);
  g.add(arm, hood);
  return shadowy(g, true, true);
}

function buildTelephone(mats) {
  // a candlestick telephone on a small round side table
  const g = new THREE.Group();
  const tableTop = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.04, 28), mats.tableWood);
  tableTop.position.y = 0.72;
  const stem = new THREE.Mesh(lathe([[0, 0], [0.22, 0], [0.22, 0.04], [0.06, 0.08], [0.04, 0.4], [0.08, 0.66], [0, 0.7]], 20), mats.tableWood);
  g.add(tableTop, stem);
  const phone = new THREE.Group();
  phone.position.y = 0.74;
  const base = new THREE.Mesh(lathe([[0, 0], [0.075, 0], [0.075, 0.015], [0.05, 0.035], [0.016, 0.05], [0, 0.05]], 24), mats.blackLacquer);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.26, 12), mats.blackLacquer);
  shaft.position.y = 0.17;
  const head = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.02, 0.04, 16), mats.blackLacquer);
  head.position.y = 0.31;
  const mouth = new THREE.Mesh(lathe([[0.01, 0], [0.018, 0.02], [0.035, 0.05], [0.036, 0.055], [0, 0.055]], 20), mats.blackLacquer);
  mouth.rotation.x = Math.PI / 2 - 0.3;
  mouth.position.set(0, 0.32, 0.02);
  const hook = new THREE.Mesh(new THREE.TorusGeometry(0.02, 0.004, 6, 12, Math.PI), mats.brass);
  hook.position.set(-0.03, 0.27, 0);
  hook.rotation.y = Math.PI / 2;
  const receiver = new THREE.Mesh(lathe([[0, 0], [0.026, 0], [0.026, 0.01], [0.012, 0.03], [0.01, 0.1], [0, 0.1]], 16), mats.blackLacquer);
  receiver.position.set(-0.045, 0.17, 0);
  receiver.rotation.z = 0.04;
  // a brass dial plate on the shaft, for the gleam
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.0175, 0.0175, 0.02, 12), mats.brass);
  band.position.y = 0.06;
  phone.add(base, shaft, head, mouth, hook, receiver, band);
  g.add(phone);
  return shadowy(g);
}

function buildNewspaper(mats, textures) {
  const g = new THREE.Group();
  const paper = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.41), new THREE.MeshStandardMaterial({ map: textures.newspaper, roughness: 0.9, side: THREE.DoubleSide }));
  paper.rotation.x = -Math.PI / 2;
  paper.rotation.z = 0.35;
  paper.position.y = 0.006;
  const under = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.41), new THREE.MeshStandardMaterial({ color: 0xcfc5ab, roughness: 0.9 }));
  under.rotation.x = -Math.PI / 2;
  under.rotation.z = 0.28;
  under.position.y = 0.002;
  g.add(under, paper);
  return shadowy(g, true, true);
}

function buildDoor(mats) {
  // a panelled door with a frosted transom, on the right wall
  const g = new THREE.Group();
  const W = 1.0;
  const H = 2.2;
  g.add(box(W, H, 0.05, mats.darkWood, 0, H / 2, 0.03));
  for (const [y, h] of [[0.55, 0.7], [1.5, 0.95]]) {
    for (const x of [-0.22, 0.22]) g.add(box(0.34, h, 0.02, mats.panelInset, x, y, 0.065));
  }
  g.add(box(W + 0.2, 0.1, 0.08, mats.trim, 0, H + 0.05, 0.04));
  g.add(box(0.1, H, 0.08, mats.trim, -W / 2 - 0.05, H / 2, 0.04));
  g.add(box(0.1, H, 0.08, mats.trim, W / 2 + 0.05, H / 2, 0.04));
  const transom = new THREE.Mesh(new THREE.PlaneGeometry(W, 0.34), mats.transom);
  transom.position.set(0, H + 0.28, 0.02);
  g.add(transom);
  g.add(box(W + 0.2, 0.08, 0.08, mats.trim, 0, H + 0.49, 0.04));
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.035, 16, 12), mats.brass);
  knob.position.set(0.36, 1.02, 0.1);
  g.add(knob);
  return shadowy(g, true, true);
}

function buildSconce(mats) {
  const g = new THREE.Group();
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.02, 16), mats.brass);
  plate.rotation.x = Math.PI / 2;
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.14, 8), mats.brass);
  arm.rotation.x = Math.PI / 2;
  arm.position.z = 0.07;
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.02, 0.04, 12), mats.brass);
  cup.position.set(0, 0.02, 0.14);
  const globe = new THREE.Mesh(new THREE.SphereGeometry(0.065, 20, 14), mats.globe);
  globe.position.set(0, 0.09, 0.14);
  g.add(plate, arm, cup, globe);
  return g;
}

function groundTexture() {
  return canvasTexture(1024, 1024, (g, w, h) => {
    const grad = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    grad.addColorStop(0, '#4a2e1c');
    grad.addColorStop(0.22, '#2a190f');
    grad.addColorStop(0.5, '#120a06');
    grad.addColorStop(1, '#0b0705');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    const r = rng(55);
    for (let i = 0; i < 30000; i++) {
      g.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.12)' : 'rgba(255,220,180,0.025)';
      g.fillRect(r() * w, r() * h, 2, 2);
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Particles: dust in the lamp light and smoke off the cigar
// ---------------------------------------------------------------------------------------------
function softDot() {
  return canvasTexture(64, 64, (g, w) => {
    const grad = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.35)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, w, w);
  }, { srgb: false });
}

function buildDust(count) {
  const r = rng(101);
  const pos = new Float32Array(count * 3);
  const seeds = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const a = r() * TAU;
    const rad = Math.sqrt(r()) * 1.1;
    pos[i * 3] = Math.cos(a) * rad * 1.3;
    pos[i * 3 + 1] = 0.85 + r() * 1.0;
    pos[i * 3 + 2] = Math.sin(a) * rad * 0.8;
    seeds[i] = r() * 100;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({
    size: 0.012, map: softDot(), color: 0xffdcae, transparent: true, opacity: 0.55,
    depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(geo, mat);
  pts.userData = { base: pos.slice(), seeds };
  return pts;
}

function buildSmoke(texture) {
  const puffs = [];
  const g = new THREE.Group();
  for (let i = 0; i < 14; i++) {
    const m = new THREE.SpriteMaterial({ map: texture, color: 0xcfc4b8, transparent: true, opacity: 0, depthWrite: false });
    const s = new THREE.Sprite(m);
    s.userData.t = i / 14;
    g.add(s);
    puffs.push(s);
  }
  return { group: g, puffs };
}

// ---------------------------------------------------------------------------------------------
// Mount
// ---------------------------------------------------------------------------------------------
export async function mountLounge(canvas, opts = {}) {
  const { reducedMotion = false, portraitSrc, onHover = () => {}, onSelect = () => {}, onFrame = () => {}, onProgress = () => {} } = opts;
  // let the loading screen breathe between the slow steps
  const progress = async (v) => { onProgress(v); await new Promise((r) => setTimeout(r, 0)); };
  const small = Math.min(window.innerWidth, window.innerHeight) < 600;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1.5 : 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.3;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0705);
  const fog = new THREE.FogExp2(0x0b0705, 0.026);
  scene.fog = fog;
  const world = new THREE.Group();
  scene.add(world);

  const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 60);
  await progress(0.05);

  // fonts for the card faces, the sign and the paper
  try {
    await Promise.all([
      document.fonts.load(`600 52px ${SERIF}`),
      document.fonts.load(`italic 500 112px ${SERIF}`),
    ]);
  } catch { /* the fallback serif is fine */ }

  const chipColors = ['#9b2626', '#1d1a18', '#e6dac0', '#27477f', '#2c6340'];
  const textures = {
    cardBack: cardBackTexture(),
    sign: signTexture(),
    ledger: ledgerTexture(),
    newspaper: newspaperTexture(),
    chips: chipColors.map(chipTextures),
    dot: softDot(),
  };
  await progress(0.3);
  const portrait = await loadPortrait(portraitSrc);
  await progress(0.4);

  const std = (o) => new THREE.MeshStandardMaterial(o);
  const mats = {
    floor: std({ map: floorTexture(), roughness: 0.55, metalness: 0 }),
    plinth: std({ map: darkWoodTexture(4, [3, 1]), roughness: 0.5, color: 0x9a7058 }),
    exterior: std({ map: darkWoodTexture(9, [4, 2]), roughness: 0.7, color: 0x6a5040 }),
    ground: std({ map: groundTexture(), roughness: 1 }),
    lanternGlass: std({ color: 0xffd9a0, emissive: 0xffa040, emissiveIntensity: 0.9, transparent: true, opacity: 0.6, side: THREE.DoubleSide, depthWrite: false }),
    beam: std({ map: darkWoodTexture(6), roughness: 0.75 }),
    wallpaper: std({ map: wallpaperTexture(), roughness: 0.85 }),
    wainscot: std({ map: panelTexture(), roughness: 0.6 }),
    trim: std({ map: darkWoodTexture(8), roughness: 0.5 }),
    rug: std({ map: rugTexture(), roughness: 0.95 }),
    felt: std({ map: feltTexture(), roughness: 0.95 }),
    tableWood: std({ map: darkWoodTexture(12), roughness: 0.35, color: 0xb07a50 }),
    chairWood: std({ map: darkWoodTexture(13), roughness: 0.45, color: 0xa06a40 }),
    darkWood: std({ map: darkWoodTexture(14), roughness: 0.4 }),
    panelInset: std({ map: darkWoodTexture(15), roughness: 0.45, color: 0xc08a60 }),
    counterTop: std({ map: darkWoodTexture(16), roughness: 0.18, color: 0x9a6a48 }),
    leather: std({ color: 0x3a1410, roughness: 0.42 }),
    brass: std({ color: 0xc9a045, metalness: 1, roughness: 0.3 }),
    gilt: std({ color: 0xb8903e, metalness: 0.9, roughness: 0.38 }),
    mat: std({ color: 0x1c140e, roughness: 0.9 }),
    mirror: std({ color: 0x5a5048, metalness: 1, roughness: 0.08 }),
    shade: std({ color: 0x1d5a34, roughness: 0.25, emissive: 0x0b2a16, emissiveIntensity: 0.6, side: THREE.BackSide }),
    shadeInner: std({ color: 0xf0e2c4, emissive: 0xffd9a0, emissiveIntensity: 0.8, side: THREE.FrontSide }),
    bulb: new THREE.MeshBasicMaterial({ color: 0xfff1d6 }),
    globe: std({ color: 0xffe9c8, emissive: 0xffc27a, emissiveIntensity: 2.2, roughness: 0.4 }),
    transom: std({ color: 0xd8c7a0, emissive: 0x6a4a22, emissiveIntensity: 0.5, roughness: 0.6 }),
    glass: std({ color: 0xffffff, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.22, depthWrite: false }),
    glassDark: std({ color: 0x101820, roughness: 0.1 }),
    whiskey: std({ color: 0x8a4a14, roughness: 0.1, emissive: 0x3a1a04, emissiveIntensity: 0.6, transparent: true, opacity: 0.85 }),
    cigar: std({ color: 0x5a3418, roughness: 0.8 }),
    ember: new THREE.MeshBasicMaterial({ color: 0xff6a20 }),
    blackLacquer: std({ color: 0x0c0c0c, roughness: 0.22, metalness: 0.2 }),
    cardEdge: std({ color: 0xe8dcc2, roughness: 0.7 }),
    bottles: [0x6a3410, 0x1f4426, 0x8a6a2a, 0x3a1a10, 0xb08040].map((c) => std({
      color: c, roughness: 0.12, transparent: true, opacity: 0.88, emissive: c, emissiveIntensity: 0.35,
    })),
  };

  buildRoom(world, mats);
  buildTable(world, mats);
  buildChairs(world, mats);
  const lamp = buildLamp(world, mats);
  buildBar(world, mats, textures);
  await progress(0.6);

  // ---- hotspots: each id can have several pieces (the object itself and its board on the signpost)
  const hotspots = new Map(); // id -> { proxies, mats, glow }
  function addHotspot(id, group, proxySize, proxyOffset = [0, 0, 0], parent = world) {
    parent.add(group);
    const proxy = new THREE.Mesh(new THREE.BoxGeometry(...proxySize), new THREE.MeshBasicMaterial({ visible: false }));
    proxy.position.set(...proxyOffset);
    proxy.userData.hotspot = id;
    group.add(proxy);
    // own copies of the materials, so a hover glow stays on this object
    const h = hotspots.get(id) || { proxies: [], mats: [], glow: 0 };
    h.proxies.push(proxy);
    group.traverse((o) => {
      if (!o.isMesh || o === proxy) return;
      const list = Array.isArray(o.material) ? o.material : [o.material];
      const copies = list.map((m) => {
        if (!m.isMeshStandardMaterial) return m;
        const c = m.clone();
        c.userData.baseEmissive = c.emissive.clone();
        c.userData.baseIntensity = c.emissiveIntensity;
        h.mats.push(c);
        return c;
      });
      o.material = Array.isArray(o.material) ? copies : copies[0];
    });
    hotspots.set(id, h);
  }

  const cards = buildCards(mats, textures);
  cards.position.set(-0.05, TABLE.top, -0.1);
  addHotspot('work', cards, [0.75, 0.12, 0.22], [-0.05, 0.05, 0]);

  const pot = buildChips(textures, 3, [
    [0, 0, 14, 0], [0.065, 0.01, 9, 1], [0.03, 0.06, 18, 2], [-0.04, 0.055, 6, 3], [0.1, 0.065, 11, 4], [-0.03, -0.055, 8, 2],
  ]);
  pot.position.set(0.62, TABLE.top, 0.12);
  addHotspot('oss', pot, [0.26, 0.2, 0.22], [0.03, 0.08, 0.01]);

  // a couple of player stacks and props, for company
  const stacks = buildChips(textures, 5, [[0, 0, 10, 1], [0.065, 0, 6, 0], [0.03, 0.06, 12, 2]]);
  stacks.position.set(-0.9, TABLE.top, -0.42);
  world.add(stacks);
  const stacks2 = buildChips(textures, 6, [[0, 0, 7, 3], [0.065, 0.01, 13, 4]]);
  stacks2.position.set(0.95, TABLE.top, -0.4);
  world.add(stacks2);
  const glass = buildGlass(mats, 0.35);
  glass.position.set(-0.98, TABLE.top, 0.3);
  world.add(glass);
  const ash = buildAshtray(mats);
  ash.group.position.set(0.95, TABLE.top, 0.42);
  ash.group.rotation.y = 0.6;
  world.add(ash.group);

  const portraitGroup = buildPortrait(mats, portrait);
  portraitGroup.position.set(-ROOM.x + 0.004, 1.75, -0.4);
  portraitGroup.rotation.y = Math.PI / 2;
  addHotspot('about', portraitGroup, [1.0, 1.25, 0.2], [0, 0, 0.08]);

  const ledger = buildLedger(mats, textures);
  ledger.position.set(-1.2, 1.1, -1.75);
  ledger.rotation.y = 0.06;
  addHotspot('experience', ledger, [0.7, 0.12, 0.5], [0, 0.05, 0]);

  const paper = buildNewspaper(mats, textures);
  paper.position.set(-2.08, 0.512, 0.05);
  paper.rotation.y = -0.4;
  addHotspot('resume', paper, [0.42, 0.08, 0.48], [0, 0.03, 0]);

  const phone = buildTelephone(mats);
  phone.position.set(-2.72, 0, 1.75);
  addHotspot('contact', phone, [0.5, 0.5, 0.5], [0, 0.95, 0]);

  const door = buildDoor(mats);
  door.position.set(2.3, 0, -ROOM.z + 0.03);
  addHotspot('exit', door, [1.2, 2.8, 0.2], [0, 1.4, 0.08]);

  const signpost = buildSignpost(mats);
  signpost.group.position.set(...SIGNPOST);
  signpost.group.rotation.y = 0.62; // square to the wide view
  world.add(signpost.group);
  for (const [id, board] of Object.entries(signpost.boards)) addHotspot(id, board, [1.2, 0.3, 0.12], [0, 0, 0], signpost.group);

  // ---- other light
  scene.add(new THREE.HemisphereLight(0x9a7a5a, 0x1a100a, 0.75));
  // a soft key from the front, so the outside of the diorama reads against the dark
  const key = new THREE.DirectionalLight(0xffd7a8, 0.35);
  key.position.set(6, 9, 8);
  world.add(key);
  const sconceLights = [];
  const sconceSpots = [
    [-2.45, 1.95, -ROOM.z + 0.005, 0], [1.05, 1.95, -ROOM.z + 0.005, 0],
    [-ROOM.x + 0.005, 1.95, -1.6, Math.PI / 2], [-ROOM.x + 0.005, 1.95, 0.95, Math.PI / 2],
  ];
  for (const [x, y, z, ry] of sconceSpots) {
    const sc = buildSconce(mats);
    sc.position.set(x, y, z);
    sc.rotation.y = ry;
    world.add(sc);
    const pl = new THREE.PointLight(0xffb36a, 1.6, 4.5, 2);
    const off = new THREE.Vector3(0, 0.09, 0.22).applyAxisAngle(new THREE.Vector3(0, 1, 0), ry);
    pl.position.set(x + off.x, y + off.y, z + off.z);
    world.add(pl);
    sconceLights.push(pl);
  }
  // the picture light, the bar's back light, and lights over the counter and the telephone
  const pic = new THREE.SpotLight(0xffd29a, 6, 3, 0.7, 0.6, 2);
  pic.position.set(-ROOM.x + 0.3, 2.4, -0.4);
  pic.target.position.set(-ROOM.x, 1.7, -0.4);
  world.add(pic, pic.target);
  const barGlow = new THREE.PointLight(0xffa860, 2.4, 3.5, 2);
  barGlow.position.set(-0.7, 1.25, -ROOM.z + 0.55);
  world.add(barGlow);
  const counterLight = new THREE.SpotLight(0xffc888, 8, 4, 0.6, 0.7, 2);
  counterLight.position.set(-1.0, ROOM.h - 0.25, -1.2);
  counterLight.target.position.set(-1.1, 1.1, -1.75);
  world.add(counterLight, counterLight.target);
  const phoneLight = new THREE.SpotLight(0xffc888, 12, 3.5, 0.5, 0.7, 2);
  phoneLight.position.set(-2.2, ROOM.h - 0.3, 1.6);
  phoneLight.target.position.set(-2.72, 0.8, 1.75);
  world.add(phoneLight, phoneLight.target);

  // ---- reflections: a blurred capture of the room itself, taken from above the table
  const pmrem = new THREE.PMREMGenerator(renderer);
  world.position.y = -1.5;
  scene.fog = null;
  const envRT = pmrem.fromScene(scene, 0.04, 0.1, 30);
  world.position.y = 0;
  scene.fog = fog;
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.55;
  pmrem.dispose();
  await progress(0.85);

  // ---- particles
  const dust = buildDust(reducedMotion ? 120 : 260);
  world.add(dust);
  const smoke = buildSmoke(textures.dot);
  const emberWorld = new THREE.Vector3();
  ash.group.updateMatrixWorld(true);
  ash.ember.getWorldPosition(emberWorld);
  world.add(smoke.group);

  // ---- camera: an orbit around the diorama in the wide view, a flight to each close view
  const home = new THREE.Vector3(...HOME.target);
  const homeDir = new THREE.Vector3(...HOME.dir).normalize();
  const orbit = {
    theta: Math.atan2(homeDir.x, homeDir.z), phi: Math.acos(homeDir.y), r: HOME.radius,
    tTheta: 0, tPhi: 0, tR: 0, theta0: 0, phi0: 0,
  };
  orbit.tTheta = orbit.theta0 = orbit.theta;
  orbit.tPhi = orbit.phi0 = orbit.phi;
  orbit.tR = orbit.r;
  const LIMIT = { theta: 0.75, phiMin: 0.75, phiMax: 1.32, rMin: 6.5, rMax: 15 };

  const tmpTarget = new THREE.Vector3();
  const view = { pos: new THREE.Vector3(), target: home.clone() };
  let flight = null; // { fromPos, fromTarget, toPos, toTarget, t, dur }
  let focused = null;
  let idle = 0;
  const pointer = { x: 0, y: 0, sx: 0, sy: 0, inside: false };
  const inset = { x: 0, y: 0, cx: 0, cy: 0 };

  function orbitRadius() {
    // narrow screens need to stand further back to fit the plinth and the signpost
    return orbit.r * lerp(1, 1.3, narrowness());
  }
  function narrowness() {
    return camera.aspect < 1 ? clamp((1 - camera.aspect) / 0.5, 0, 1) : 0;
  }
  function homeTarget(out = new THREE.Vector3()) {
    // on a tall screen, aim further left and higher so the signpost is in and the plinth sits mid-screen
    // (sideways along the view, not along the room's axes)
    const k = narrowness();
    const side = 1.75 * k;
    return out.set(home.x - side * Math.cos(orbit.theta), home.y + k * 0.5, home.z + side * Math.sin(orbit.theta));
  }
  function orbitPos(out) {
    const r = orbitRadius();
    const c = homeTarget(tmpTarget);
    return out.set(
      c.x + r * Math.sin(orbit.phi) * Math.sin(orbit.theta),
      c.y + r * Math.cos(orbit.phi),
      c.z + r * Math.sin(orbit.phi) * Math.cos(orbit.theta),
    );
  }
  orbitPos(view.pos);
  homeTarget(view.target);

  function flyTo(pos, target) {
    if (reducedMotion) {
      view.pos.copy(pos);
      view.target.copy(target);
      flight = null;
      return;
    }
    const dist = view.pos.distanceTo(pos);
    flight = { fromPos: view.pos.clone(), fromTarget: view.target.clone(), toPos: pos, toTarget: target, t: 0, dur: clamp(0.9 + dist * 0.12, 1.0, 2.0) };
  }

  function focus(id) {
    const v = VIEWS[id];
    if (!v) return;
    focused = id;
    const pos = new THREE.Vector3(...v.pos);
    const target = new THREE.Vector3(...v.target);
    if (camera.aspect < 1.2) {
      pos.sub(target).multiplyScalar(1.15).add(target);
    }
    flyTo(pos, target);
  }

  function unfocus() {
    focused = null;
    flyTo(orbitPos(new THREE.Vector3()), homeTarget());
  }

  function setInset(x, y) {
    inset.x = x;
    inset.y = y;
  }

  // ---- sizing
  let W = 1;
  let Hh = 1;
  function resize() {
    W = canvas.clientWidth || window.innerWidth;
    Hh = canvas.clientHeight || window.innerHeight;
    renderer.setSize(W, Hh, false);
    camera.aspect = W / Hh;
    // a wider lens on tall screens, or the plinth and the signpost cannot both fit across
    camera.fov = lerp(38, 60, narrowness());
    camera.updateProjectionMatrix();
    if (!focused && !flight) {
      orbitPos(view.pos);
      homeTarget(view.target);
    }
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();
  lamp.spot.shadow.mapSize.set(2048, 2048);

  // ---- picking
  const raycaster = new THREE.Raycaster();
  const proxies = [...hotspots.values()].flatMap((h) => h.proxies);
  let hovered = null;
  function pick(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hit = raycaster.intersectObjects(proxies, false)[0];
    return hit ? hit.object.userData.hotspot : null;
  }
  function setHovered(id) {
    if (id === hovered) return;
    hovered = id;
    canvas.style.cursor = id ? 'pointer' : '';
    onHover(id);
  }
  let down = null;
  const onMove = (e) => {
    pointer.inside = true;
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = (e.clientY / window.innerHeight) * 2 - 1;
    if (down && !focused) {
      // drag to turn the diorama, within limits
      const dx = e.clientX - down.lx;
      const dy = e.clientY - down.ly;
      down.lx = e.clientX;
      down.ly = e.clientY;
      orbit.tTheta = clamp(orbit.tTheta - dx * 0.005, orbit.theta0 - LIMIT.theta, orbit.theta0 + LIMIT.theta);
      orbit.tPhi = clamp(orbit.tPhi - dy * 0.004, LIMIT.phiMin, LIMIT.phiMax);
      idle = 0;
    }
    if (e.pointerType === 'mouse' && !down) setHovered(pick(e.clientX, e.clientY));
  };
  const onDown = (e) => {
    down = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY };
    canvas.setPointerCapture?.(e.pointerId);
  };
  const onUp = (e) => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    down = null;
    if (moved > 8) return;
    const id = pick(e.clientX, e.clientY);
    if (id) onSelect(id);
    else if (focused) onSelect(null);
  };
  const onLeave = () => { pointer.inside = false; setHovered(null); };
  const onWheel = (e) => {
    if (focused) return;
    e.preventDefault();
    orbit.tR = clamp(orbit.tR * Math.exp(e.deltaY * 0.001), LIMIT.rMin, LIMIT.rMax);
    idle = 0;
  };
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  // the page can light an object up too, when its label is hovered or focused
  let labelHot = null;
  function highlight(id) { labelHot = id; }

  // ---- loop
  const clock = new THREE.Clock();
  const tmp = new THREE.Vector3();
  const anchors = new Map([...hotspots.keys()].map((id) => [id, new THREE.Vector3(...VIEWS[id].anchor)]));
  const positions = {};
  let raf = 0;
  let running = true;
  let elapsed = 0;

  function frame() {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.05);
    elapsed += dt;
    const t = elapsed;

    // camera: a flight, a held close view, or the orbit with a slow idle drift
    idle += dt;
    if (!focused) {
      const drift = reducedMotion || idle < 4 ? 0 : Math.sin((idle - 4) * 0.12) * 0.22;
      orbit.theta = damp(orbit.theta, orbit.tTheta + drift, 4, dt);
      orbit.phi = damp(orbit.phi, orbit.tPhi, 4, dt);
      orbit.r = damp(orbit.r, orbit.tR, 4, dt);
    }
    if (flight) {
      flight.t = Math.min(1, flight.t + dt / flight.dur);
      const k = easeInOut(flight.t);
      if (!focused) { orbitPos(flight.toPos); homeTarget(flight.toTarget); } // the orbit can move while we fly back to it
      view.pos.lerpVectors(flight.fromPos, flight.toPos, k);
      view.pos.y += Math.sin(k * Math.PI) * 0.35;
      view.target.lerpVectors(flight.fromTarget, flight.toTarget, k);
      if (flight.t >= 1) flight = null;
    } else if (!focused) {
      orbitPos(view.pos);
      homeTarget(view.target);
    }
    // a little parallax from the pointer when close up
    const par = reducedMotion || !focused ? 0 : 0.06;
    pointer.sx = damp(pointer.sx, pointer.inside ? pointer.x : 0, 3, dt);
    pointer.sy = damp(pointer.sy, pointer.inside ? pointer.y : 0, 3, dt);
    camera.position.copy(view.pos);
    tmp.subVectors(view.target, view.pos).normalize();
    const right = new THREE.Vector3().crossVectors(tmp, camera.up).normalize();
    camera.position.addScaledVector(right, pointer.sx * par);
    camera.position.y += -pointer.sy * par * 0.4;
    camera.lookAt(view.target);

    // slide the picture over for the panel
    inset.cx = reducedMotion ? inset.x : damp(inset.cx, inset.x, 6, dt);
    inset.cy = reducedMotion ? inset.y : damp(inset.cy, inset.y, 6, dt);
    if (Math.abs(inset.cx) > 0.5 || Math.abs(inset.cy) > 0.5) camera.setViewOffset(W, Hh, inset.cx, inset.cy, W, Hh);
    else camera.clearViewOffset();

    if (!reducedMotion) {
      // the lamp sways on its chains; the light and its shadows sway with it
      const sway = Math.sin(t * 0.7) * 0.012 + Math.sin(t * 1.3) * 0.005;
      lamp.pivot.rotation.z = sway;
      lamp.pivot.rotation.x = Math.sin(t * 0.55 + 1) * 0.008;
      lamp.spot.position.x = Math.sin(sway) * 1.7;
      // sconces breathe a little, like old filaments
      sconceLights.forEach((p, i) => { p.intensity = 1.6 + Math.sin(t * 3.1 + i * 1.7) * 0.06 + Math.sin(t * 7.3 + i) * 0.04; });
      signpost.light.intensity = 3.2 + Math.sin(t * 5.3) * 0.25 + Math.sin(t * 11.7) * 0.15;
      // the ember glows and fades
      ash.ember.material.color.setRGB(0.85, 0.22 + Math.sin(t * 2.2) * 0.06, 0.06);

      // dust drifts in the lamp light
      const arr = dust.geometry.attributes.position.array;
      const { base, seeds } = dust.userData;
      for (let i = 0; i < seeds.length; i++) {
        const s = seeds[i];
        arr[i * 3] = base[i * 3] + Math.sin(t * 0.13 + s) * 0.12;
        arr[i * 3 + 1] = base[i * 3 + 1] + Math.sin(t * 0.09 + s * 1.7) * 0.15;
        arr[i * 3 + 2] = base[i * 3 + 2] + Math.cos(t * 0.11 + s * 0.6) * 0.1;
      }
      dust.geometry.attributes.position.needsUpdate = true;

      // smoke rises off the cigar, spreads and fades
      for (const p of smoke.puffs) {
        p.userData.t = (p.userData.t + dt / 6) % 1;
        const k = p.userData.t;
        p.position.set(
          emberWorld.x + Math.sin(k * 9 + p.id) * 0.05 * k + k * 0.08,
          emberWorld.y + 0.01 + k * 0.9,
          emberWorld.z + Math.cos(k * 7 + p.id) * 0.04 * k,
        );
        const sz = 0.03 + k * 0.32;
        p.scale.set(sz, sz, sz);
        p.material.opacity = Math.sin(Math.PI * Math.min(1, k * 1.4)) * 0.16 * (1 - k);
      }
    }

    // hover glow
    for (const [id, h] of hotspots) {
      const want = id === hovered || id === labelHot ? 1 : 0;
      h.glow = reducedMotion ? want : damp(h.glow, want, 10, dt);
      for (const m of h.mats) {
        m.emissive.copy(m.userData.baseEmissive).lerp(new THREE.Color(0xffb766), h.glow * 0.5);
        m.emissiveIntensity = m.userData.baseIntensity + h.glow * 0.35;
      }
    }

    renderer.render(scene, camera);

    // tell the page where the labels go
    for (const [id, a] of anchors) {
      tmp.copy(a).project(camera);
      const visible = tmp.z < 1 && tmp.x > -1.1 && tmp.x < 1.1 && tmp.y > -1.1 && tmp.y < 1.1;
      positions[id] = { x: (tmp.x * 0.5 + 0.5) * W, y: (-tmp.y * 0.5 + 0.5) * Hh, visible };
    }
    onFrame(positions);
  }

  const onVisibility = () => {
    if (document.hidden && running) {
      cancelAnimationFrame(raf);
      running = false;
    } else if (!document.hidden && !running) {
      running = true;
      clock.getDelta();
      frame();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  // compile everything once before the first frame shows
  renderer.compile(scene, camera);
  await progress(1);
  frame();

  return {
    ids: [...hotspots.keys()],
    focus,
    unfocus,
    setInset,
    highlight,
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
      envRT.dispose();
      renderer.dispose();
    },
  };
}
