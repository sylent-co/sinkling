// Read whole words, not just letters: when the model is unsure about a letter, a
// dictionary of 30k common English words breaks the tie. Words it doesn't know
// (names, websites, numbers) keep the model's letter-by-letter reading.

let BY_LEN = null;
export async function loadLexicon(url = 'model/words.json') {
  const words = await (await fetch(url)).json();
  BY_LEN = new Map();
  words.forEach((w, rank) => { if (!BY_LEN.has(w.length)) BY_LEN.set(w.length, []); BY_LEN.get(w.length).push([w, Math.log(rank + 20)]); });
}

// probs: array (one per letter) of class probabilities. Returns { text, known } where known
// means the word was found in the dictionary.
export function readWord(probs, classes) {
  const L = probs.length, lp = probs.map(p => Array.from(p, v => Math.log(Math.max(v, 1e-6))));
  const raw = lp.map(row => { let k = 0; for (let i = 1; i < row.length; i++) if (row[i] > row[k]) k = i; return k; });
  const rawStr = raw.map(k => classes[k]).join(''), rawScore = raw.reduce((s, k, i) => s + lp[i][k], 0);
  // try the dictionary for anything that is mostly letters (a strange letter often reads as a digit)
  const letters = [...rawStr].filter(c => /[A-Za-z]/.test(c)).length;
  if (!BY_LEN || L < 2 || letters < L * 0.5 || /^[0-9]+$/.test(rawStr) || !BY_LEN.has(L)) return { text: rawStr, known: false };
  const lo = c => classes.indexOf(c), up = c => classes.indexOf(c.toUpperCase());
  const capFirst = classes[raw[0]] === classes[raw[0]].toUpperCase(), allCaps = L > 1 && rawStr === rawStr.toUpperCase();
  let best = null, bs = -Infinity;
  for (const [w, prior] of BY_LEN.get(L)) {
    let s = 0;
    for (let i = 0; i < L; i++) {
      const a = lp[i][lo(w[i])], b = up(w[i]) >= 0 ? lp[i][up(w[i])] : -99;
      s += (allCaps || (i === 0 && capFirst)) ? Math.max(a, b) : Math.max(a, b - 1.5);
    }
    s -= 0.6 * prior;
    if (s > bs) { bs = s; best = w; }
  }
  // take the dictionary word only if it explains the letters nearly as well as the raw reading
  if (best && bs > rawScore - 2.6 * L - 1) {
    const text = allCaps ? best.toUpperCase() : (capFirst ? best[0].toUpperCase() : best[0]) + best.slice(1);
    return { text, known: true };
  }
  return { text: rawStr, known: false };
}
