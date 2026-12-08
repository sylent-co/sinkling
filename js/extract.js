// Turn a photo of handwriting into individual letters ("blobs") with their baseline,
// the writer's x-height, an ink-only colour map for each, and a 40×32 normalized
// image for the model. Pure JS, no OpenCV.

export const FRAME = { H: 40, W: 32, XH: 12, BASE: 28 };

export async function loadWork(file, maxSide = 1800) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const W = Math.round(bmp.width * k), H = Math.round(bmp.height * k);
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'); g.drawImage(bmp, 0, 0, W, H);
  const px = g.getImageData(0, 0, W, H).data;
  const rgb = new Float32Array(W * H * 3);
  for (let i = 0, j = 0; i < px.length; i += 4, j += 3) { rgb[j] = px[i]; rgb[j + 1] = px[i + 1]; rgb[j + 2] = px[i + 2]; }
  return { W, H, rgb, canvas: c };
}

// ---------- paper / ink separation ----------
function maxFilter1D(src, w, h, r, horiz) {
  const out = new Float32Array(src.length);
  for (let a = 0; a < (horiz ? h : w); a++) for (let b = 0; b < (horiz ? w : h); b++) {
    let m = -1;
    for (let k = -r; k <= r; k++) {
      const bb = b + k; if (bb < 0 || bb >= (horiz ? w : h)) continue;
      const v = horiz ? src[a * w + bb] : src[bb * w + a]; if (v > m) m = v;
    }
    if (horiz) out[a * w + b] = m; else out[b * w + a] = m;
  }
  return out;
}
function boxBlur1D(src, w, h, r, horiz) {
  const out = new Float32Array(src.length);
  for (let a = 0; a < (horiz ? h : w); a++) for (let b = 0; b < (horiz ? w : h); b++) {
    let s = 0, n = 0;
    for (let k = -r; k <= r; k++) { const bb = b + k; if (bb < 0 || bb >= (horiz ? w : h)) continue; s += horiz ? src[a * w + bb] : src[bb * w + a]; n++; }
    if (horiz) out[a * w + b] = s / n; else out[b * w + a] = s / n;
  }
  return out;
}
// paper colour everywhere: local brightest colour (ink removed), smoothed
export function background(rgb, W, H, f = 4, r = 3) {
  const w = Math.ceil(W / f), h = Math.ceil(H / f), bg = new Float32Array(W * H * 3);
  for (let c = 0; c < 3; c++) {
    let s = new Float32Array(w * h);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = ((y / f) | 0) * w + ((x / f) | 0), v = rgb[(y * W + x) * 3 + c]; if (v > s[i]) s[i] = v;
    }
    s = maxFilter1D(maxFilter1D(s, w, h, r, true), w, h, r, false);
    s = boxBlur1D(boxBlur1D(s, w, h, r, true), w, h, r, false);
    for (let y = 0; y < H; y++) {
      const sy = Math.min(h - 1, Math.max(0, (y + 0.5) / f - 0.5)), y0 = Math.floor(sy), y1 = Math.min(h - 1, y0 + 1), fy = sy - y0;
      for (let x = 0; x < W; x++) {
        const sx = Math.min(w - 1, Math.max(0, (x + 0.5) / f - 0.5)), x0 = Math.floor(sx), x1 = Math.min(w - 1, x0 + 1), fx = sx - x0;
        bg[(y * W + x) * 3 + c] = (s[y0 * w + x0] * (1 - fx) + s[y0 * w + x1] * fx) * (1 - fy) + (s[y1 * w + x0] * (1 - fx) + s[y1 * w + x1] * fx) * fy;
      }
    }
  }
  return bg;
}

