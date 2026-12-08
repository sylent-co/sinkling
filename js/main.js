import { loadWork, analyze } from './extract.js';
import { loadModel } from './model.js';
import { alignToText, bestGuess } from './align.js';
import { buildPack, packToJSON, packFromJSON } from './pack.js';
import { drawnPaper, photoPaper } from './paper.js';
import { layout, paint, indexPack, fallbackFor } from './write.js';

const $ = id => document.getElementById(id);
export const SAMPLE = `the quick brown fox jumps over the lazy dog
pack my box with five dozen liquor jugs
sphinx of black quartz, judge my vow
how vexingly quick daft zebras jump!
THE QUICK BROWN FOX JUMPS OVER THE LAZY DOG
PACK MY BOX WITH FIVE DOZEN LIQUOR JUGS
0123456789 0123456789 0123456789
. , ! ? ' - / & @ ( ) : ;`;
$('sample').textContent = SAMPLE;

const S = { model: null, an: null, work: null, probs: null, labels: null, pack: null, paper: null, pages: [], cur: 0, seed: 0, dl: null };
if (window.claude && window.claude.use) window.claude.use('downloads').then(d => { S.dl = d; }).catch(() => {});

// ---------- navigation ----------
function go(n) {
  for (const k of [1, 2, 3]) { $('s' + k).hidden = k !== n; const b = document.querySelector(`[data-step="${k}"]`); if (k === n) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); }
  window.scrollTo({ top: 0 });
}
document.querySelectorAll('[data-step]').forEach(b => b.onclick = () => go(+b.dataset.step));
const enable = n => { document.querySelector(`[data-step="${n}"]`).disabled = false; };
const status = (t, err) => { const s = $('status1'); s.textContent = t; s.classList.toggle('err', !!err); };

$('copySample').onclick = async () => { try { await navigator.clipboard.writeText(SAMPLE); $('copySample').textContent = 'Copied'; } catch { $('copySample').textContent = 'Select the text to copy'; } };
$('mode').onchange = () => { $('custom').hidden = $('mode').value !== 'custom'; };

loadModel('model/').then(m => { S.model = m; status('Ready. Add a photo of your handwriting.'); }).catch(e => { status('Could not load the letter model.', true); console.error(e); });

