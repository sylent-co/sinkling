// Edit a handwritten photo: every word becomes an ink cut-out on the erased page.
// Change a word and it is rewritten in the same hand, on the same line, with the rest
// of the line sliding over to make room.
import { makeWriter, drawItems, inked } from './write.js';

function cutChunk(an, ids) {
  const { W, H, lab, ratio } = an, set = new Set(ids);
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (const b of an.blobs) if (b.ids.some(i => set.has(i))) { x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1); }
  const pad = Math.max(3, Math.round(an.xh * 0.18));
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(W, x1 + pad); y1 = Math.min(H, y1 + pad);
  const w = x1 - x0, h = y1 - y0, own = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (set.has(lab[(y + y0) * W + x + x0])) own[y * w + x] = 1;
  const img = new ImageData(w, h), R = pad;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let keep = own[y * w + x];
    if (!keep) { const L = lab[(y + y0) * W + x + x0]; if (!L) for (let dy = -R; dy <= R && !keep; dy++) for (let dx = -R; dx <= R; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && xx >= 0 && yy < h && xx < w && own[yy * w + xx]) { keep = 1; break; } } }
    const p = (y + y0) * W + x + x0, o = (y * w + x) * 4;
    for (let c = 0; c < 3; c++) img.data[o + c] = keep ? 255 * ratio[p * 3 + c] : 255;
    img.data[o + 3] = 255;
  }
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').putImageData(img, 0, 0);
  return { cv, x: x0, y: y0, w, h };
}

export function makeEditor(an, labels, pack, clean) {
  // words as Sinkling read them; trailing punctuation sticks to the word before it
  const textOf = wd => wd.blobs.map(bi => { const L = labels[bi]; return L && L.kind !== 'joined' && L.kind !== 'skip' && !L.drop ? (L.label || '') : ''; }).join('');
  const raw = an.words.map(wd => ({ ...wd, blobs: [...wd.blobs], text: textOf(wd) }));
  const merged = [];
  for (const w of raw) {
    const prev = merged[merged.length - 1];
    if (prev && prev.line === w.line && /^[.,;:!?)]+$/.test(w.text) && w.x0 - prev.x1 < 2.5 * an.xh) {
      prev.blobs.push(...w.blobs); prev.text += w.text; prev.x1 = Math.max(prev.x1, w.x1); prev.y0 = Math.min(prev.y0, w.y0); prev.y1 = Math.max(prev.y1, w.y1);
    } else merged.push(w);
  }
  const words = merged.map((w, i) => ({ ...w, i, chunk: cutChunk(an, w.blobs.flatMap(bi => an.blobs[bi].ids)) }));
  const lineOf = li => { const l = an.lines[li]; return { y: x => l.base(x) }; };
  const rightLimit = Math.min(an.W - 4, Math.max(...words.map(w => w.x1)) + an.xh * 0.5);
  const spacing = clean.spacing || an.xh * 2.6;
  // an empty writing line right under text line li, if there is one
  const blankBelow = li => {
    const l = an.lines[li], x = an.W / 2, y = l.base(x) + spacing;
    if (y > an.H - 0.3 * spacing) return null;
    if (an.lines.some(o => Math.abs(o.base(x) - y) < 0.5 * spacing)) return null;
    let best = null; for (const L of clean.lines) { const d = Math.abs(L.y(x) - y); if (d < 0.35 * spacing && (!best || d < Math.abs(best.y(x) - y))) best = L; }
    return best || { y: xx => l.base(xx) + spacing };
  };

  // edits: Map(wordIndex → new text). Returns the boxes of every word as drawn.
  function render(ctx, edits, ink, seed = 0) {
    ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1; ctx.drawImage(clean.canvas, 0, 0);
    const freed = new Set(); for (const i of edits.keys()) for (const bi of words[i].blobs) freed.add(bi);
    const Wr = makeWriter(pack, pack.xh, 1234 + seed, 1, g => freed.has(g.src));
    const boxes = [], missing = new Set(); let over = false;
    const draw = (p, x, L) => {
      if (p.lay) { let xx = x; p.lay.forEach(l => { drawItems(ctx, l.items, xx, L, pack, ink); xx += l.width + p.sp; }); boxes.push({ i: p.w.i, x0: x, x1: x + p.width, y0: L.y(x) - (p.w.line0.base(p.w.x0) - p.w.y0), y1: L.y(x) + (p.w.y1 - p.w.line0.base(p.w.x0)) }); return; }
      const c = p.w.chunk, dx = x - p.w.x0, dy = L.y(x) - p.w.line0.base(p.w.x0);
      ctx.save(); ctx.globalCompositeOperation = 'multiply'; ctx.drawImage(inked(c.cv, pack, ink), c.x + dx, c.y + dy); ctx.restore();
      boxes.push({ i: p.w.i, x0: p.w.x0 + dx, x1: p.w.x1 + dx, y0: p.w.y0 + dy, y1: p.w.y1 + dy });
    };
    an.lines.forEach((_, li) => {
      const ws = words.filter(w => w.line === li).sort((a, b) => a.x0 - b.x0); if (!ws.length) return;
      const L = lineOf(li), plan = [];
      ws.forEach((w, k) => {
        w.line0 = an.lines[li];
        const gap = k + 1 < ws.length ? ws[k + 1].x0 - w.x1 : 0;
        if (!edits.has(w.i)) { plan.push({ w, width: w.x1 - w.x0, gap }); return; }
        const t = edits.get(w.i); if (!t) return;
        const parts = t.split(/\s+/).filter(Boolean), lay = parts.map(p => Wr.word(p, 0.5));
        lay.forEach(l => l.missing.forEach(c => missing.add(c)));
        const sp = Wr.space() * 0.9;
        plan.push({ w, width: lay.reduce((s, l) => s + l.width, 0) + sp * (lay.length - 1), gap, lay, sp });
      });
      if (!plan.length) return;
      const start = ws[0].x0, len = pl => pl.reduce((s, p, k) => s + p.width + (k < pl.length - 1 ? p.gap : 0), 0), gapsOf = pl => pl.slice(0, -1).reduce((s, p) => s + p.gap, 0);
      // squeeze the spaces first; if that isn't enough, move the last words down to an empty line
      let keep = plan.slice(), moved = [];
      const fits = pl => start + len(pl) - gapsOf(pl) * 0.5 <= rightLimit;
      const below = blankBelow(li);
      while (!fits(keep) && keep.length > 1 && below) moved.unshift(keep.pop());
      if (!fits(keep)) over = true;
      const excess = start + len(keep) - rightLimit, gk = excess > 0 ? Math.max(0.5, 1 - excess / Math.max(1, gapsOf(keep))) : 1;
      let x = start; keep.forEach(p => { draw(p, x, L); x += p.width + p.gap * gk; });
      if (moved.length) { let x2 = start; moved.forEach(p => { draw(p, x2, below); x2 += p.width + p.gap; }); }
    });
    return { boxes, missing: [...missing], over };
  }
  return { words, render };
}
