// Paper to write on. Every paper is { canvas, W, H, lines:[{p,y}], left, right, spacing, kind }.
// Lines are quadratics y = p0·x² + p1·x + p2 so tilted or slightly curved photos still work.
import { loadWork, inkMaps } from './extract.js';

export const mkLine = p => ({ p, y: x => p[0] * x * x + p[1] * x + p[2] });
function rng(seed) { let a = seed >>> 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const median = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

// ---------- drawn papers ----------
export function drawnPaper(kind = 'ruled') {
  const W = 1240, H = 1754, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), R = rng(7), id = g.createImageData(W, H), d = id.data;
  const tint = kind === 'yellow' ? [252, 243, 196] : kind === 'grid' ? [250, 249, 244] : [248, 243, 233];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const light = 1 - 0.05 * (x / W) - 0.06 * (y / H) - 0.04 * Math.pow(Math.hypot(x / W - 0.45, y / H - 0.4), 2);
    const n = (R() - 0.5) * 5, i = (y * W + x) * 4;
    d[i] = (tint[0] + n) * light; d[i + 1] = (tint[1] + n) * light; d[i + 2] = (tint[2] + n) * light; d[i + 3] = 255;
  }
  g.putImageData(id, 0, 0);
  const spacing = 58, first = 190, tilt = 0.0025, lines = [];
  for (let y = first; y < H - 80; y += spacing) lines.push(mkLine([0, tilt, y - tilt * W / 2]));
  if (kind !== 'plain') {
    g.strokeStyle = kind === 'grid' ? 'rgba(120,150,190,0.35)' : 'rgba(105,135,180,0.55)'; g.lineWidth = 1.6;
    for (const L of lines) { g.beginPath(); g.moveTo(0, L.y(0)); g.lineTo(W, L.y(W)); g.stroke(); }
    if (kind === 'grid') for (let x = 40; x < W; x += spacing / 2) { g.lineWidth = 1; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); }
    if (kind === 'ruled' || kind === 'yellow') { g.strokeStyle = 'rgba(205,95,95,0.5)'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(150, 0); g.lineTo(150, H); g.stroke(); }
  }
  return { canvas: c, W, H, lines, left: kind === 'ruled' || kind === 'yellow' ? 170 : 120, right: W - 100, spacing, kind };
}