// ---------- step 1: read the photo ----------
const drop = $('drop');
drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('photo').click(); } });
['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) readPhoto(f); });
$('photo').onchange = e => { const f = e.target.files[0]; if (f) readPhoto(f); };
const tick = () => new Promise(r => setTimeout(r, 0));

async function readPhoto(file) {
  if (!S.model) { status('The letter model is still loading, try again in a moment.', true); return; }
  try {
    status('Finding the ink…'); await tick();
    S.work = await loadWork(file);
    S.an = analyze(S.work);
    const n = S.an.blobs.length;
    if (n < 5) { status('No handwriting found. Try a sharper photo with darker ink.', true); return; }
    $('reading').hidden = false; drawOverlay();
    S.probs = [];
    for (let i = 0; i < n; i++) {
      S.probs.push(S.model.probs(S.an.blobs[i].norm));
      if (i % 12 === 0) { status(`Reading letters… ${i + 1} of ${n}`); drawOverlay(i + 1); await tick(); }
    }
    const mode = $('mode').value, text = mode === 'card' ? SAMPLE : mode === 'custom' ? $('custom').value : '';
    S.labels = text.trim() ? alignToText(S.an.blobs, S.probs, S.model.classes, text, S.an.medW, S.an.xh) : bestGuess(S.probs, S.model.classes);
    S.labels.forEach((L, i) => { const k = S.model.classes.indexOf(L.label); L.p = k >= 0 ? S.probs[i][k] : 0; L.top = S.model.classes[S.probs[i].indexOf(Math.max(...S.probs[i]))]; });
    // a letter the model disagrees with every time is just how this person writes it, not a mistake
    const byLab = {}; S.labels.forEach(L => { if (L.kind === 'match') (byLab[L.label] ||= []).push(L); });
    for (const ls of Object.values(byLab)) { const bad = ls.filter(L => L.p < 0.02); if (ls.length >= 3 && bad.length >= 0.6 * ls.length) bad.forEach(L => { L.style = true; }); }
    drawOverlay(n, true);
    status(`Found ${n} letters.`);
    buildGrid(); enable(2); go(2);
  } catch (e) { console.error(e); status('Something went wrong reading that photo: ' + e.message, true); }
}

function drawOverlay(upto = 0, done = false) {
  const c = $('overlay'), an = S.an; c.width = an.W; c.height = an.H;
  const g = c.getContext('2d'); g.drawImage(S.work.canvas, 0, 0);
  g.lineWidth = Math.max(1.5, an.xh / 10); g.font = `700 ${Math.round(an.xh * 0.9)}px Manrope, sans-serif`; g.textBaseline = 'bottom';
  an.blobs.forEach((b, i) => {
    if (i >= upto) return;
    const L = done && S.labels[i];
    const col = !done ? 'rgba(43,58,166,.8)' : L.kind === 'skip' || L.kind === 'joined' ? 'rgba(150,155,175,.8)' : isWarn(L) ? 'rgba(220,110,20,.95)' : 'rgba(30,140,80,.9)';
    g.strokeStyle = col; g.strokeRect(b.x0 - 2, b.y0 - 2, b.x1 - b.x0 + 4, b.y1 - b.y0 + 4);
    const lab = done ? (L.label || '') : S.model.classes[S.probs[i].indexOf(Math.max(...S.probs[i]))];
    g.fillStyle = col; g.fillText(lab, b.x0, b.y0 - 3);
  });
}
const isWarn = L => L.kind === 'guess' ? L.conf < 0.5 : (L.kind === 'match' && L.p < 0.02 && !L.style);

// ---------- step 2: check ----------
function tileCanvas(b) {
  const c = document.createElement('canvas'), sz = 112; c.width = sz; c.height = sz;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, sz, sz);
  const w = b.x1 - b.x0, h = b.y1 - b.y0, k = Math.min((sz - 16) / w, (sz - 16) / h, 3);
  g.drawImage(S.work.canvas, b.x0 - 2, b.y0 - 2, w + 4, h + 4, (sz - w * k) / 2, (sz - h * k) / 2, (w + 4) * k, (h + 4) * k);
  return c;
}
function buildGrid() {
  const grid = $('grid'), grid2 = $('grid2'); grid.replaceChildren(); grid2.replaceChildren();
  let used = 0, warn = 0, off = 0;
  S.an.blobs.forEach((b, i) => {
    const L = S.labels[i]; const t = document.createElement('div');
    const unused = L.kind === 'skip' || L.kind === 'joined';
    t.className = 'tile' + (unused || L.drop ? ' off' : isWarn(L) ? ' warn' : '');
    const inp = document.createElement('input'); inp.value = L.label || ''; inp.maxLength = 2; inp.title = 'One letter, or two if they touch'; inp.setAttribute('aria-label', 'Letter');
    inp.oninput = () => { L.label = inp.value; L.kind = inp.value ? (L.kind === 'skip' ? 'guess' : L.kind) : 'skip'; L.conf = 1; L.p = 1; L.drop = false; };
    const btn = document.createElement('button');
    const sync = () => { btn.textContent = L.drop || unused && !L.label ? 'use' : 'remove'; t.classList.toggle('off', !!L.drop); };
    btn.onclick = () => { L.drop = !L.drop; if (!L.drop && !L.label) inp.focus(); sync(); };
    sync();
    t.append(tileCanvas(L.kind === 'join' ? merged(b, S.an.blobs[L.with]) : b), inp, btn);
    if (unused) { grid2.append(t); off++; } else { grid.append(t); used++; if (isWarn(L)) warn++; }
  });
  $('summary').textContent = `${used} letters ready${warn ? `, ${warn} worth a look (orange)` : ''}. Type over any wrong label, or remove a letter that came out badly. Two letters in one box were written touching; they get cut apart. ${off} marks weren't used.`;
  $('unusedSum').textContent = `Not used (${off})`;
}
const merged = (a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
$('back1').onclick = () => go(1);
$('useLetters').onclick = () => { S.pack = buildPack(S.an, S.labels); startWriting(); };

// ---------- load / save handwriting file ----------
$('loadPack').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  try { S.pack = await packFromJSON(await f.text()); startWriting(); } catch (err) { status('That file is not a Sinkling handwriting file.', true); }
};
$('savePack').onclick = async () => save('my-handwriting.sinkling.json', new Blob([packToJSON(S.pack)], { type: 'application/json' }));

