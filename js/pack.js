// A "handwriting pack": every letter cut from the photo as an ink-only colour map
// (paper = white, so it can be multiplied onto any paper), levelled to its baseline.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const DOTTED = new Set([...'ij!?:;%"']);
function cutGlyph(an, ids, bx, line, clip, label) {
  const { W, H, lab, ratio } = an, pad = 4;
  // drop stray marks (a neighbour's i-dot, a speck) unless this letter is meant to have separate parts
  if (ids.length > 1) {
    const cnt = new Map(ids.map(i => [i, 0]));
    for (let y = Math.max(0, bx.y0 - pad); y < Math.min(H, bx.y1 + pad); y++) for (let x = Math.max(0, bx.x0 - pad); x < Math.min(W, bx.x1 + pad); x++) { const L = lab[y * W + x]; if (cnt.has(L)) cnt.set(L, cnt.get(L) + 1); }
    const big = Math.max(...cnt.values());
    if (!DOTTED.has(label)) ids = ids.filter(i => cnt.get(i) >= 0.12 * big);
  }
  const x0 = Math.max(0, bx.x0 - pad), y0 = Math.max(0, bx.y0 - pad), x1 = Math.min(W, bx.x1 + pad), y1 = Math.min(H, bx.y1 + pad);
  const w = x1 - x0, h = y1 - y0, set = new Set(ids), own = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (set.has(lab[(y + y0) * W + x + x0]) && (!clip || (x + x0 >= clip[0] && x + x0 < clip[1]))) own[y * w + x] = 1;
  const img = new ImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y + y0) * W + x + x0, L = lab[p], o = (y * w + x) * 4;
    let keep = own[y * w + x];
    if (clip && (x + x0 < clip[0] - 1 || x + x0 >= clip[1] + 1)) keep = 0;
    else if (!keep && !(L && !set.has(L))) for (let dy = -2; dy <= 2 && !keep; dy++) for (let dx = -2; dx <= 2; dx++) {
      const yy = y + dy, xx = x + dx; if (yy >= 0 && xx >= 0 && yy < h && xx < w && own[yy * w + xx]) { keep = 1; break; }
    }
    let r = ratio[p * 3], g = ratio[p * 3 + 1], b = ratio[p * 3 + 2];
    const dk = 1 - (0.299 * r + 0.587 * g + 0.114 * b), k = keep ? clamp((dk - 0.12) / 0.15, 0, 1) : 0;
    img.data[o] = 255 * (1 - (1 - r) * k); img.data[o + 1] = 255 * (1 - (1 - g) * k); img.data[o + 2] = 255 * (1 - (1 - b) * k); img.data[o + 3] = 255;
  }
  // level it: rotate around the baseline point under the letter's centre
  const src = document.createElement('canvas'); src.width = w; src.height = h; src.getContext('2d').putImageData(img, 0, 0);
  const cx = (bx.x0 + bx.x1) / 2 - x0, by = line.base((bx.x0 + bx.x1) / 2) - y0, M = 12;
  const lv = document.createElement('canvas'); lv.width = w + 2 * M; lv.height = h + 2 * M;
  const g = lv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, lv.width, lv.height);
  g.translate(cx + M, by + M); g.rotate(-Math.atan(line.slope)); g.translate(-cx - M, -by - M); g.drawImage(src, M, M);
  const px = g.getImageData(0, 0, lv.width, lv.height).data;
  let l = 1e9, r2 = -1, t = 1e9, b2 = -1;
  for (let y = 0; y < lv.height; y++) for (let x = 0; x < lv.width; x++) {
    const i = (y * lv.width + x) * 4; if (0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2] < 215) { if (x < l) l = x; if (x > r2) r2 = x; if (y < t) t = y; if (y > b2) b2 = y; }
  }
  if (r2 < 0) return null;
  const cl = Math.max(0, l - 2), ct = Math.max(0, t - 2), cw = Math.min(lv.width, r2 + 3) - cl, ch = Math.min(lv.height, b2 + 3) - ct;
  const out = document.createElement('canvas'); out.width = cw; out.height = ch; out.getContext('2d').drawImage(lv, cl, ct, cw, ch, 0, 0, cw, ch);
  return { cv: out, w: cw, h: ch, b: by + M - ct, l: l - cl, r: r2 + 1 - cl, t: t - ct, bt: b2 + 1 - ct };
}

