# Sinkling

**Your handwriting, from one photo.** Take a picture of something you wrote. Sinkling learns your letters, then writes anything you type in your hand: on your own paper, in your own ink. It can also edit the photo itself: click a word, type a new one, and it's rewritten in place.

**Try it: [sinkling.vercel.app](https://sinkling.vercel.app)**

Everything runs on your device: a small neural network in plain JavaScript. No server, no account, no AI API. Your handwriting never leaves your device.

## What it does

- **Teach:** photograph the sample card, or any page you've written.
- **Check:** see every letter it found, or view all your copies of each letter in a row. Sinkling double-checks each label against the rest of your handwriting and flags the odd ones out with a one-tap suggestion. Fix one and every letter like it is fixed too.
- **Write:** type anything and download a page that looks handwritten.
  - **Ink:** your own pen colour, black, blue, red, green, or any colour you add. Your choices are remembered.
  - **Paper:** *your own page* (Sinkling erases your writing from the photo and rebuilds the ruled lines), lined, plain, grid, legal, or a photo of any blank paper. Your papers are remembered.
- **Edit my photo:** click any word in your photo and type something else. It's rewritten in your hand, on the same line, using letters from the same page. The rest of the line slides over, and if it no longer fits, the end moves down to the empty line below.

## What's new here

| | |
|---|---|
| **Learns your handwriting on the device** | After you check the letters, the network's last layer is retrained in your browser on your own letters (about a second). On a real note, learning from the first half lifted the second half from **77% to 93%** for the network alone, and **95%** (99% ignoring case) with the dictionary. An unusual "r" went from **0/10 to 9/10**. |
| **Teaches itself while reading** | If you don't say what you wrote, Sinkling reads whole words with a 30k-word dictionary, learns from the words it's sure of, and reads again. Reading a note it had never seen, with no text and no help: **93%** of letters right (96% ignoring case), up from 81% for the network alone. |
| **Double-checks itself** | Every label is cross-checked by a model trained on the rest of your letters (5 folds, on the device). Doubtful copies are flagged with a suggested letter and kept out of your writing unless you confirm them. Reading a note with no text given, one tap per suggestion brings it from 93% to 94% (98% ignoring case). |
| **Rebuilds your paper** | Ink is removed and the paper filled in from its surroundings. Ruled lines are found, straightened against their neighbours, and redrawn through the gaps from the line's own visible pixels. |
| **Real ink, not a font** | Letters are cut from your photo as ink-only multiply maps, so pen texture and pressure survive. Each repeated letter rotates through all your copies, with small changes in tilt, size, baseline and pressure. |

## How it works

1. **Separate ink from paper:** estimate the paper colour under every pixel and divide it out. Printed ruled lines (long, faint, nearly horizontal) are wiped so they never join letters together.
2. **Find letters:** connected marks, with i-dots and two-stroke letters joined. Then text lines, baselines, the x-height, and words (Otsu's method on gap sizes).
3. **Read:** each letter is scaled so its x-height is 12 px on a fixed baseline in a 40×32 frame, then read by a 206k-parameter CNN.
4. **Line up:** if the text is known (the sample card is recognised automatically), dynamic programming matches the model's guesses to it, handling specks, missed letters, touching letters (cut apart at their thinnest point) and letters drawn in two pieces.
5. **Learn:** confirmed letters retrain the last layer on the device. The result is saved with your handwriting.
6. **Write or edit:** layout on the paper's lines, multiply-composited ink, optional recolouring.

## The model

| | |
|---|---|
| Architecture | conv 16 → conv 32 → conv 32 → conv 64 → dense 128 → 75 classes (206k parameters, 0.4 MB float16) |
| Training data | ~140k glyphs from ~75 open-licensed handwriting fonts. Half are redrawn as pen strokes (centre line plus even width and uneven pressure), then slanted, rotated, stretched, warped, thickened or thinned, blurred and noised |
| Training | JAX on CPU, about 40 minutes, see `train/` |
| Runtime | plain JavaScript (`js/model.js`), about 5 ms per letter, matches the Python reference to 1e-5 |

## Run it

A static site with no build step:

```bash
git clone https://github.com/sylent-co/sinkling && cd sinkling
python3 -m http.server 8000      # open http://localhost:8000
```

For GitHub Pages: Settings → Pages → Deploy from a branch → `main` / root.

## Files

```
index.html, css/app.css   the app
js/extract.js             ink vs paper, ruled-line removal, letters, lines, baselines, words, model input
js/model.js               the CNN in plain JS, plus on-device learning of the last layer
js/lexicon.js             word reading with a dictionary
js/align.js               matching guesses to known text
js/pack.js                cutting letters into a handwriting file
js/paper.js               drawn papers, your own page with writing erased, photos of blank paper
js/write.js               layout, ink colours, rendering
js/edit.js                rewriting words inside the photo
js/store.js               remembering handwriting, inks and papers on this device (IndexedDB)
model/                    weights, metadata, word list
train/                    data generation and training (Python)
```

## Limits

- Print handwriting works best; joined-up cursive isn't supported yet.
- Characters you never wrote leave a gap; write the sample card to get all 75.
- Very dark or uneven photos make the erased paper less convincing.

## Please use it for your own handwriting

Sinkling is for writing in **your own** hand. Don't use it to imitate someone else's handwriting or signature, or to pass off generated notes as something they're not.

## License

MIT. Training fonts are under the SIL Open Font License or Apache 2.0 and aren't redistributed. The word list comes from [wordfreq](https://github.com/rspeer/wordfreq) (Apache 2.0).
