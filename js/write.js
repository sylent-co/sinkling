// Lay text out on paper using a handwriting pack and paint it with real ink.

const FB = { // stand-ins for letters the pack doesn't have
  U: { src: 'u', sx: 1.4, sy: 1.5 }, V: { src: 'v', sx: 1.3, sy: 1.4 }, W: { src: 'w', sx: 1.3, sy: 1.4 },
  C: { src: 'c', sx: 1.3, sy: 1.4 }, O: { src: 'o', sx: 1.3, sy: 1.4 }, S: { src: 's', sx: 1.3, sy: 1.4 }, X: { src: 'x', sx: 1.3, sy: 1.4 }, Z: { src: 'z', sx: 1.3, sy: 1.4 },
  c: { src: 'C', sx: .75, sy: .72 }, o: { src: 'O', sx: .75, sy: .72 }, s: { src: 'S', sx: .75, sy: .72 }, x: { src: 'X', sx: .75, sy: .72 }, z: { src: 'Z', sx: .75, sy: .72 },
  '0': { src: 'O', sx: .9, sy: 1 }, '-': { src: 'l', sx: 1, sy: .42, rot: 90, mid: 1, dy: -.5 }, '_': { src: 'l', sx: 1, sy: .6, rot: 90, mid: 1, dy: .05 },
};
export const fallbackFor = c => FB[c];

function hash(s) { let h = 2166136261; for (const ch of s) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function rngFrom(seed) { let a = seed >>> 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

export function indexPack(pack) { const by = {}; for (const g of pack.glyphs) (by[g.c] || (by[g.c] = [])).push(g); return by; }

export function layout(text, pack, paper, opts = {}) {
  const by = indexPack(pack), j = opts.loose ?? 1, X = paper.spacing * 0.4, k = X / pack.xh;
  const C = { rng: rngFrom(hash(text) + (opts.seed || 0) * 7919), cnt: new Map(), last: {} };
  const pick = (c, sq) => {
    let list = by[c], fb = null;
    if (!list) { const f = FB[c]; if (f && by[f.src]) { list = by[f.src]; fb = f; } else return null; }
    let min = Infinity; for (const g of list) min = Math.min(min, C.cnt.get(g) || 0);
    let pool = list.filter(g => (C.cnt.get(g) || 0) === min && g !== C.last[c]); if (!pool.length) pool = list.filter(g => g !== C.last[c]); if (!pool.length) pool = list;
    let g = pool[Math.floor(C.rng() * pool.length)];
    if (sq > 0 && pool.length > 1) { const h = pool[Math.floor(C.rng() * pool.length)]; if (h.r - h.l < g.r - g.l) g = h; }
    C.cnt.set(g, (C.cnt.get(g) || 0) + 1); C.last[c] = g; return { g, fb };
  };
  const word = (w, sq) => {
    const items = [], missing = []; let x = 0, end = 0; const q = 1 - .1 * sq, R = C.rng;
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
  const M = paper.left, Rt = paper.right, NL = paper.lines.length, out = [[]], missing = new Set();
  let li = opts.startLine ?? 0, x, empty = true, over = false;
  const lineStart = () => M + C.rng() * .5 * X;
  const nl = () => { li++; x = lineStart(); empty = true; if (li >= NL) { out.push([]); li = 0; } };
  x = lineStart();
  const paras = text.replace(/\r/g, '').split('\n');
  paras.forEach((para, pi) => {
    for (const w of para.split(/[ \t]+/).filter(Boolean)) {
      let Wd = word(w, 0); const room = Rt - x;
      if (!empty && Wd.width > room) { const Q = word(w, 1); if (Q.width <= room + 2 && Wd.width - room < Wd.width * .14) Wd = Q; else nl(); }
      if (Wd.width > Rt - M) { Wd = word(w, 1); if (Wd.width > Rt - M) over = true; }
      Wd.missing.forEach(c => missing.add(c));
      out[out.length - 1].push({ items: Wd.items, X0: x, li });
      x += Wd.width + (1.35 + C.rng() * .5) * X * (.85 + .15 * j); empty = false;
    }
    if (pi < paras.length - 1) nl();
  });
  if (!out[out.length - 1].length && out.length > 1) out.pop();
  return { pages: out, missing: [...missing], over };
}

export function paint(ctx, paper, page) {
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1; ctx.drawImage(paper.canvas, 0, 0);
  for (const w of page || []) for (const it of w.items) {
    const L = paper.lines[w.li], g = it.g, cx = w.X0 + it.x + it.inkW / 2, yb = L.y(cx) + it.dy;
    const slope = (L.y(cx + 1) - L.y(cx - 1)) / 2;
    ctx.save(); ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = it.a;
    ctx.translate(cx, yb); ctx.rotate(Math.atan(slope) + it.rot); ctx.scale(it.sx, it.sy);
    ctx.drawImage(g.cv, -(g.l + g.r) / 2, it.mid ? -(g.t + g.bt) / 2 : -g.b);
    ctx.restore();
  }
}