// ---------- ruled lines in a photo ----------
function findRuledLines(lineDark, W, H) {
  const S = 10, strips = [];
  for (let s = 0; s < S; s++) {
    const xa = Math.floor(W * (0.05 + 0.9 * s / S)), xb = Math.floor(W * (0.05 + 0.9 * (s + 1) / S)), prof = new Float32Array(H);
    for (let y = 0; y < H; y++) { let a = 0; for (let x = xa; x < xb; x++) a += lineDark[y * W + x]; prof[y] = a / (xb - xa); }
    const mx = Math.max(...prof), pk = [];
    for (let y = 2; y < H - 2; y++) if (prof[y] > 0.25 * mx && prof[y] > 0.01 && prof[y] >= prof[y - 1] && prof[y] > prof[y + 1] && prof[y] >= prof[y - 2] && prof[y] >= prof[y + 2]) pk.push(y);
    strips.push({ x: (xa + xb) / 2, pk });
  }
  const mid = strips.reduce((a, b) => b.pk.length > a.pk.length ? b : a), mi = strips.indexOf(mid);
  const gaps = []; for (let i = 1; i < mid.pk.length; i++) gaps.push(mid.pk[i] - mid.pk[i - 1]);
  const spacing = median(gaps), lines = [];
  if (!(spacing > 12)) return { lines, spacing: 0 };
  for (const y0 of mid.pk) {
    const pts = [[mid.x, y0]];
    for (const dir of [-1, 1]) { let y = y0; for (let s = mi + dir; s >= 0 && s < S; s += dir) { const c = strips[s].pk.reduce((b, p) => Math.abs(p - y) < Math.abs(b - y) ? p : b, -1e9); if (Math.abs(c - y) < spacing / 4) { pts.push([strips[s].x, c]); y = c; } } }
    if (pts.length < Math.min(5, S - 2)) continue;
    const n = pts.length, sx = pts.reduce((a, p) => a + p[0], 0), sy = pts.reduce((a, p) => a + p[1], 0), sxx = pts.reduce((a, p) => a + p[0] * p[0], 0), sxy = pts.reduce((a, p) => a + p[0] * p[1], 0);
    const b = (n * sxy - sx * sy) / (n * sxx - sx * sx), a = (sy - b * sx) / n, L = mkLine([0, b, a]);
    if (!lines.length || L.y(W / 2) - lines[lines.length - 1].y(W / 2) > spacing * 0.6) lines.push(L);
  }
  // ruled lines are evenly spaced: put back any the photo hid (a line full of writing)
  for (let i = 0; i + 1 < lines.length; i++) {
    const a = lines[i], b = lines[i + 1], gap = b.y(W / 2) - a.y(W / 2), k = Math.round(gap / spacing) - 1;
    if (k >= 1 && k <= 3 && Math.abs(gap / (k + 1) - spacing) < 0.2 * spacing) {
      const add = []; for (let j = 1; j <= k; j++) { const t = j / (k + 1); add.push(mkLine(a.p.map((v, q) => v * (1 - t) + b.p[q] * t))); }
      lines.splice(i + 1, 0, ...add); i += k;
    }
  }
  // ruled lines are parallel: a line that tilts unlike the lines around it was fitted to writing.
  // Compare each with the median tilt of its neighbours (not just the two next to it).
  const tilt = lines.map(L => L.p[1]), mids = lines.map(L => L.y(W / 2));
  lines.forEach((L, i) => {
    const nb = []; for (let k = Math.max(0, i - 3); k <= Math.min(lines.length - 1, i + 3); k++) if (k !== i) nb.push(tilt[k]);
    const m = median(nb);
    if (!(nb.length >= 2 && Math.abs(tilt[i] - m) > 0.005)) return;
    // keep the neighbours' tilt, then find where this line really sits from its visible pixels
    const offs = [];
    for (let x = Math.round(W * 0.08); x < W * 0.92; x += 2) {
      const yp = mids[i] + m * (x - W / 2); let by = -1, bv = 0;
      for (let y = Math.round(yp - 0.3 * spacing); y <= Math.round(yp + 0.3 * spacing); y++) { if (y < 0 || y >= H) continue; const v = lineDark[y * W + x]; if (v > bv) { bv = v; by = y; } }
      if (by >= 0) offs.push(by - m * x);
    }
    lines[i] = mkLine([0, m, offs.length > 20 ? median(offs) : mids[i] - m * W / 2]);
  });
  // how far each line really runs
  for (const L of lines) {
    let x0 = W, x1 = 0;
    for (let x = 0; x < W; x++) { const y = Math.round(L.y(x)); let hit = false; for (let dy = -2; dy <= 2 && !hit; dy++) { const yy = y + dy; if (yy >= 0 && yy < H && lineDark[yy * W + x] > 0) hit = true; } if (hit) { if (x < x0) x0 = x; x1 = x; } }
    L.x0 = x0; L.x1 = x1;
  }
  const xs0 = median(lines.map(L => L.x0)), xs1 = median(lines.map(L => L.x1));
  for (const L of lines) { if (L.x0 > xs0 + 30) L.x0 = xs0; if (L.x1 < xs1 - 30) L.x1 = xs1; }
  return { lines, spacing };
}

