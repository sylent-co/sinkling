// Lay text out on paper with a handwriting pack and paint it with real ink.

const FB = { // stand-ins for letters the pack doesn't have
  U: { src: 'u', sx: 1.4, sy: 1.5 }, V: { src: 'v', sx: 1.3, sy: 1.4 }, W: { src: 'w', sx: 1.3, sy: 1.4 },
  C: { src: 'c', sx: 1.3, sy: 1.4 }, O: { src: 'o', sx: 1.3, sy: 1.4 }, S: { src: 's', sx: 1.3, sy: 1.4 }, X: { src: 'x', sx: 1.3, sy: 1.4 }, Z: { src: 'z', sx: 1.3, sy: 1.4 },
  c: { src: 'C', sx: .75, sy: .72 }, o: { src: 'O', sx: .75, sy: .72 }, s: { src: 'S', sx: .75, sy: .72 }, x: { src: 'X', sx: .75, sy: .72 }, z: { src: 'Z', sx: .75, sy: .72 },
  '0': { src: 'O', sx: .9, sy: 1 }, '-': { src: 'l', sx: 1, sy: .42, rot: 90, mid: 1, dy: -.5 }, '_': { src: 'l', sx: 1, sy: .6, rot: 90, mid: 1, dy: .05 },
};
export const fallbackFor = c => FB[c];

