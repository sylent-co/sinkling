"""Render a synthetic training set of line-normalized glyphs from open-licensed fonts.

usage: python make_data.py FONT_DIR OUT.npz [samples_per_font_char]
FONT_DIR is a checkout of github.com/google/fonts (only the folders in FONTS are needed;
see fetch_fonts.sh).
"""
import sys, os, glob, random
import numpy as np, cv2
from PIL import Image, ImageDraw, ImageFont
from fontTools.ttLib import TTFont
from multiprocessing import Pool
from common import CLASSES, IDX, normalize, H, W

FONTS = """annieuseyourtelescope architectsdaughter caveat caveatbrush comicneue coveredbyyourgrace
dekko delicioushandrawn delius edunswactfoundation eduqldbeginner edusabeginner edutasbeginner
fuzzybubbles gaegu gamjaflower giveyouglory gloriahallelujah gochihand handlee himelody indieflower
itim justmeagaindownhere kalam lovedbytheking mali mansalva nanumpenscript neucha overtherainbow
pangolin patrickhand playpensans poorstory reeniebeanie shadowsintolight shortstack singleday sniglet
sriracha sueellenfrancisco swankyandmoomoo thegirlnextdoor yeonsung yomogi kleeone kiwimaru
comingsoon schoolbell cutefont hachimarupop zenkurenaido averiasanslibre lato nunito
inter roboto ibmplexmono""".split()
SKIP_STYLE = ("Thin", "ExtraLight", "Black", "ExtraBold", "Medium", "SemiBold")


def font_files(root):
    out = []
    for f in FONTS:
        fs = sorted(glob.glob(f"{root}/*/{f}/*.ttf"))
        fs = [p for p in fs if not any(s in os.path.basename(p) for s in SKIP_STYLE)]
        if f in ("lato", "ibmplexmono", "averiasanslibre", "mali", "kalam"):
            fs = fs[:3]
        out += fs[:3]
    return out


def covered(path):
    cmap = TTFont(path, lazy=True).getBestCmap() or {}
    return [c for c in CLASSES if ord(c) in cmap]


def render(path, ch, xh_px=22):
    f0 = ImageFont.truetype(path, 100)
    bx = f0.getbbox("x", anchor="ls")
    size = max(8, int(round(100 * xh_px / max(1, bx[3] - bx[1]))))
    f = ImageFont.truetype(path, size)
    xh = -f.getbbox("x", anchor="ls")[1]
    im = Image.new("L", (160, 160), 0)
    ImageDraw.Draw(im).text((50, 110), ch, fill=255, font=f, anchor="ls")
    return np.asarray(im, np.float32) / 255.0, 110.0, float(xh)