// ---------- the person's own page, with their writing erased ----------
function boxBlur(src, w, h, r, C) { // separable box blur on a C-channel float image, 3 passes ≈ gaussian
  let a = Float32Array.from(src), b = new Float32Array(src.length);
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) for (let c = 0; c < C; c++) { let s = 0, n = 0; for (let x = -r; x <= r; x++) if (x >= 0 && x < w) { s += a[(y * w + x) * C + c]; n++; }
      for (let x = 0; x < w; x++) { b[(y * w + x) * C + c] = s / n; const xo = x - r, xi = x + r + 1; if (xo >= 0) { s -= a[(y * w + xo) * C + c]; n--; } if (xi < w) { s += a[(y * w + xi) * C + c]; n++; } } }
    [a, b] = [b, a];
    for (let x = 0; x < w; x++) for (let c = 0; c < C; c++) { let s = 0, n = 0; for (let y = -r; y <= r; y++) if (y >= 0 && y < h) { s += a[(y * w + x) * C + c]; n++; }
      for (let y = 0; y < h; y++) { b[(y * w + x) * C + c] = s / n; const yo = y - r, yi = y + r + 1; if (yo >= 0) { s -= a[(yo * w + x) * C + c]; n--; } if (yi < h) { s += a[(yi * w + x) * C + c]; n++; } } }
    [a, b] = [b, a];
  }
  return a;
}