export function inkMaps(work) {
  const { W, H, rgb } = work, bg = background(rgb, W, H);
  const ratio = new Float32Array(W * H * 3), d = new Float32Array(W * H);
  const lum = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    for (let c = 0; c < 3; c++) ratio[i * 3 + c] = Math.min(1.2, rgb[i * 3 + c] / Math.max(1, bg[i * 3 + c]));
    lum[i] = 0.299 * ratio[i * 3] + 0.587 * ratio[i * 3 + 1] + 0.114 * ratio[i * 3 + 2];
  }
  // paper should read as exactly 1.0: rescale by a high percentile of the luminance ratio
  const sample = []; for (let i = 0; i < lum.length; i += 7) sample.push(lum[i]);
  sample.sort((a, b) => a - b);
  const p = sample[Math.floor(sample.length * 0.7)] || 1;
  for (let i = 0; i < W * H; i++) {
    for (let c = 0; c < 3; c++) ratio[i * 3 + c] = Math.min(1, ratio[i * 3 + c] / p);
    d[i] = Math.max(0, 1 - lum[i] / p);
  }
  const d0 = Float32Array.from(d);
  const band = removeRuledLines(d, ratio, W, H);
  return { ratio, d, d0, band };
}
// Printed ruled lines: long, faint, nearly horizontal. Wipe their faint pixels (ink is darker and stays),
// so lines never join letters together or ride along inside a cut-out letter.
function removeRuledLines(d, ratio, W, H) {
  const band = new Uint8Array(W * H), minRun = Math.max(80, 0.12 * W);
  for (let y = 1; y < H - 1; y++) {               // a pixel "sees" line if any of its 3 vertical neighbours is faintly dark
    let x = 0;
    while (x < W) {
      const vis = xx => d[(y - 1) * W + xx] > 0.06 || d[y * W + xx] > 0.06 || d[(y + 1) * W + xx] > 0.06;
      if (!vis(x)) { x++; continue; }
      const x0 = x; while (x < W && vis(x)) x++;
      if (x - x0 >= minRun) for (let k = x0; k < x; k++) band[y * W + k] = 1;
    }
  }
  for (let i = 0; i < W * H; i++) if (band[i] && d[i] < 0.5) { d[i] = 0; ratio[i * 3] = ratio[i * 3 + 1] = ratio[i * 3 + 2] = 1; }
  return band;
}
export const darkOf = v => Math.min(1, Math.max(0, (v - 0.15) / 0.55));

// ---------- components ----------
function components(d, W, H, thr = 0.38) {
  const lab = new Int32Array(W * H), stack = new Int32Array(W * H), comps = [null];
  for (let s = 0; s < W * H; s++) {
    if (lab[s] || d[s] <= thr) continue;
    const id = comps.length; let sp = 0; stack[sp++] = s; lab[s] = id;
    let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, n = 0, sy = 0, sd = 0;
    while (sp) {
      const p = stack[--sp], x = p % W, y = (p / W) | 0;
      n++; sy += y; sd += d[p]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const q = yy * W + xx; if (!lab[q] && d[q] > thr) { lab[q] = id; stack[sp++] = q; }
      }
    }
    comps.push({ id, x0, y0, x1: x1 + 1, y1: y1 + 1, n, cy: sy / n, dm: sd / n, ok: true });
  }
  return { lab, comps };
}
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };

