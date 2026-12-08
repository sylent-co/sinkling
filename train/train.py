"""Train Sinkling's glyph classifier (a small CNN) with JAX on CPU.

usage: python train.py data_train.npz [data_test_real.npz] out_dir
Writes out_dir/weights.json (float16, base64, layer order below) and out_dir/model.json.
"""
import sys, json, time
import numpy as np, jax, jax.numpy as jnp, optax
from common import CLASSES, H, W

LAYERS = [  # name, kind, shape (HWIO for conv, IO for dense)
    ("c1", "conv", (3, 3, 1, 16)),
    ("c2", "conv", (3, 3, 16, 32)),
    ("c3", "conv", (3, 3, 32, 32)),
    ("c4", "conv", (3, 3, 32, 64)),
    ("d1", "dense", (5 * 4 * 64, 128)),
    ("d2", "dense", (128, len(CLASSES))),
]


def init(key):
    p = {}
    for name, kind, shp in LAYERS:
        key, k = jax.random.split(key)
        fan_in = np.prod(shp[:-1])
        p[name] = {"w": jax.random.normal(k, shp) * np.sqrt(2.0 / fan_in), "b": jnp.zeros(shp[-1])}
    return p


def conv(x, l):
    y = jax.lax.conv_general_dilated(x, l["w"], (1, 1), "SAME", dimension_numbers=("NHWC", "HWIO", "NHWC"))
    return jax.nn.relu(y + l["b"])


def pool(x):
    return jax.lax.reduce_window(x, -jnp.inf, jax.lax.max, (1, 2, 2, 1), (1, 2, 2, 1), "VALID")


def forward(p, x, train=False, key=None):
    x = pool(conv(x, p["c1"]))            # 20x16x16
    x = pool(conv(conv(x, p["c2"]), p["c3"]))  # 10x8x32
    x = pool(conv(x, p["c4"]))            # 5x4x64
    x = x.reshape(x.shape[0], -1)
    x = jax.nn.relu(x @ p["d1"]["w"] + p["d1"]["b"])
    if train:
        x = x * jax.random.bernoulli(key, 0.7, x.shape) / 0.7
    return x @ p["d2"]["w"] + p["d2"]["b"]


def loss_fn(p, x, y, key):
    logits = forward(p, x, True, key)
    oh = optax.smooth_labels(jax.nn.one_hot(y, len(CLASSES)), 0.05)
    return optax.softmax_cross_entropy(logits, oh).mean()


def shift_aug(rng, xb):
    # random +-1px shifts and small intensity changes, done per batch on the fly
    out = np.empty_like(xb)
    for i in range(len(xb)):
        dy, dx = rng.integers(-1, 2), rng.integers(-1, 2)
        out[i] = np.roll(np.roll(xb[i], dy, 0), dx, 1)
    return out


def evaluate(p, X, Y, bs=1024):
    preds = []
    f = jax.jit(lambda p, x: forward(p, x))
    for i in range(0, len(X), bs):
        preds.append(np.asarray(f(p, jnp.asarray(X[i:i + bs, :, :, None] / 255.0))))
    logits = np.concatenate(preds)
    return logits


def report(name, logits, Y):
    pred = logits.argmax(1)
    acc = (pred == Y).mean()
    ci = np.mean([CLASSES[a].lower() == CLASSES[b].lower() for a, b in zip(pred, Y)])
    top3 = np.mean([y in np.argsort(-l)[:3] for l, y in zip(logits, Y)])
    print(f"{name}: acc {acc:.3f}  case-insensitive {ci:.3f}  top3 {top3:.3f}", flush=True)
    return acc


if __name__ == "__main__":
    d = np.load(sys.argv[1])
    X, Y, F = d["X"], d["Y"].astype(np.int32), d["F"]
    real = np.load(sys.argv[2]) if len(sys.argv) > 3 else None
    out = sys.argv[-1]
    val_fonts = set(np.unique(F)[::13].tolist())
    vm = np.isin(F, list(val_fonts))
    Xtr, Ytr, Xva, Yva = X[~vm], Y[~vm], X[vm], Y[vm]
    print("train", Xtr.shape, "val", Xva.shape, flush=True)
    epochs, bs = int(__import__("os").environ.get("EPOCHS", 10)), 256
    steps = epochs * (len(Xtr) // bs)
    sched = optax.warmup_cosine_decay_schedule(0, 2e-3, 300, steps, 2e-5)
    opt = optax.adamw(sched, weight_decay=1e-4)
    key = jax.random.PRNGKey(0)
    p = init(key)
    st = opt.init(p)

    @jax.jit
    def step(p, st, x, y, k):
        l, g = jax.value_and_grad(loss_fn)(p, x, y, k)
        u, st = opt.update(g, st, p)
        return optax.apply_updates(p, u), st, l

    rng = np.random.default_rng(0)
    for ep in range(epochs):
        t = time.time(); perm = rng.permutation(len(Xtr)); ls = []
        for i in range(0, len(perm) - bs + 1, bs):
            idx = perm[i:i + bs]
            xb = shift_aug(rng, Xtr[idx])[:, :, :, None] / 255.0
            key, k = jax.random.split(key)
            p, st, l = step(p, st, jnp.asarray(xb, jnp.float32), jnp.asarray(Ytr[idx]), k)
            ls.append(float(l))
        print(f"epoch {ep+1}/{epochs} loss {np.mean(ls):.3f} ({time.time()-t:.0f}s)", flush=True)
        report(" held-out fonts", evaluate(p, Xva, Yva), Yva)
        if real is not None:
            report(" real handwriting", evaluate(p, real["X"], real["Y"]), real["Y"])
    # export: float16 blob in LAYERS order, w then b
    import os
    os.makedirs(out, exist_ok=True)
    parts, meta = [], []
    off = 0
    for name, kind, shp in LAYERS:
        for t in ("w", "b"):
            a = np.asarray(p[name][t], np.float32)
            parts.append(a.astype(np.float16).tobytes())
            meta.append({"name": f"{name}.{t}", "shape": list(a.shape), "offset": off})
            off += a.size
    import base64
    json.dump({"dtype": "float16", "base64": base64.b64encode(b"".join(parts)).decode()}, open(f"{out}/weights.json", "w"))
    json.dump({"classes": CLASSES, "input": [H, W], "layers": [{"name": n, "kind": k, "shape": list(s)} for n, k, s in LAYERS],
               "tensors": meta, "dtype": "float16"}, open(f"{out}/model.json", "w"))
    np.savez(f"{out}/params_f32.npz", **{f"{n}.{t}": np.asarray(p[n][t]) for n, _, _ in LAYERS for t in ("w", "b")})
    print("exported", off, "params", flush=True)