export function eraseWriting(an, work) {
  const { W, H } = an, rgb = work.rgb, M = new Uint8Array(W * H);
  // 1. everything the pen touched, plus a halo
  const R = Math.max(3, Math.round(an.xh * 0.18));
  const tmp = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (an.lab[y * W + x]) { for (let k = Math.max(0, x - R); k <= Math.min(W - 1, x + R); k++) tmp[y * W + k] = 1; }
  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) if (tmp[y * W + x]) { for (let k = Math.max(0, y - R); k <= Math.min(H - 1, y + R); k++) M[k * W + x] = 1; }
  // ruled lines (found first so only real line pixels are kept out of the paper colour)
  const lineDark = new Float32Array(W * H); for (let i = 0; i < W * H; i++) if (an.band[i]) lineDark[i] = an.d0[i];
  const { lines: ruled, spacing: rs } = findRuledLines(lineDark, W, H);
  const LM = new Uint8Array(W * H);
  for (const L of ruled) for (let x = Math.max(0, L.x0); x <= Math.min(W - 1, L.x1); x++) { const yc = L.y(x); for (let y = Math.floor(yc - 3); y <= Math.ceil(yc + 3); y++) if (y >= 0 && y < H) LM[y * W + x] = 1; }
  // 2. paper colour from nearby clean paper (normalized convolution at 1/4 size)
  const f = 2, w = Math.ceil(W / f), h = Math.ceil(H / f), num = new Float32Array(w * h * 3), den = new Float32Array(w * h);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; if (M[i] || LM[i]) continue;
    const j = ((y / f) | 0) * w + ((x / f) | 0); den[j]++; for (let c = 0; c < 3; c++) num[j * 3 + c] += rgb[i * 3 + c];
  }
  const fill = (r) => { const N = boxBlur(num, w, h, r, 3), D = boxBlur(den, w, h, r, 1); return [N, D]; };
  const [N1, D1] = fill(3), [N2, D2] = fill(10), [N3, D3] = fill(30);
  const small = new Float32Array(w * h * 3);
  for (let j = 0; j < w * h; j++) { const [N, D] = D1[j] > 0.6 ? [N1, D1] : D2[j] > 0.25 ? [N2, D2] : [N3, D3]; for (let c = 0; c < 3; c++) small[j * 3 + c] = N[j * 3 + c] / Math.max(D[j], 1e-6); }
  // 3. paper grain measured from clean paper
  let gs = 0, gn = 0; for (let y = 1; y < H - 1; y += 3) for (let x = 1; x < W - 1; x += 3) { const i = y * W + x; if (M[i] || LM[i] || M[i + 1] || M[i - 1]) continue; const v = rgb[i * 3 + 1] - 0.5 * (rgb[(i - 1) * 3 + 1] + rgb[(i + 1) * 3 + 1]); gs += v * v; gn++; }
  const grain = Math.sqrt(gs / Math.max(1, gn)) * 0.8, rand = rng(11);
  const out = Float32Array.from(rgb);
  for (let y = 0; y < H; y++) {
    const sy = Math.min(h - 1, Math.max(0, (y + 0.5) / f - 0.5)), y0 = Math.floor(sy), y1 = Math.min(h - 1, y0 + 1), fy = sy - y0;
    for (let x = 0; x < W; x++) {
      const i = y * W + x; if (!M[i]) continue;
      const sx = Math.min(w - 1, Math.max(0, (x + 0.5) / f - 0.5)), x0 = Math.floor(sx), x1 = Math.min(w - 1, x0 + 1), fx = sx - x0, n = (rand() + rand() + rand() - 1.5) * grain * 1.4;
      for (let c = 0; c < 3; c++) out[i * 3 + c] = (small[(y0 * w + x0) * 3 + c] * (1 - fx) + small[(y0 * w + x1) * 3 + c] * fx) * (1 - fy) + (small[(y1 * w + x0) * 3 + c] * (1 - fx) + small[(y1 * w + x1) * 3 + c] * fx) * fy + n;
    }
  }
  // 4. ruled lines: rebuild each hidden stretch from the visible line on either side
  const lum = (x, y) => { const xi = Math.min(W - 1, Math.max(0, Math.round(x))), y0 = Math.floor(y), fy = y - y0, a = Math.min(H - 1, Math.max(0, y0)), b = Math.min(H - 1, Math.max(0, y0 + 1)); return [0, 1, 2].map(c => rgb[(a * W + xi) * 3 + c] * (1 - fy) + rgb[(b * W + xi) * 3 + c] * fy); };
  const profile = (x, yc) => { const xs = [x - 1, x, x + 1].filter(v => v >= 0 && v < W && !M[Math.round(yc) * W + v]); const pts = []; for (let o = -6; o <= 6; o += 0.5) { const v = [0, 0, 0]; for (const xx of xs) { const s = lum(xx, yc + o); for (let c = 0; c < 3; c++) v[c] += s[c] / xs.length; } pts.push(v); }
    let k = 0, kv = Infinity; for (let i = 6; i < pts.length - 6; i++) { const L = pts[i][0] + pts[i][1] + pts[i][2]; if (L < kv) { kv = L; k = i; } } return { pts, yc, c: yc - 6 + k * 0.5 }; };
  const sampleP = (P, o) => { const t = (o + 6) / 0.5, i = Math.max(0, Math.min(P.pts.length - 2, Math.floor(t))), f = Math.min(1, Math.max(0, t - i)); return [0, 1, 2].map(c => P.pts[i][c] * (1 - f) + P.pts[i + 1][c] * f); };
  for (const L of ruled) {
    let x = L.x0;
    const hidden = xx => { const y = Math.round(L.y(xx)); for (let dy = -4; dy <= 4; dy++) { const yy = y + dy; if (yy >= 0 && yy < H && M[yy * W + xx]) return true; } return false; };
    while (x <= L.x1) {
      if (!hidden(x)) { x++; continue; }
      const xa = x; while (x <= L.x1 && hidden(x)) x++; const xb = x;
      const PL = xa - 2 >= L.x0 ? profile(xa - 2, L.y(xa - 2)) : null, PR = xb + 1 <= L.x1 ? profile(xb + 1, L.y(xb + 1)) : null;
      const A = PL || PR, B = PR || PL; if (!A) continue;
      for (let xx = xa; xx < xb; xx++) {
        const t = (xx - (xa - 1)) / (xb - (xa - 1)), c = A.c * (1 - t) + B.c * t;
        for (let yy = Math.floor(c - 5); yy <= Math.ceil(c + 5); yy++) {
          if (yy < 0 || yy >= H || !M[yy * W + xx]) continue;
          const o = yy - c, wgt = Math.min(1, Math.max(0, (5 - Math.abs(o)) / 1.5)); if (!wgt) continue;
          const vl = sampleP(A, A.c + o - A.yc), vr = sampleP(B, B.c + o - B.yc);
          for (let ch = 0; ch < 3; ch++) out[(yy * W + xx) * 3 + ch] = (vl[ch] * (1 - t) + vr[ch] * t) * wgt + out[(yy * W + xx) * 3 + ch] * (1 - wgt);
        }
      }
    }
  }
  // canvas
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d'), img = g.createImageData(W, H);
  for (let i = 0; i < W * H; i++) { img.data[i * 4] = out[i * 3]; img.data[i * 4 + 1] = out[i * 3 + 1]; img.data[i * 4 + 2] = out[i * 3 + 2]; img.data[i * 4 + 3] = 255; }
  g.putImageData(img, 0, 0);
  // where to write: the printed lines if there are enough, otherwise the person's own text lines, extended down the page
  let lines, spacing;
  if (ruled.length >= 4) { lines = ruled.map(L => mkLine(L.p)); spacing = rs; }
  else {
    const base = an.lines.map(l => ({ a: l.base(0), b: l.slope })).sort((p, q) => p.a - q.a);
    const ds = []; for (let i = 1; i < base.length; i++) ds.push(base[i].a - base[i - 1].a);
    spacing = median(ds) || an.xh * 2.6; const b = median(base.map(l => l.b)) || 0;
    lines = []; for (let y0 = (base[0] ? base[0].a : 2 * spacing) % spacing + spacing; y0 < H - 0.4 * spacing; y0 += spacing) lines.push(mkLine([0, b, y0]));
  }
  const lefts = an.lines.map(l => l.blobs[0] ? l.blobs[0].x0 : W).sort((a, b) => a - b), rights = an.lines.map(l => l.blobs.length ? l.blobs[l.blobs.length - 1].x1 : 0).sort((a, b) => a - b);
  const left = lefts.length ? lefts[Math.floor(lefts.length * 0.3)] : W * 0.1, right = rights.length ? Math.min(W - 10, rights[Math.floor(rights.length * 0.9)]) : W * 0.92;
  return { canvas: cv, W, H, lines, left, right, spacing, kind: 'yours', ruled };
}

