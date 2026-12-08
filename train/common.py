"""Shared definitions for Sinkling's glyph model.

The model never sees raw pixels at photo scale. Every glyph is first mapped into a
40x32 "line-normalized" frame: the writer's x-height becomes 12 px and the baseline
sits on row 28. Keeping size and baseline position in the frame is what lets a small
network tell o from O, p from P, comma from apostrophe.

js/extract.js implements normalize() with the same formula; keep them in sync.
"""
import numpy as np

H, W = 40, 32          # frame size (rows, cols)
XH = 12.0              # x-height in the frame
BASE = 28.0            # baseline row in the frame
CX = (W - 1) / 2       # horizontal centre
SS = 3                 # supersamples per axis (anti-aliasing)

CLASSES = list("abcdefghijklmnopqrstuvwxyz"
               "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
               "0123456789"
               ".,!?'-/&@():;")
IDX = {c: i for i, c in enumerate(CLASSES)}


def bilinear(img, x, y):
    """Sample img (h,w) at float coords; outside = 0."""
    h, w = img.shape
    x0 = np.floor(x).astype(np.int64); y0 = np.floor(y).astype(np.int64)
    fx = x - x0; fy = y - y0
    out = np.zeros_like(x, dtype=np.float32)
    for dy, wy in ((0, 1 - fy), (1, fy)):
        for dx, wx in ((0, 1 - fx), (1, fx)):
            xi = x0 + dx; yi = y0 + dy
            ok = (xi >= 0) & (xi < w) & (yi >= 0) & (yi < h)
            v = np.zeros_like(out)
            v[ok] = img[yi[ok], xi[ok]]
            out += v * wx * wy
    return out


def normalize(dark, cx, base, xh):
    """dark: float ink-darkness map (0 paper .. 1 ink). cx: ink centre x, base: baseline y,
    xh: x-height, all in dark's pixel coords. Returns (40,32) float32 in 0..1."""
    s = XH / xh
    u = np.arange(H)[:, None, None, None]
    v = np.arange(W)[None, :, None, None]
    o = (np.arange(SS) + 0.5) / SS - 0.5
    du = o[None, None, :, None]; dv = o[None, None, None, :]
    y = base + (u + du - BASE) / s
    x = cx + (v + dv - CX) / s
    y, x = np.broadcast_arrays(y, x)
    smp = bilinear(dark.astype(np.float32), x.astype(np.float32), y.astype(np.float32))
    img = smp.mean(axis=(2, 3))
    m = img.max()
    if m > 1e-6:
        img = img / m
    return np.clip(img, 0, 1).astype(np.float32)