export function analyze(work) {
  const { W, H } = work, { ratio, d, d0, band } = inkMaps(work);
  const { lab, comps } = components(d, W, H);
  let cs = comps.slice(1).filter(c => c.n >= 5);
  for (const c of cs) if (c.x1 - c.x0 > 0.3 * W || c.y1 - c.y0 > 0.3 * H || c.x0 === 0 || c.y0 === 0 || c.x1 === W || c.y1 === H) c.ok = false;
  cs = cs.filter(c => c.ok);
  const big = cs.filter(c => c.n >= 20);
  const hMed = median(big.map(c => c.y1 - c.y0)) || 20, aMed = median(big.map(c => c.n)) || 60;
  // flat, faint marks are bits of ruled lines, not ink
  cs = cs.filter(c => { const w = c.x1 - c.x0, h = c.y1 - c.y0; return !(w > 2.5 * h && h < 0.4 * hMed && c.dm < 0.5) && !(w > 6 * h && h < 0.5 * hMed) && c.n >= Math.max(5, aMed * 0.03); });

  // ---- merge pieces of one letter ----
  const par = new Map(cs.map(c => [c, c]));
  const find = c => { while (par.get(c) !== c) { par.set(c, par.get(par.get(c))); c = par.get(c); } return c; };
  const W_ = c => c.x1 - c.x0, H_ = c => c.y1 - c.y0;
  const isSmall = c => c.n < 0.3 * aMed && W_(c) < 3.5 * H_(c) && H_(c) < 0.5 * hMed;
  // dots and accents: join each small mark to the single best letter right above or below it
  for (const s of cs) {
    if (!isSmall(s)) continue;
    let best = null, bg = 1e9;
    for (const c of cs) {
      if (c === s || isSmall(c)) continue;
      const xo = Math.min(s.x1, c.x1) - Math.max(s.x0, c.x0), scx = (s.x0 + s.x1) / 2;
      if (!(xo >= 0.3 * Math.min(W_(s), W_(c)) - 1 || (scx >= c.x0 - 2 && scx <= c.x1 + 2))) continue;
      let gap;
      if (s.y1 <= c.y0 + 2) { gap = c.y0 - s.y1; if (gap > 0.7 * hMed) continue; }                         // i, j dots
      else if (s.y0 >= c.y1 - 2) { gap = s.y0 - c.y1; if (gap > 0.5 * hMed || W_(c) > 0.6 * hMed) continue; } // ! ? ; :
      else continue;
      const score = gap + 0.7 * Math.abs(scx - (c.x0 + c.x1) / 2);
      if (score < bg) { bg = score; best = c; }
    }
    if (best) par.set(find(s), find(best));
  }
  // a letter written in two strokes that don't touch: heavy overlap both ways
  const sorted = [...cs].sort((a, b) => a.x0 - b.x0);
  for (let i = 0; i < sorted.length; i++) for (let j = i + 1; j < sorted.length; j++) {
    const a = sorted[i], b = sorted[j];
    if (b.x0 > a.x1) break;
    if (isSmall(a) || isSmall(b)) continue;
    const xo = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), yo = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
    if (xo >= 0.5 * Math.min(W_(a), W_(b)) && yo >= 0.5 * Math.min(H_(a), H_(b))) par.set(find(a), find(b));
    // K / k drawn as a stem plus a separate arm that starts right at the stem
    else if (xo >= -3 && W_(a) < 0.3 * H_(a) && H_(a) > 0.8 * hMed && b.y0 >= a.y0 - 2 && b.y1 <= a.y1 + 2 && yo >= 0.6 * H_(b)) par.set(find(a), find(b));
  }
  const groups = new Map();
  for (const c of cs) { const r = find(c); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(c); }
  let blobs = [...groups.values()].map(g => {
    const x0 = Math.min(...g.map(c => c.x0)), x1 = Math.max(...g.map(c => c.x1)), y0 = Math.min(...g.map(c => c.y0)), y1 = Math.max(...g.map(c => c.y1));
    const n = g.reduce((s, c) => s + c.n, 0), cy = g.reduce((s, c) => s + c.cy * c.n, 0) / n;
    return { ids: g.map(c => c.id), x0, x1, y0, y1, n, cx: (x0 + x1) / 2, cy };
  });

  // ---- an i or j whose dot floated off: give thin strokes the nearest lone dot above them ----
  const loneDot = b => b.ids.length === 1 && b.n < 0.3 * aMed && (b.y1 - b.y0) < 0.5 * hMed && (b.x1 - b.x0) < 0.6 * hMed;
  const hasTop = b => b.ids.length > 1;
  for (const s of blobs.filter(b => (b.x1 - b.x0) < 0.45 * (b.y1 - b.y0) && !hasTop(b) && (b.y1 - b.y0) > 0.5 * hMed)) {
    let best = null, bd = 1e9;
    for (const d of blobs) {
      if (d === s || d.gone || !loneDot(d) || d.y1 > s.y0 + 2) continue;
      const gap = s.y0 - d.y1, dx = Math.abs((d.x0 + d.x1) / 2 - (s.x0 + s.x1) / 2);
      if (gap > 1.0 * hMed || dx > 0.6 * hMed) continue;
      const score = gap + 1.5 * dx; if (score < bd) { bd = score; best = d; }
    }
    if (best) { best.gone = true; s.ids = s.ids.concat(best.ids); s.cy = (s.cy * s.n + best.cy * best.n) / (s.n + best.n); s.n += best.n; s.x0 = Math.min(s.x0, best.x0); s.x1 = Math.max(s.x1, best.x1); s.y0 = Math.min(s.y0, best.y0); s.cx = (s.x0 + s.x1) / 2; }
  }
  blobs = blobs.filter(b => !b.gone);

  // ---- skew from neighbours ----
  const slopes = [];
  const byX = [...blobs].sort((a, b) => a.cx - b.cx);
  for (const a of byX) {
    if (a.y1 - a.y0 < 0.5 * hMed) continue;
    let best = null;
    for (const b of byX) { if (b === a || b.x0 < a.cx || b.x0 - a.x1 > 2.5 * hMed || Math.abs(b.cy - a.cy) > 0.6 * hMed || b.y1 - b.y0 < 0.5 * hMed) continue; if (!best || b.x0 < best.x0) best = b; }
    if (best) slopes.push((best.cy - a.cy) / (best.cx - a.cx));
  }
  const skew = Math.max(-0.15, Math.min(0.15, median(slopes) || 0));

  // ---- text lines: peaks of the deskewed vertical profile ----
  const yp = blobs.map(b => b.cy - skew * b.cx), ymin = Math.min(...yp) - 5, ymax = Math.max(...yp) + 5;
  const prof = new Float32Array(Math.ceil(ymax - ymin) + 1);
  blobs.forEach((b, i) => { prof[Math.round(yp[i] - ymin)] += Math.sqrt(b.n); });
  const sg = Math.max(1, 0.3 * hMed), ker = []; for (let k = -Math.ceil(3 * sg); k <= Math.ceil(3 * sg); k++) ker.push([k, Math.exp(-k * k / (2 * sg * sg))]);
  const sm = prof.map((_, i) => ker.reduce((s, [k, w]) => s + (prof[i + k] || 0) * w, 0));
  const mx = Math.max(...sm); let peaks = [];
  for (let i = 1; i < sm.length - 1; i++) if (sm[i] >= sm[i - 1] && sm[i] > sm[i + 1] && sm[i] > 0.12 * mx) peaks.push(i);
  peaks.sort((a, b) => sm[b] - sm[a]);
  const kept = []; for (const p of peaks) if (kept.every(q => Math.abs(q - p) > 0.9 * hMed)) kept.push(p);
  kept.sort((a, b) => a - b);
  const lines = kept.map(p => ({ yp: p + ymin, blobs: [] }));
  blobs.forEach((b, i) => { let best = 0; lines.forEach((l, j) => { if (Math.abs(l.yp - yp[i]) < Math.abs(lines[best].yp - yp[i])) best = j; }); lines[best] && lines[best].blobs.push(b); });

  // ---- baseline per line ----
  for (const l of lines) {
    l.blobs.sort((a, b) => a.cx - b.cx);
    const tall = l.blobs.filter(b => b.y1 - b.y0 > 0.4 * hMed);
    const bd = tall.map(b => b.y1 - skew * b.cx), mb = median(bd);
    const pts = tall.filter((b, i) => Math.abs(bd[i] - mb) < 0.25 * hMed);
    let slope = skew, a = mb;
    if (pts.length >= 5 && pts[pts.length - 1].cx - pts[0].cx > 8 * hMed) {
      const n = pts.length, sx = pts.reduce((s, b) => s + b.cx, 0), sy = pts.reduce((s, b) => s + b.y1, 0);
      const sxx = pts.reduce((s, b) => s + b.cx * b.cx, 0), sxy = pts.reduce((s, b) => s + b.cx * b.y1, 0);
      const den = n * sxx - sx * sx; if (Math.abs(den) > 1e-6) { slope = (n * sxy - sx * sy) / den; a = (sy - slope * sx) / n; }
      if (Math.abs(slope - skew) > 0.03) { slope = skew; a = mb; }
    }
    l.base = x => a + slope * x; l.slope = slope;
    for (const b of l.blobs) { b.line = l; b.base = l.base(b.cx); }
  }
  const hs = []; for (const l of lines) for (const b of l.blobs) if (b.y1 - b.y0 > 0.35 * hMed) hs.push(b.base - b.y0);
  let xh = pct(hs, 0.3); xh = Math.max(0.45 * hMed, Math.min(1.1 * hMed, xh || hMed * 0.8));

  // reading order
  const order = [];
  lines.forEach((l, li) => l.blobs.forEach(b => { b.lineIndex = li; order.push(b); }));
  // reject specks far from text
  const kept2 = order.filter(b => !(b.n < 0.04 * aMed && (b.y1 - b.y0) < 0.15 * xh));
  kept2.forEach((b, i) => { b.index = i; b.norm = normalizeBlob(b, lab, d, W, H, xh); });
  const medW = median(kept2.filter(b => b.y1 - b.y0 > 0.4 * hMed).map(b => b.x1 - b.x0)) || xh;
  // words: a gap clearly wider than the usual space between letters starts a new word
  const gaps = []; for (const l of lines) for (let i = 1; i < l.blobs.length; i++) gaps.push(l.blobs[i].x0 - l.blobs[i - 1].x1);
  // split letter gaps from word gaps with Otsu's method on gap size (in x-heights)
  const gv = gaps.map(g => g / xh).filter(g => g > -0.5 && g < 4);
  let wg = 0.6 * xh;
  if (gv.length > 8) {
    let best = -1;
    for (let t = 0.35; t <= 1.4; t += 0.025) {
      const a = gv.filter(g => g < t), b = gv.filter(g => g >= t); if (a.length < 3 || b.length < 2) continue;
      const ma = a.reduce((s, v) => s + v, 0) / a.length, mb = b.reduce((s, v) => s + v, 0) / b.length, sc = a.length * b.length * (mb - ma) ** 2;
      if (sc > best) { best = sc; wg = t * xh; }
    }
  }
  const words = [];
  lines.forEach((l, li) => {
    let cur = null;
    l.blobs.filter(b => b.index !== undefined).forEach(b => {
      if (!cur || b.x0 - cur.x1 > wg) { cur = { line: li, blobs: [], x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1 }; words.push(cur); }
      cur.blobs.push(b.index); cur.x1 = Math.max(cur.x1, b.x1); cur.y0 = Math.min(cur.y0, b.y0); cur.y1 = Math.max(cur.y1, b.y1);
      b.word = words.length - 1;
    });
  });
  return { W, H, blobs: kept2, lines, words, xh, hMed, medW, lab, ratio, d, d0, band, skew };
}