// labels[i] = {label, kind, with?}; only single characters become glyphs
// two letters written touching: cut at the thinnest column near the middle
export function splitPoint(an, b) {
  const { W, lab, d } = an, set = new Set(b.ids), w = b.x1 - b.x0, col = new Float32Array(w);
  for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) { const p = y * W + x; if (set.has(lab[p])) col[x - b.x0] += d[p]; }
  let best = Math.round(w / 2), bv = Infinity;
  for (let x = Math.floor(w * 0.3); x <= Math.ceil(w * 0.7); x++) { const v = (col[x - 1] || 0) + col[x] + (col[x + 1] || 0); if (v < bv) { bv = v; best = x; } }
  return b.x0 + best;
}

// labels[i] = {label, kind, with?}; single characters become glyphs, touching pairs are split
export function buildPack(an, labels) {
  const glyphs = [];
  // only leave out dotless i/j copies if this person usually dots them
  const dotted = { i: 0, j: 0 };
  an.blobs.forEach((b, i) => { const L = labels[i]; if (L && (L.label === 'i' || L.label === 'j') && b.ids.length > 1) dotted[L.label]++; });
  let src = -1;
  const add = (c, ids, bx, line, clip) => {
    if ((c === 'i' || c === 'j') && ids.length < 2 && dotted[c] >= 2) return; // an i without its dot would look wrong
    const g = cutGlyph(an, ids, bx, line, clip, c); if (g) { g.c = c; g.src = src; glyphs.push(g); }
  };
  an.blobs.forEach((b, i) => {
    const L = labels[i]; if (!L || !L.label || L.kind === 'joined' || L.kind === 'skip' || L.drop) return;
    src = i;
    let ids = b.ids, bx = { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 };
    if (L.label.length === 2) {
      const cut = splitPoint(an, b);
      add(L.label[0], ids, { ...bx, x1: cut }, b.line, [b.x0, cut]);
      add(L.label[1], ids, { ...bx, x0: cut }, b.line, [cut, b.x1]);
      return;
    }
    if (L.label.length !== 1) return;
    if (L.kind === 'join') { const o = an.blobs[L.with]; ids = ids.concat(o.ids); bx = { x0: Math.min(b.x0, o.x0), y0: Math.min(b.y0, o.y0), x1: Math.max(b.x1, o.x1), y1: Math.max(b.y1, o.y1) }; }
    add(L.label, ids, bx, b.line);
  });
  return { version: 1, xh: an.xh, glyphs };
}

// ---- save / load (.sinkling.json: one PNG atlas + metrics) ----
export function packToJSON(pack) {
  const Wd = 1024; let x = 0, y = 0, rowh = 0;
  for (const g of pack.glyphs) { if (x + g.w + 2 > Wd) { x = 0; y += rowh + 2; rowh = 0; } g.ax = x; g.ay = y; x += g.w + 2; rowh = Math.max(rowh, g.h); }
  const at = document.createElement('canvas'); at.width = Wd; at.height = Math.max(1, y + rowh);
  const c = at.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, at.width, at.height);
  for (const g of pack.glyphs) c.drawImage(g.cv, g.ax, g.ay);
  return { sinkling: 2, xh: pack.xh, glyphs: pack.glyphs.map(g => ({ c: g.c, x: g.ax, y: g.ay, w: g.w, h: g.h, b: +g.b.toFixed(2), l: g.l, r: g.r, t: g.t, bt: g.bt })), atlas: at.toDataURL('image/png') };
}
export async function packFromJSON(o) {
  if (typeof o === 'string') o = JSON.parse(o);
  if (o.letters) o = o.letters;
  if (!o.sinkling || !o.atlas) throw new Error('Not a Sinkling handwriting file');
  const bmp = await createImageBitmap(await (await fetch(o.atlas)).blob());
  const glyphs = o.glyphs.map(g => { const cv = document.createElement('canvas'); cv.width = g.w; cv.height = g.h; cv.getContext('2d').drawImage(bmp, g.x, g.y, g.w, g.h, 0, 0, g.w, g.h); return { ...g, cv }; });
  return { version: 1, xh: o.xh, glyphs };
}
