// Match the letters found on the page to the text the person says they wrote.
// The model's guesses become costs; dynamic programming finds the cheapest way to
// pair blobs with characters, allowing for specks, skipped letters, two letters that
// touch (one blob) and one letter that broke in two (two blobs).

const SKIP_BLOB = 6.5, SKIP_CHAR = 6.5;

export function alignToText(blobs, probs, classes, text, medW, xh) {
  const chars = [...text].filter(c => !/\s/.test(c));
  const ci = chars.map(c => classes.indexOf(c));
  const n = blobs.length, m = chars.length, INF = 1e18;
  const D = new Float64Array((n + 1) * (m + 1)).fill(INF), B = new Int8Array((n + 1) * (m + 1));
  const at = (i, j) => i * (m + 1) + j;
  const cost = (i, j) => ci[j] < 0 ? 5 : -Math.log(Math.max(probs[i][ci[j]], 1e-4));
  const wide = i => (blobs[i].x1 - blobs[i].x0) > 1.4 * medW;
  const pairable = i => i + 1 < n && blobs[i].lineIndex === blobs[i + 1].lineIndex &&
    (blobs[i].x1 - blobs[i].x0) < 0.8 * medW && (blobs[i + 1].x1 - blobs[i + 1].x0) < 0.8 * medW &&
    blobs[i + 1].x0 - blobs[i].x1 < 0.35 * xh;
  D[0] = 0;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= m; j++) {
    const here = D[at(i, j)]; if (here >= INF) continue;
    const relax = (ii, jj, c, op) => { if (ii <= n && jj <= m && here + c < D[at(ii, jj)]) { D[at(ii, jj)] = here + c; B[at(ii, jj)] = op; } };
    if (i < n && j < m) relax(i + 1, j + 1, cost(i, j), 1);                 // blob = char
    if (i < n) relax(i + 1, j, SKIP_BLOB, 2);                               // speck / extra
    if (j < m) relax(i, j + 1, SKIP_CHAR, 3);                               // letter not found
    if (i < n && j + 1 < m) relax(i + 1, j + 2, wide(i) ? 4 : 9, 4);        // two touching letters
    if (j < m && pairable(i)) relax(i + 2, j + 1, 4 + Math.min(cost(i, j), cost(i + 1, j)) * 0.3, 5); // letter in two pieces
  }
  const res = blobs.map(() => ({ label: null, kind: 'skip' }));
  let i = n, j = m;
  while (i > 0 || j > 0) {
    const op = B[at(i, j)];
    if (op === 1) { res[i - 1] = { label: chars[j - 1], kind: 'match' }; i--; j--; }
    else if (op === 2) { i--; }
    else if (op === 3) { j--; }
    else if (op === 4) { res[i - 1] = { label: chars[j - 2] + chars[j - 1], kind: 'pair' }; i--; j -= 2; }
    else if (op === 5) { res[i - 2] = { label: chars[j - 1], kind: 'join', with: i - 1 }; res[i - 1] = { label: chars[j - 1], kind: 'joined' }; i -= 2; j--; }
    else break;
  }
  return res;
}

export function bestGuess(probs, classes) {
  return probs.map(p => { let k = 0; for (let i = 1; i < p.length; i++) if (p[i] > p[k]) k = i; return { label: classes[k], kind: 'guess', conf: p[k] }; });
}
