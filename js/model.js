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
  // 128-number description of a letter's shape (the network's last hidden layer)
  embed(img) {
    const T = this.T;
    let x = conv3(img, 40, 32, 1, T['c1.w'], T['c1.b'], 16); x = pool2(x, 40, 32, 16);
    x = conv3(x, 20, 16, 16, T['c2.w'], T['c2.b'], 32);
    x = conv3(x, 20, 16, 32, T['c3.w'], T['c3.b'], 32); x = pool2(x, 20, 16, 32);
    x = conv3(x, 10, 8, 32, T['c4.w'], T['c4.b'], 64); x = pool2(x, 10, 8, 64);
    return dense(x, T['d1.w'], T['d1.b'], 1280, 128, true);
  }
  logitsFromEmbed(e, head) { const h = head || { w: this.T['d2.w'], b: this.T['d2.b'] }; return dense(e, h.w, h.b, 128, this.classes.length, false); }
  logits(img) { return this.logitsFromEmbed(this.embed(img)); }
  probs(img, head) { return softmax(this.logitsFromEmbed(this.embed(img), head)); }
  probsFromEmbed(e, head) { return softmax(this.logitsFromEmbed(e, head)); }

  // On-device personalisation: retrain only the last layer on the letters this person
  // confirmed, pulled gently back toward the original weights so rare letters stay sane.
  trainPersonal(embs, labels, { epochs = 200, lr = 0.2, l2 = 0.005 } = {}) {
    const N = this.classes.length, w0 = this.T['d2.w'], b0 = this.T['d2.b'];
    const w = Float32Array.from(w0), b = Float32Array.from(b0);
    const idx = labels.map(c => this.classes.indexOf(c));
    const keep = idx.map((k, i) => k >= 0 ? i : -1).filter(i => i >= 0);
    if (!keep.length) return null;
    const gw = new Float32Array(w.length), gb = new Float32Array(N);
    for (let ep = 0; ep < epochs; ep++) {
      gw.fill(0); gb.fill(0);
      for (const i of keep) {
        const e = embs[i], p = softmax(dense(e, w, b, 128, N, false)); p[idx[i]] -= 1;
        for (let k = 0; k < 128; k++) { const v = e[k]; if (v === 0) continue; const r = k * N; for (let o = 0; o < N; o++) gw[r + o] += v * p[o]; }
        for (let o = 0; o < N; o++) gb[o] += p[o];
      }
      const s = lr / keep.length;
      for (let j = 0; j < w.length; j++) w[j] -= s * gw[j] + lr * l2 * (w[j] - w0[j]);
      for (let o = 0; o < N; o++) b[o] -= s * gb[o] + lr * l2 * (b[o] - b0[o]);
    }
    return { w, b };
  }
}

export function softmax(l) {
  let m = -Infinity; for (const v of l) m = Math.max(m, v);
  let s = 0; const p = new Float32Array(l.length);
  for (let i = 0; i < l.length; i++) { p[i] = Math.exp(l[i] - m); s += p[i]; }
  for (let i = 0; i < l.length; i++) p[i] /= s;
  return p;
}

export function headToJSON(h) { return h && { w: b64(h.w), b: b64(h.b) }; }
export function headFromJSON(o) { return o && { w: unb64(o.w), b: unb64(o.b) }; }
function b64(f) { const u = new Uint8Array(f.buffer.slice(0)); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); }
function unb64(t) { const s = atob(t), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new Float32Array(u.buffer); }