// ---------- a photo of a blank page ----------
export async function photoPaper(file) {
  const work = await loadWork(file, 1800), { W, H } = work, { d0, band } = inkMaps(work);
  const lineDark = new Float32Array(W * H); for (let i = 0; i < W * H; i++) if (band[i]) lineDark[i] = d0[i];
  let { lines, spacing } = findRuledLines(lineDark, W, H);
  const detected = lines.length >= 4;
  if (!detected) { spacing = Math.round(H / 26); lines = []; for (let y = spacing * 3; y < H - spacing; y += spacing) lines.push(mkLine([0, 0, y])); }
  else lines = lines.map(L => mkLine(L.p));
  return { canvas: work.canvas, W, H, lines, left: Math.round(W * 0.1), right: Math.round(W * 0.92), spacing, kind: 'photo', detected };
}

// ---------- save / load ----------
export function paperToJSON(p) { return { kind: p.kind, W: p.W, H: p.H, left: p.left, right: p.right, spacing: p.spacing, lines: p.lines.map(l => l.p), image: p.canvas.toDataURL('image/jpeg', 0.92) }; }
export async function paperFromJSON(o) {
  const bmp = await createImageBitmap(await (await fetch(o.image)).blob()), c = document.createElement('canvas'); c.width = o.W; c.height = o.H; c.getContext('2d').drawImage(bmp, 0, 0);
  return { canvas: c, W: o.W, H: o.H, left: o.left, right: o.right, spacing: o.spacing, kind: o.kind, lines: o.lines.map(mkLine) };
}
