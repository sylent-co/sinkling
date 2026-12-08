# Sinkling

**Your handwriting, from one photo.** Write a short card on paper, take a picture, and Sinkling learns your letters. Then type anything and get a page that looks handwritten by you, with real ink strokes on real-looking paper.

Everything runs in your browser. No server, no account, no AI API. Your handwriting never leaves your device.

## How it works

1. **Teach.** You write the sample card (four lowercase pangrams, two uppercase ones, digits and punctuation) and upload a photo.
2. **Find the ink.** Sinkling estimates the paper colour under every pixel, divides it out, and is left with ink alone. It then finds each mark, joins i-dots and broken strokes, works out the text lines, the baseline of each line and your x-height.
3. **Read the letters.** Each mark is scaled so your x-height is 12 px and placed on a fixed baseline in a 40×32 frame. A small convolutional network (about 200k parameters, 0.4 MB) reads it. Because size and baseline position are kept in the frame, it can tell `o` from `O` and `,` from `'`.
4. **Line up with the card.** Since Sinkling knows what you were asked to write, it uses dynamic programming to match the model's guesses to the expected text. This fixes most of the model's mistakes and handles specks, skipped letters, touching letters and letters written in two strokes.
5. **Check.** You see every letter with its label and can fix or remove any of them.
6. **Write.** Text is laid out on the lines of the paper. Every repeated letter cycles through all the copies you wrote, and each one gets a slight change of tilt, size, baseline and ink pressure, so no two pages come out the same. Letters are multiplied onto the paper, so pen colour and texture are kept.

You can save your handwriting as a `.sinkling.json` file and load it later.

## The model

| | |
|---|---|
| Architecture | conv 16 → conv 32 → conv 32 → conv 64 → dense 128 → 75 classes (206k parameters) |
| Classes | a–z, A–Z, 0–9, `. , ! ? ' - / & @ ( ) : ;` |
| Training data | about 128k glyphs rendered from about 75 open-licensed handwriting fonts (Google Fonts), with random slant, rotation, stretching, elastic wobble, stroke thickening and thinning, blur, noise and touching neighbours |
| Training | JAX on CPU, around 25 minutes |
| Runtime | plain JavaScript (`js/model.js`), no libraries, float16 weights |

The model never sees real handwriting during training. On a real handwritten note it had never seen, it reads **81%** of letters exactly right (**90%** ignoring case). Lined up with the text that was written, the app labels **288 of 289** letters correctly with no help from the user. See `train/README.md` for details and how to reproduce them.

## Run it

It's a static site with no build step:

```bash
git clone https://github.com/sylent-co/sinkling
cd sinkling
python3 -m http.server 8000   # then open http://localhost:8000
```

To host it on GitHub Pages: open Settings → Pages, set Source to "Deploy from a branch", and choose `main` / root.

## Project layout

```
index.html, css/app.css     the app
js/extract.js               paper and ink separation, letter finding, lines, baselines, model input
js/model.js                 the CNN, implemented directly in JS
js/align.js                 matching guesses to the expected text
js/pack.js                  cutting letters into a handwriting file
js/paper.js                 drawn paper, or ruled-line detection on a photo of your own blank page
js/write.js                 layout and ink rendering
model/                      trained weights (float16, base64 JSON) and metadata
train/                      data generation, training and export (Python)
```

## Limits

- Print handwriting works best. Joined-up cursive isn't supported yet.
- Letters that touch each other on the card get left out. You'll see them under "Not used".
- Missing characters leave a gap. Some capitals have stand-ins drawn from the lowercase letter.

## Please use it for your own handwriting

Sinkling is for writing in **your own** hand. Don't use it to imitate someone else's handwriting or signature.

## License

MIT. The fonts used for training are under the SIL Open Font License or Apache 2.0 and aren't redistributed here.
