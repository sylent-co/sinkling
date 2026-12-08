// Paper to write on: a drawn notebook page, a plain page, or a photo of your own blank page.
import { loadWork, inkMaps } from './extract.js';

function rng(seed) { let a = seed >>> 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

export function drawnPaper(kind = 'ruled') {
  const W = 1240, H = 1754, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), R = rng(7);
  const id = g.createImageData(W, H), d = id.data;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const light = 1 - 0.05 * (x / W) - 0.06 * (y / H) - 0.04 * Math.pow(Math.hypot(x / W - 0.45, y / H - 0.4), 2);
    const n = (R() - 0.5) * 5, i = (y * W + x) * 4;
    d[i] = (248 + n) * light; d[i + 1] = (243 + n) * light; d[i + 2] = (233 + n) * light; d[i + 3] = 255;
  }
  g.putImageData(id, 0, 0);
  const spacing = 58, first = 190, tilt = 0.0025, lines = [];
  for (let y = first; y < H - 80; y += spacing) {
    const y0 = y; lines.push({ y: x => y0 + tilt * (x - W / 2) });
    if (kind === 'ruled') {
      g.strokeStyle = 'rgba(105,135,180,0.55)'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(0, y0 - tilt * W / 2); g.lineTo(W, y0 + tilt * W / 2); g.stroke();
    }
  }
  if (kind === 'ruled') { g.strokeStyle = 'rgba(205,95,95,0.5)'; g.lineWidth = 1.6; g.beginPath(); g.moveTo(150, 0); g.lineTo(150, H); g.stroke(); }
  return { canvas: c, W, H, lines, left: kind === 'ruled' ? 170 : 130, right: W - 100, spacing };
}

// Find ruled lines in a photo of a blank page; falls back to evenly spaced guide lines.
export async function photoPaper(file) {
  const work = await loadWork(file, 1800), { W, H } = work, { d } = inkMaps(work);
  const S = 8, strips = [];
  for (let s = 0; s < S; s++) {
    const xa = Math.floor(W * (0.1 + 0.8 * s / S)), xb = Math.floor(W * (0.1 + 0.8 * (s + 1) / S)), prof = new Float32Array(H);
    for (let y = 0; y < H; y++) { let a = 0; for (let x = xa; x < xb; x++) a += d[y * W + x]; prof[y] = a / (xb - xa); }
    const mean = prof.reduce((a, b) => a + b, 0) / H, sd = Math.sqrt(prof.reduce((a, b) => a + (b - mean) ** 2, 0) / H);
    const pk = []; for (let y = 2; y < H - 2; y++) if (prof[y] > mean + 2.5 * sd && prof[y] >= prof[y - 1] && prof[y] >= prof[y + 1] && prof[y] >= prof[y - 2] && prof[y] >= prof[y + 2]) pk.push(y);
    strips.push({ x: (xa + xb) / 2, pk });
  }
  const mid = strips[S >> 1], gaps = []; for (let i = 1; i < mid.pk.length; i++) gaps.push(mid.pk[i] - mid.pk[i - 1]);
  gaps.sort((a, b) => a - b); const spacing = gaps.length ? gaps[gaps.length >> 1] : 0;
  const lines = [];
  if (spacing > 15) for (const y0 of mid.pk) {
    const pts = [[mid.x, y0]]; for (const dir of [-1, 1]) { let y = y0; for (let s = (S >> 1) + dir; s >= 0 && s < S; s += dir) { const c = strips[s].pk.reduce((b, p) => Math.abs(p - y) < Math.abs(b - y) ? p : b, -1e9); if (Math.abs(c - y) < spacing / 3) { pts.push([strips[s].x, c]); y = c; } } }
    if (pts.length < 5) continue;
    const n = pts.length, sx = pts.reduce((a, p) => a + p[0], 0), sy = pts.reduce((a, p) => a + p[1], 0), sxx = pts.reduce((a, p) => a + p[0] * p[0], 0), sxy = pts.reduce((a, p) => a + p[0] * p[1], 0);
    const b = (n * sxy - sx * sy) / (n * sxx - sx * sx), a = (sy - b * sx) / n;
    if (!lines.length || a + b * W / 2 - lines[lines.length - 1].mid > spacing * 0.6) lines.push({ y: x => a + b * x, mid: a + b * W / 2 });
  }
  let found = lines.length >= 5, sp = spacing;
  if (!found) { sp = Math.round(H / 26); lines.length = 0; for (let y = sp * 3; y < H - sp; y += sp) { const y0 = y; lines.push({ y: () => y0 }); } }
  return { canvas: work.canvas, W, H, lines, left: Math.round(W * 0.1), right: Math.round(W * 0.92), spacing: sp, detected: found };
}
