// Sinkling glyph model: a small CNN that runs in plain JavaScript, no libraries.
// Architecture (must match train/train.py):
//   conv3x3(1→16) relu pool  →  conv3x3(16→32) relu  conv3x3(32→32) relu pool
//   →  conv3x3(32→64) relu pool  →  dense(1280→128) relu  →  dense(128→N)
// Input: 40×32 line-normalized glyph (see extract.js normalize), values 0..1.

function f16(h) {
  const s = (h & 0x8000) ? -1 : 1, e = (h >> 10) & 0x1f, f = h & 0x3ff;
  if (e === 0) return s * Math.pow(2, -14) * (f / 1024);
  if (e === 31) return f ? NaN : s * Infinity;
  return s * Math.pow(2, e - 15) * (1 + f / 1024);
}

export async function loadModel(base = 'model/') {
  const meta = await (await fetch(base + 'model.json')).json();
  // weights: float16, base64 inside JSON so any static host can serve them
  const b64 = (await (await fetch(base + 'weights.json')).json()).base64, bin = atob(b64);
  const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const raw = new Uint16Array(bytes.buffer);
  const T = {};
  for (const t of meta.tensors) {
    const n = t.shape.reduce((a, b) => a * b, 1);
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = f16(raw[t.offset + i]);
    T[t.name] = a;
  }
  return new GlyphModel(meta, T);
}

function conv3(inp, H, W, Cin, w, b, Cout) {
  const out = new Float32Array(H * W * Cout);
  const acc = new Float32Array(Cout);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    acc.set(b);
    for (let ky = 0; ky < 3; ky++) {
      const yy = y + ky - 1; if (yy < 0 || yy >= H) continue;
      for (let kx = 0; kx < 3; kx++) {
        const xx = x + kx - 1; if (xx < 0 || xx >= W) continue;
        const ib = (yy * W + xx) * Cin, wb = (ky * 3 + kx) * Cin * Cout;
        for (let i = 0; i < Cin; i++) {
          const v = inp[ib + i]; if (v === 0) continue;
          const wr = wb + i * Cout;
          for (let o = 0; o < Cout; o++) acc[o] += v * w[wr + o];
        }
      }
    }
    const ob = (y * W + x) * Cout;
    for (let o = 0; o < Cout; o++) out[ob + o] = acc[o] > 0 ? acc[o] : 0;
  }
  return out;
}

function pool2(inp, H, W, C) {
  const h = H >> 1, w = W >> 1, out = new Float32Array(h * w * C);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < C; c++) {
    const a = inp[((2 * y) * W + 2 * x) * C + c], b = inp[((2 * y) * W + 2 * x + 1) * C + c];
    const d = inp[((2 * y + 1) * W + 2 * x) * C + c], e = inp[((2 * y + 1) * W + 2 * x + 1) * C + c];
    out[(y * w + x) * C + c] = Math.max(a, b, d, e);
  }
  return out;
}

function dense(inp, w, b, I, O, relu) {
  const out = new Float32Array(O); out.set(b);
  for (let i = 0; i < I; i++) { const v = inp[i]; if (v === 0) continue; const r = i * O; for (let o = 0; o < O; o++) out[o] += v * w[r + o]; }
  if (relu) for (let o = 0; o < O; o++) if (out[o] < 0) out[o] = 0;
  return out;
}

class GlyphModel {
  constructor(meta, T) { this.meta = meta; this.T = T; this.classes = meta.classes; }
  logits(img) { // img: Float32Array(40*32)
    const T = this.T, N = this.classes.length;
    let x = conv3(img, 40, 32, 1, T['c1.w'], T['c1.b'], 16); x = pool2(x, 40, 32, 16);
    x = conv3(x, 20, 16, 16, T['c2.w'], T['c2.b'], 32);
    x = conv3(x, 20, 16, 32, T['c3.w'], T['c3.b'], 32); x = pool2(x, 20, 16, 32);
    x = conv3(x, 10, 8, 32, T['c4.w'], T['c4.b'], 64); x = pool2(x, 10, 8, 64);
    x = dense(x, T['d1.w'], T['d1.b'], 1280, 128, true);
    return dense(x, T['d2.w'], T['d2.b'], 128, N, false);
  }
  probs(img) {
    const l = this.logits(img); let m = -Infinity; for (const v of l) m = Math.max(m, v);
    let s = 0; const p = new Float32Array(l.length);
    for (let i = 0; i < l.length; i++) { p[i] = Math.exp(l[i] - m); s += p[i]; }
    for (let i = 0; i < l.length; i++) p[i] /= s;
    return p;
  }
}
