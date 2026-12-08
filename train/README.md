# Training Sinkling's letter model

The model in `../model/` was made with these scripts. Training takes about 25 minutes on a 2-core CPU, with no GPU needed.

```bash
pip install -r requirements.txt
./fetch_fonts.sh fonts                  # sparse checkout of ~75 open-licensed handwriting fonts from google/fonts
python make_data.py fonts data.npz 22   # ~128k synthetic glyphs, 40x32, line-normalized
EPOCHS=12 python train.py data.npz ../model
```

`train.py` also accepts an optional real-handwriting test set: `python train.py data.npz real.npz ../model`. `real.npz` holds `X` (uint8, N×40×32, normalized exactly as in `common.py`) and `Y` (class indices). It's used only for reporting and never for training.

## What the model sees

`common.normalize()` (and `normalize()` in `js/extract.js`, which must stay identical) maps a letter into a 40×32 frame where the writer's x-height is 12 px and the baseline is row 28. Because absolute size and vertical position survive, the network can use them: `o` vs `O`, `,` vs `'`, `p` vs `P`.

## Synthetic data

Each font and character pair is rendered, then randomly rotated (±9°), slanted (−0.35 to +0.25 shear), stretched, warped with a smooth elastic field, thickened or thinned, blurred and noised. The estimated x-height and baseline are also randomly shifted, so the model tolerates the small measuring errors the browser makes. 15% of samples get part of a neighbouring letter at the edge.

## Results

Held-out fonts (never trained on): **85.0%** exact, 88.9% ignoring case, 95.9% top-3.

Real handwriting (289 letters from one person's handwritten note; the model never saw real handwriting during training): **81.3%** exact, **90.3%** ignoring case, 92.7% top-3.

In the app, these guesses are aligned with the text the person was asked to write (`js/align.js`). On that same note, the full pipeline (finding letters, reading them, aligning) labels 288 of 289 letters correctly with no help from the user, and splits the touching ones apart.

## Ideas for v2

- Fine-tune on real handwriting (EMNIST, IAM) for better guesses in "let the model guess" mode.
- Generate missing letters in the writer's style with a one-shot model such as One-DM or DiffusionPen.
- Cursive: segmenting joined-up writing needs a different approach than finding separate blobs.