function hash(s) { let h = 2166136261; for (const ch of s) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
export function rngFrom(seed) { let a = seed >>> 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
export function indexPack(pack) { const by = {}; for (const g of pack.glyphs) (by[g.c] || (by[g.c] = [])).push(g); return by; }

// A writer keeps track of which copy of each letter was used last, so repeats rotate.
// X = target x-height in output pixels. prefer(g) → true for copies to use first.
export function makeWriter(pack, X, seed, loose = 1, prefer = null) {
  const by = indexPack(pack), k = X / pack.xh, R = rngFrom(seed), cnt = new Map(), last = {}, j = loose;
  const pick = (c, sq) => {
    let list = by[c], fb = null;
    if (!list) { const f = FB[c]; if (f && by[f.src]) { list = by[f.src]; fb = f; } else return null; }
    if (prefer) { const pr = list.filter(g => prefer(g) && !cnt.get(g)); if (pr.length) list = pr; }
    let min = Infinity; for (const g of list) min = Math.min(min, cnt.get(g) || 0);
    let pool = list.filter(g => (cnt.get(g) || 0) === min && g !== last[c]); if (!pool.length) pool = list.filter(g => g !== last[c]); if (!pool.length) pool = list;
    let g = pool[Math.floor(R() * pool.length)];
    if (sq > 0 && pool.length > 1) { const h = pool[Math.floor(R() * pool.length)]; if (h.r - h.l < g.r - g.l) g = h; }
    cnt.set(g, (cnt.get(g) || 0) + 1); last[c] = g; return { g, fb };
  };
  const word = (w, sq = 0) => {
    const items = [], missing = []; let x = 0, end = 0; const q = 1 - .1 * sq;
    for (const c of w) {
      const p = pick(c, sq); if (!p) { missing.push(c); x += .8 * X; end = x; continue; }
      const { g, fb } = p, f = fb || {};
      const sx = (f.sx || 1) * k * q * (1 + (R() - .5) * .05 * j), sy = (f.sy || 1) * k * (1 + (R() - .5) * .05 * j);
      const inkW = f.rot ? (g.bt - g.t) * sy : (g.r - g.l) * sx;
      if (',.;:'.includes(c)) x -= (.05 + .1 * sq) * X;
      items.push({ g, x, sx, sy, inkW, rot: (f.rot || 0) * Math.PI / 180 + (R() - .5) * .045 * j, mid: f.mid, dy: ((f.dy || 0) + (R() - .5) * .065 * j) * X, a: .9 + R() * .1 });
      end = x + inkW; x = end + ((.28 - .14 * sq) + R() * (.22 - .08 * sq)) * X;
    }
    return { items, width: end, missing };
  };
  return { word, space: () => (1.35 + R() * .5) * X * (.85 + .15 * j), R };
}

export function layout(text, pack, paper, opts = {}) {
  const X = paper.spacing * 0.4, Wr = makeWriter(pack, X, hash(text) + (opts.seed || 0) * 7919, opts.loose ?? 1);
  const M = paper.left, Rt = paper.right, NL = paper.lines.length, out = [[]], missing = new Set();
  let li = Math.min(opts.startLine ?? 0, NL - 1), x, empty = true, over = false;
  const lineStart = () => M + Wr.R() * .5 * X;
  const nl = () => { li++; x = lineStart(); empty = true; if (li >= NL) { out.push([]); li = 0; } };
  x = lineStart();
  const paras = text.replace(/\r/g, '').split('\n');
  paras.forEach((para, pi) => {
    for (const w of para.split(/[ \t]+/).filter(Boolean)) {
      let Wd = Wr.word(w, 0); const room = Rt - x;
      if (!empty && Wd.width > room) { const Q = Wr.word(w, 1); if (Q.width <= room + 2 && Wd.width - room < Wd.width * .14) Wd = Q; else nl(); }
      if (Wd.width > Rt - M) { Wd = Wr.word(w, 1); if (Wd.width > Rt - M) over = true; }
      Wd.missing.forEach(c => missing.add(c));
      out[out.length - 1].push({ items: Wd.items, X0: x, li });
      x += Wd.width + Wr.space(); empty = false;
    }
    if (pi < paras.length - 1) nl();
  });
  if (!out[out.length - 1].length && out.length > 1) out.pop();
  return { pages: out, missing: [...missing], over };
}

// ---------- ink ----------
// ink = { rgb:null|[r,g,b], strength }. rgb null keeps the writer's own pen colour.
function inkFull(pack) {
  if (pack._full) return pack._full;
  const v = [];
  for (const g of pack.glyphs.slice(0, 120)) { const d = g.cv.getContext('2d').getImageData(0, 0, g.w, g.h).data; for (let i = 0; i < d.length; i += 16) { const L = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255; if (L < 0.85) v.push(L); } }
  v.sort((a, b) => a - b); return (pack._full = v.length ? v[Math.floor(v.length * 0.15)] : 0.3);
}
export function inked(cv, pack, ink) {
  if (!ink || (!ink.rgb && (ink.strength ?? 1) === 1)) return cv;
  const key = (ink.rgb ? ink.rgb.join(',') : 'orig') + '|' + (ink.strength ?? 1);
  cv._ink = cv._ink || {}; if (cv._ink[key]) return cv._ink[key];
  const full = inkFull(pack), s = ink.strength ?? 1, w = cv.width, h = cv.height;
  const src = cv.getContext('2d').getImageData(0, 0, w, h), d = src.data;
  for (let i = 0; i < d.length; i += 4) {
    if (ink.rgb) {
      const L = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) / 255, cov = Math.min(1, Math.max(0, (1 - L) / (1 - full)) * s);
      for (let c = 0; c < 3; c++) d[i + c] = 255 * (1 - cov * (1 - ink.rgb[c] / 255));
    } else for (let c = 0; c < 3; c++) d[i + c] = Math.max(0, 255 - (255 - d[i + c]) * s);
  }
  const o = document.createElement('canvas'); o.width = w; o.height = h; o.getContext('2d').putImageData(src, 0, 0);
  return (cv._ink[key] = o);
}

export function drawItems(ctx, items, X0, line, pack, ink) {
  for (const it of items) {
    const g = it.g, cx = X0 + it.x + it.inkW / 2, yb = line.y(cx) + it.dy, slope = (line.y(cx + 1) - line.y(cx - 1)) / 2;
    ctx.save(); ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = it.a;
    ctx.translate(cx, yb); ctx.rotate(Math.atan(slope) + it.rot); ctx.scale(it.sx, it.sy);
    ctx.drawImage(inked(g.cv, pack, ink), -(g.l + g.r) / 2, it.mid ? -(g.t + g.bt) / 2 : -g.b);
    ctx.restore();
  }
}
export function paint(ctx, paper, page, pack, ink) {
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1; ctx.drawImage(paper.canvas, 0, 0);
  for (const w of page || []) drawItems(ctx, w.items, w.X0, paper.lines[w.li], pack, ink);
}