// ---------- step 3: write ----------
async function startWriting() {
  if (!S.paper) S.paper = drawnPaper('ruled');
  setupPaper(); enable(3); go(3); chips(); update();
}
function setupPaper() {
  const c = $('cv'); c.width = S.paper.W; c.height = S.paper.H;
  $('start').replaceChildren(...S.paper.lines.map((_, i) => { const o = document.createElement('option'); o.value = i; o.textContent = 'Line ' + (i + 1); return o; }));
  $('start').value = Math.min(1, S.paper.lines.length - 1);
}
$('paper').onchange = async () => {
  const v = $('paper').value;
  if (v === 'photo') { $('paperFile').click(); return; }
  S.paper = drawnPaper(v); setupPaper(); update();
};
$('paperFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  S.paper = await photoPaper(f); setupPaper(); update();
  if (!S.paper.detected) note([['w', "Couldn't find printed lines on that paper, so the text follows evenly spaced invisible lines."]]);
};
let timer = 0; const later = () => { clearTimeout(timer); timer = setTimeout(update, 120); };
$('txt').addEventListener('input', later); $('loose').addEventListener('input', later); $('start').onchange = update;
$('repick').onclick = () => { S.seed++; update(); };
$('prev').onclick = () => { if (S.cur > 0) { S.cur--; update(); } };
$('next').onclick = () => { if (S.cur < S.pages.length - 1) { S.cur++; update(); } };
function note(n) { $('notes').replaceChildren(...n.map(([k, t]) => { const p = document.createElement('p'); p.className = k; p.textContent = t; return p; })); }
function update() {
  if (!S.pack) return;
  const L = layout($('txt').value, S.pack, S.paper, { startLine: +$('start').value, loose: +$('loose').value, seed: S.seed });
  S.pages = L.pages; S.cur = Math.min(S.cur, S.pages.length - 1);
  paint($('cv').getContext('2d'), S.paper, S.pages[S.cur]);
  $('pager').hidden = S.pages.length < 2; $('pgl').textContent = `Page ${S.cur + 1} of ${S.pages.length}`;
  $('dl').textContent = S.pages.length > 1 ? `Download ${S.pages.length} pages (.zip)` : 'Download page (.jpg)';
  const n = [];
  if (L.missing.length) n.push(['w', 'Not in your handwriting yet: ' + L.missing.map(c => `“${c}”`).join(' ') + '. These leave a gap; add them by writing the card again.']);
  if (L.over) n.push(['w', 'One word is longer than a whole line.']);
  note(n);
}
function chips() {
  const by = indexPack(S.pack), set = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,!?\'-/&@():;'.split('');
  $('chips').replaceChildren(...set.map(c => { const s = document.createElement('span'); s.textContent = c; const f = fallbackFor(c);
    s.className = by[c] ? '' : f && by[f.src] ? 'near' : 'miss'; s.title = by[c] ? `${by[c].length} copies` : s.className === 'near' ? 'stand-in' : 'missing'; return s; }));
}
const toBlob = () => new Promise(r => $('cv').toBlob(r, 'image/jpeg', 0.93));
async function save(filename, blob) {
  if (S.dl) { try { await S.dl.save({ filename, data: blob }); note([['g', 'Saved ' + filename]]); } catch (e) { note([['w', e && e.code === 'declined' ? 'Download cancelled.' : 'Could not save here. Try opening Sinkling in a browser tab.']]); } return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.append(a); a.click(); a.remove();
}
$('dl').onclick = async () => {
  update();
  if (S.pages.length < 2) return save('handwritten-page.jpg', await toBlob());
  const zip = new JSZip(), ctx = $('cv').getContext('2d');
  for (let i = 0; i < S.pages.length; i++) { paint(ctx, S.paper, S.pages[i]); zip.file(`page-${i + 1}.jpg`, await toBlob()); }
  paint(ctx, S.paper, S.pages[S.cur]);
  save('handwritten-pages.zip', await zip.generateAsync({ type: 'blob' }));
};

window.__sinkling = S; // handy for debugging in the console