def augment(dark, base, rng):
    ys, xs = np.where(dark > 0.3)
    if len(xs) == 0:
        return None
    cx = (xs.min() + xs.max()) / 2
    th = np.deg2rad(np.clip(rng.normal(0, 3.5), -9, 9))
    sh = rng.uniform(-0.35, 0.25)
    sx, sy = rng.uniform(0.82, 1.18), rng.uniform(0.9, 1.1)
    A = np.array([[np.cos(th), -np.sin(th)], [np.sin(th), np.cos(th)]]) @ np.array([[1, sh], [0, 1]]) @ np.diag([sx, sy])
    t = np.array([cx, base]) - A @ np.array([cx, base])
    M = np.hstack([A, t[:, None]])
    d = cv2.warpAffine(dark, M, (160, 160), flags=cv2.INTER_LINEAR)
    if rng.random() < 0.5:  # gentle elastic wobble
        dx = cv2.GaussianBlur(rng.normal(0, 1, (160, 160)).astype(np.float32), (0, 0), 6) * 25
        dy = cv2.GaussianBlur(rng.normal(0, 1, (160, 160)).astype(np.float32), (0, 0), 6) * 25
        gx, gy = np.meshgrid(np.arange(160, dtype=np.float32), np.arange(160, dtype=np.float32))
        d = cv2.remap(d, gx + dx, gy + dy, cv2.INTER_LINEAR)
    if rng.random() < 0.55:  # re-draw as a pen would: one centre line, uniform stroke width
        sk = cv2.ximgproc.thinning((d > 0.4).astype(np.uint8) * 255).astype(np.float32) / 255
        k = int(rng.choice([2, 3, 3, 4, 5]))
        d = cv2.dilate(sk, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
        if rng.random() < 0.5:  # uneven pressure along the stroke
            field = cv2.GaussianBlur(rng.random((160, 160)).astype(np.float32), (0, 0), 8)
            d = d * np.clip(0.55 + (field - field.mean()) * 6, 0.35, 1)
        return cv2.GaussianBlur(d, (0, 0), rng.uniform(0.5, 1.0))
    r = rng.random()
    if r < 0.3:
        d = cv2.dilate(d, np.ones((2, 2), np.uint8) if rng.random() < .6 else np.ones((3, 3), np.uint8))
    elif r < 0.45:
        d = cv2.erode(d, np.ones((2, 2), np.uint8))
    if rng.random() < 0.6:
        d = cv2.GaussianBlur(d, (0, 0), rng.uniform(0.4, 1.2))
    return d


def sample(args):
    path, ch, n, seed = args
    rng = np.random.default_rng(seed)
    dark, base, xh = render(path, ch)
    out = []
    for _ in range(n):
        d = augment(dark, base, rng)
        if d is None:
            continue
        ys, xs = np.where(d > 0.25)
        if len(xs) == 0:
            continue
        cx = (xs.min() + xs.max()) / 2 + rng.normal(0, 0.6)
        xh_e = xh * np.exp(rng.normal(0, 0.10))
        b_e = base + rng.normal(0, 0.07) * xh
        g = normalize(d, cx, b_e, xh_e)
        if rng.random() < 0.4:
            g = np.clip(g ** rng.uniform(0.6, 1.4), 0, 1)
        if rng.random() < 0.5:
            g = np.clip(g + rng.normal(0, 0.04, g.shape), 0, 1)
        out.append((np.round(g * 255).astype(np.uint8), IDX[ch]))
    return out


if __name__ == "__main__":
    root, outp = sys.argv[1], sys.argv[2]
    n = int(sys.argv[3]) if len(sys.argv) > 3 else 20
    fonts = font_files(root)
    jobs = []
    seed = 0
    for p in fonts:
        for ch in covered(p):
            seed += 1
            jobs.append((p, ch, n, seed))
    print(len(fonts), "fonts,", len(jobs), "font-char pairs", flush=True)
    random.Random(0).shuffle(jobs)
    X, Y, F = [], [], []
    fidx = {p: i for i, p in enumerate(fonts)}
    with Pool(2) as pool:
        for k, res in enumerate(pool.imap(sample, jobs, chunksize=32)):
            for g, y in res:
                X.append(g); Y.append(y); F.append(fidx[jobs[k][0]])
            if k % 1000 == 0:
                print(k, len(X), flush=True)
    X = np.stack(X); Y = np.array(Y, np.int16); F = np.array(F, np.int16)
    # neighbour fragments: a bit of another glyph pokes in at the edge (touching letters)
    rng = np.random.default_rng(1)
    sel = np.where(rng.random(len(X)) < 0.15)[0]
    for i in sel:
        j = rng.integers(len(X)); s = int(rng.choice([-1, 1]) * rng.integers(20, 27))
        frag = np.roll(X[j], s, axis=1)
        if s > 0: frag[:, :s] = 0
        else: frag[:, s:] = 0
        X[i] = np.maximum(X[i], (frag * 0.85).astype(np.uint8))
    np.savez_compressed(outp, X=X, Y=Y, F=F, fonts=np.array(fonts))
    print("saved", X.shape)