// ---------- the model's input ----------
export function blobDark(b, lab, d, W, H, pad = 3) {
  const x0 = Math.max(0, b.x0 - pad), y0 = Math.max(0, b.y0 - pad), x1 = Math.min(W, b.x1 + pad), y1 = Math.min(H, b.y1 + pad);
  const w = x1 - x0, h = y1 - y0, own = new Uint8Array(w * h), out = new Float32Array(w * h);
  const ids = new Set(b.ids);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const L = lab[(y + y0) * W + x + x0]; if (ids.has(L)) own[y * w + x] = 1; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const L = lab[(y + y0) * W + x + x0]; if (L && !ids.has(L)) continue;
    let near = own[y * w + x];
    if (!near) for (let dy = -2; dy <= 2 && !near; dy++) for (let dx = -2; dx <= 2; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && xx >= 0 && yy < h && xx < w && own[yy * w + xx]) { near = 1; break; } }
    if (near) out[y * w + x] = d[(y + y0) * W + x + x0];
  }
  return { x0, y0, w, h, dark: out, own };
}
export function normalize(dark, w, h, cx, base, xh) {
  const { H: FH, W: FW, XH, BASE } = FRAME, s = XH / xh, CX = (FW - 1) / 2, out = new Float32Array(FH * FW), o = [-1 / 3, 0, 1 / 3];
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h) ? 0 : darkOf(dark[y * w + x]);
  let m = 0;
  for (let u = 0; u < FH; u++) for (let v = 0; v < FW; v++) {
    let acc = 0;
    for (const du of o) for (const dv of o) {
      const y = base + (u + du - BASE) / s, x = cx + (v + dv - CX) / s;
      const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      acc += at(x0, y0) * (1 - fx) * (1 - fy) + at(x0 + 1, y0) * fx * (1 - fy) + at(x0, y0 + 1) * (1 - fx) * fy + at(x0 + 1, y0 + 1) * fx * fy;
    }
    const v2 = acc / 9; out[u * FW + v] = v2; if (v2 > m) m = v2;
  }
  if (m > 1e-6) for (let i = 0; i < out.length; i++) out[i] = Math.min(1, out[i] / m);
  return out;
}
function normalizeBlob(b, lab, d, W, H, xh) {
  const c = blobDark(b, lab, d, W, H);
  b.crop = c;
  return normalize(c.dark, c.w, c.h, b.cx - c.x0, b.base - c.y0, xh);
}
