import { loadWork, analyze } from './extract.js';
import { loadModel, headToJSON, headFromJSON } from './model.js';
import { alignToText } from './align.js';
import { loadLexicon, readWord } from './lexicon.js';
import { buildPack, packToJSON, packFromJSON } from './pack.js';
import { drawnPaper, photoPaper, eraseWriting, paperToJSON, paperFromJSON } from './paper.js';
import { layout, paint, inked } from './write.js';
import { makeEditor } from './edit.js';
import * as store from './store.js';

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

const INKS = [{ id: 'orig', rgb: null, name: 'Your pen' }, { id: 'black', rgb: [34, 34, 44], name: 'Black' }, { id: 'blue', rgb: [30, 52, 150], name: 'Blue' }, { id: 'red', rgb: [178, 34, 44], name: 'Red' }, { id: 'green', rgb: [26, 110, 70], name: 'Green' }];
const DRAWN = [{ id: 'ruled', name: 'Lined' }, { id: 'plain', name: 'Plain' }, { id: 'grid', name: 'Grid' }, { id: 'yellow', name: 'Legal' }];
const S = { model: null, head: null, work: null, an: null, embs: null, probs: null, labels: null, pack: null, clean: null,
  papers: [], paperId: null, inks: [], inkId: 'orig', pages: [], cur: 0, seed: 0, mode: 'new', editor: null, edits: new Map(), dl: null, filter: 'check' };
if (window.claude && window.claude.use) window.claude.use('downloads').then(d => { S.dl = d; }).catch(() => {});

// ---------- helpers ----------
const tick = () => new Promise(r => setTimeout(r, 0));
const status = (t, err) => { const s = $('status1'); s.textContent = t; s.classList.toggle('err', !!err); };
let toastT = 0;
function toast(t) { let el = document.querySelector('.toast'); if (!el) { el = document.createElement('div'); el.className = 'toast'; document.body.append(el); } el.textContent = t; el.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { el.hidden = true; }, 2600); }
function go(n) {
  for (const k of [1, 2, 3]) { $('s' + k).hidden = k !== n; const b = document.querySelector(`[data-step="${k}"]`); if (k === n) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); }
  window.scrollTo({ top: 0 });
}
document.querySelectorAll('[data-step]').forEach(b => b.onclick = () => go(+b.dataset.step));
const enable = n => { document.querySelector(`[data-step="${n}"]`).disabled = false; };
async function save(filename, blob) {
  if (S.dl) { try { await S.dl.save({ filename, data: blob }); toast('Saved'); } catch (e) { if (!(e && e.code === 'declined')) toast('Could not save here'); } return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.append(a); a.click(); a.remove();
}
const cos = (a, b) => { let d = 0, x = 0, y = 0; for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; } return d / (Math.sqrt(x * y) || 1); };

// ---------- startup ----------
$('copySample').onclick = async () => { try { await navigator.clipboard.writeText(SAMPLE); toast('Copied'); } catch { toast('Select the text to copy it'); } };
$('otherToggle').onclick = () => { const t = $('custom'); t.hidden = !t.hidden; $('otherToggle').setAttribute('aria-expanded', String(!t.hidden)); if (!t.hidden) t.focus(); };
Promise.all([loadModel('model/'), loadLexicon('model/words.json')]).then(([m]) => { S.model = m; status(''); }).catch(e => { status('Could not load the letter model.', true); console.error(e); });
(async () => {
  S.inks = await store.get('inks', []);
  const prefs = await store.get('prefs', {}); if (prefs.ink) S.inkId = prefs.ink;
  if (await store.get('style')) $('continueSaved').hidden = false;
})();

// ---------- step 1: read a photo ----------
const drop = $('drop');
drop.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('photo').click(); } });
['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) readPhoto(f); });
$('photo').onchange = e => { const f = e.target.files[0]; if (f) readPhoto(f); e.target.value = ''; };

async function readPhoto(file) {
  if (!S.model) { status('Still loading, one moment…', true); return; }
  try {
    status('Finding the ink…'); await tick();
    S.work = await loadWork(file); S.an = analyze(S.work); S.edits = new Map(); S.clean = null;
    const n = S.an.blobs.length;
    if (n < 5) { status('No handwriting found. Try a sharper photo with darker ink.', true); return; }
    $('reading').hidden = false; S.embs = []; S.probs = [];
    for (let i = 0; i < n; i++) {
      const e = S.model.embed(S.an.blobs[i].norm); S.embs.push(e); S.probs.push(S.model.probsFromEmbed(e, S.head));
      if (i % 10 === 0) { status(`Reading… ${i + 1}/${n}`); $('barFill').style.width = (100 * i / n) + '%'; drawOverlay(i + 1); await tick(); }
    }
    $('barFill').style.width = '100%';
    const custom = $('custom').hidden ? '' : $('custom').value.trim();
    S.labels = custom ? align(custom) : (tryCard() || readFree());
    status('Double-checking…'); await tick();
    selfCheck();
    drawOverlay(n, true);
    status('');
    S.filter = S.labels.some(isWarn) ? 'check' : 'all';
    buildGrid(); enable(2); go(2);
  } catch (e) { console.error(e); status('Something went wrong with that photo: ' + e.message, true); }
}
function align(text) {
  const L = alignToText(S.an.blobs, S.probs, S.model.classes, text, S.an.medW, S.an.xh);
  L.forEach((x, i) => { const k = S.model.classes.indexOf(x.label); x.p = k >= 0 ? S.probs[i][k] : 0; });
  // a letter the model disagrees with every time is just how this person writes it
  const by = {}; L.forEach(x => { if (x.kind === 'match') (by[x.label] ||= []).push(x); });
  for (const ls of Object.values(by)) { const bad = ls.filter(x => x.p < 0.02); if (ls.length >= 3 && bad.length >= 0.6 * ls.length) bad.forEach(x => { x.style = true; }); }
  return L;
}
// did they write the sample card? If most marks line up with it, yes.
function tryCard() {
  const L = align(SAMPLE), m = L.filter(x => x.kind === 'match');
  const good = m.filter(x => x.p > 0.02).length;
  return m.length > 0.6 * L.length && good > 0.5 * L.length ? L : null;
}
// free reading: whole words with a dictionary, then teach itself from the words it is sure of and read again
function readFree() {
  const cls = S.model.classes, argmax = p => cls[p.indexOf(Math.max(...p))];
  const pass = probs => {
    const out = S.an.blobs.map((_, i) => ({ label: argmax(probs[i]), kind: 'guess', sure: false }));
    const P = ['.', ',', "'", '!', '?', ':', ';'].map(c => cls.indexOf(c));
    const isMark = bi => { const b = S.an.blobs[bi]; return (b.y1 - b.y0) < 0.45 * S.an.xh && (b.x1 - b.x0) < 0.5 * S.an.xh; };
    for (const w of S.an.words) {
      // small marks at the ends of a word are punctuation, not letters
      let a = 0, z = w.blobs.length; while (z > a + 1 && isMark(w.blobs[z - 1])) z--; while (a < z - 1 && isMark(w.blobs[a])) a++;
      for (const bi of [...w.blobs.slice(0, a), ...w.blobs.slice(z)]) { let k = P[0]; for (const q of P) if (probs[bi][q] > probs[bi][k]) k = q; out[bi] = { label: cls[k], kind: 'guess', sure: false }; }
      const core = w.blobs.slice(a, z), r = readWord(core.map(i => probs[i]), cls), chars = [...r.text];
      core.forEach((bi, k) => { if (chars[k] !== undefined) out[bi] = { label: chars[k], kind: 'guess', sure: r.known && chars.length >= 3 }; });
    }
    return out;
  };
  let probs = S.probs, out = pass(probs);
  for (let round = 0; round < 2; round++) {
    const X = [], Y = []; out.forEach((L, i) => { if (L.sure) { X.push(S.embs[i]); Y.push(L.label); } });
    if (X.length < 25) break;
    const h = S.model.trainPersonal(X, Y, { epochs: 120, lr: 0.15, l2: 0.01 });
    probs = S.embs.map(e => S.model.probsFromEmbed(e, h)); out = pass(probs);
  }
  S.probs = probs;
  return out.map((L, i) => { const k = cls.indexOf(L.label), p = k >= 0 ? probs[i][k] : 0; return { ...L, conf: L.sure ? Math.max(p, 0.6) : p, p }; });
}
const isWarn = L => !L.fixed && !L.drop && (L.doubt || (L.kind === 'guess' ? L.conf < 0.5 : (L.kind === 'match' && L.p < 0.02 && !L.style)));
const unusedKind = L => L.kind === 'skip' || L.kind === 'joined';

// Cross-check every label against the rest of this person's handwriting: learn from 4/5 of the
// letters, look at the other 1/5, five times. A copy that its own neighbours say is a different
// letter is flagged for a look (and kept out of the writing unless confirmed).
function selfCheck() {
  const cls = S.model.classes, items = [];
  S.labels.forEach((L, i) => { delete L.doubt; if (!unusedKind(L) && L.label && L.label.length === 1 && cls.includes(L.label)) items.push(i); });
  const count = {}; items.forEach(i => { count[S.labels[i].label] = (count[S.labels[i].label] || 0) + 1; });
  if (items.length < 30) return;
  for (let f = 0; f < 5; f++) {
    const tr = items.filter((_, k) => k % 5 !== f), te = items.filter((_, k) => k % 5 === f);
    const h = S.model.trainPersonal(tr.map(i => S.embs[i]), tr.map(i => S.labels[i].label), { epochs: 80, lr: 0.2, l2: 0.005 });
    for (const i of te) {
      const L = S.labels[i], p = S.model.probsFromEmbed(S.embs[i], h), k = cls.indexOf(L.label);
      let best = 0; for (let q = 1; q < p.length; q++) if (p[q] > p[best]) best = q;
      if (count[L.label] >= 3 && p[k] < 0.08 && p[best] > 0.6 && cls[best].toLowerCase() !== L.label.toLowerCase()) { L.doubt = true; L.alt = cls[best]; }
    }
  }
}

function drawOverlay(upto = 0, done = false) {
  const c = $('overlay'), an = S.an; c.width = an.W; c.height = an.H;
  const g = c.getContext('2d'); g.drawImage(S.work.canvas, 0, 0);
  g.lineWidth = Math.max(1.5, an.xh / 10); g.font = `800 ${Math.round(an.xh * 0.85)}px Manrope, sans-serif`; g.textBaseline = 'bottom';
  an.blobs.forEach((b, i) => {
    if (i >= upto) return;
    const L = done && S.labels[i], col = !done ? 'rgba(43,58,166,.85)' : unusedKind(L) ? 'rgba(150,155,175,.7)' : isWarn(L) ? 'rgba(220,110,20,.95)' : 'rgba(30,140,80,.9)';
    g.strokeStyle = col; g.strokeRect(b.x0 - 2, b.y0 - 2, b.x1 - b.x0 + 4, b.y1 - b.y0 + 4);
    g.fillStyle = col; g.fillText(done ? (L.label || '') : S.model.classes[S.probs[i].indexOf(Math.max(...S.probs[i]))], b.x0, b.y0 - 3);
  });
}

// ---------- step 2: check ----------
function tileCanvas(b) {
  const c = document.createElement('canvas'), sz = 108; c.width = sz; c.height = sz;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, sz, sz);
  const w = b.x1 - b.x0, h = b.y1 - b.y0, k = Math.min((sz - 16) / w, (sz - 16) / h, 3);
  g.drawImage(S.work.canvas, b.x0 - 2, b.y0 - 2, w + 4, h + 4, (sz - w * k) / 2, (sz - h * k) / 2, (w + 4) * k, (h + 4) * k);
  return c;
}
const merged = (a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
function counts() {
  const used = S.labels.filter(L => !unusedKind(L) && !L.drop), warn = used.filter(isWarn).length;
  $('cOk').textContent = `${used.length - warn} ✓`; $('cWarn').textContent = warn ? `${warn} to check` : '';
}
function buildGrid() {
  const grid = $('grid'); grid.replaceChildren();
  $('fCheck').setAttribute('aria-pressed', String(S.filter === 'check')); $('fAll').setAttribute('aria-pressed', String(S.filter === 'all'));
  let show = S.labels.map((L, i) => i).filter(i => !unusedKind(S.labels[i]) && (S.filter === 'all' || isWarn(S.labels[i])));
  if (!show.length) { const e = document.createElement('div'); e.className = 'empty'; e.textContent = 'All good ✓'; grid.append(e); }
  grid.classList.toggle('byletter', S.filter === 'all');
  if (S.filter === 'all') { // one row per letter, odd ones first, so a stranger in the row stands out
    const order = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    const key = c => { const k = order.indexOf(c); return k < 0 ? 999 : k; };
    show.sort((a, b) => key(S.labels[a].label) - key(S.labels[b].label) || (isWarn(S.labels[b]) - isWarn(S.labels[a])));
  }
  let lastLab = null;
  for (const i of show) {
    if (S.filter === 'all' && S.labels[i].label !== lastLab) { lastLab = S.labels[i].label; const h = document.createElement('div'); h.className = 'rowlab'; h.textContent = lastLab || '?'; grid.append(h); }
    const L = S.labels[i], b = S.an.blobs[i], t = document.createElement('div');
    t.className = 'tile' + (L.drop ? ' off' : isWarn(L) ? ' warn' : '');
    const inp = document.createElement('input'); inp.value = L.label || ''; inp.maxLength = 2; inp.setAttribute('aria-label', 'Letter');
    if (L.doubt && !L.fixed) inp.title = `Looks more like “${L.alt}”`;
    const sug = L.doubt && !L.fixed && L.alt ? Object.assign(document.createElement('button'), { className: 'sug', textContent: '→ ' + L.alt, title: 'Use “' + L.alt + '”', onclick: () => relabel(i, L.alt) }) : null;
    inp.onchange = () => relabel(i, inp.value.trim());
    const x = document.createElement('button'); x.className = 'x'; x.textContent = L.drop ? '↺' : '✕'; x.title = L.drop ? 'Use it' : 'Don’t use this one';
    x.onclick = () => { L.drop = !L.drop; buildGrid(); counts(); };
    t.append(x, tileCanvas(L.kind === 'join' ? merged(b, S.an.blobs[L.with]) : b), inp); if (sug) t.append(sug);
    grid.append(t);
  }
  counts();
}
// fix one, fix every letter that looks the same and had the same wrong label
function relabel(i, v) {
  const L = S.labels[i], old = L.label;
  L.label = v; L.fixed = true; L.drop = !v; if (L.kind === 'skip') L.kind = 'guess';
  let more = 0;
  if (v && old && v !== old) S.labels.forEach((M, j) => { if (j !== i && !M.fixed && M.label === old && !unusedKind(M) && cos(S.embs[i], S.embs[j]) > 0.88) { M.label = v; M.fixed = true; more++; } });
  if (more) toast(`Also fixed ${more} like it`);
  buildGrid();
}
$('fCheck').onclick = () => { S.filter = 'check'; buildGrid(); };
$('fAll').onclick = () => { S.filter = 'all'; buildGrid(); };
$('useLetters').onclick = async () => {
  const btn = $('useLetters'); btn.disabled = true; btn.textContent = 'Learning your handwriting…'; await tick();
  try {
    learn(); await tick();
    const good = {}; S.labels.forEach(L => { if (!L.drop && !L.doubt && !unusedKind(L) && L.label) good[L.label] = (good[L.label] || 0) + 1; });
    const use = S.labels.map(L => (L.doubt && !L.fixed && good[L.label] >= 2) ? { ...L, drop: true } : L);
    S.pack = buildPack(S.an, use); await tick();
    btn.textContent = 'Making your paper…'; await tick();
    S.clean = eraseWriting(S.an, S.work);
    S.edits = new Map(); S.editor = null;
    await addPaper({ id: 'yours', name: 'Yours', paper: S.clean }, true);
    S.paperId = 'yours';
    await store.set('style', { letters: packToJSON(S.pack), head: headToJSON(S.head) });
    startWriting();
  } catch (e) { console.error(e); toast('Something went wrong: ' + e.message); }
  btn.disabled = false; btn.textContent = 'Looks good →';
};

// On-device learning: retrain the model's last layer on this person's confirmed letters.
function learn() {
  const X = [], Y = [];
  S.labels.forEach((L, i) => { if (!L.drop && !unusedKind(L) && L.label && L.label.length === 1) { X.push(S.embs[i]); Y.push(L.label); } });
  if (X.length < 20) return;
  const test = X.map((_, i) => i % 5 === 0), tr = X.filter((_, i) => !test[i]), trY = Y.filter((_, i) => !test[i]);
  const h = S.model.trainPersonal(tr, trY), cls = S.model.classes;
  let base = 0, pers = 0, n = 0;
  X.forEach((e, i) => { if (!test[i]) return; n++; const a = S.model.probsFromEmbed(e), b = S.model.probsFromEmbed(e, h);
    if (cls[a.indexOf(Math.max(...a))] === Y[i]) base++; if (cls[b.indexOf(Math.max(...b))] === Y[i]) pers++; });
  S.head = S.model.trainPersonal(X, Y);
  const pb = Math.round(100 * base / n), pp = Math.round(100 * pers / n);
  $('personal').textContent = pp > pb ? `Learned your handwriting · reads it ${pp}% right (was ${pb}%)` : 'Learned your handwriting';
  $('personal').hidden = false;
  S.learnStats = { base: pb, pers: pp, n };
}

// ---------- loading a saved handwriting ----------
async function useStyle(o) {
  S.pack = await packFromJSON(o.letters || o); S.head = headFromJSON(o.head); S.an = null; S.clean = null; S.editor = null;
  if (S.head) { $('personal').textContent = 'Using your learned handwriting'; $('personal').hidden = false; }
  startWriting();
}
$('continueSaved').onclick = async () => { const o = await store.get('style'); if (o) useStyle(o).catch(() => toast('Could not open it')); };
$('loadPack').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { await useStyle(JSON.parse(await f.text())); } catch { status('That isn’t a Sinkling handwriting file.', true); } };
$('saveStyle').onclick = () => save('my-handwriting.sinkling.json', new Blob([JSON.stringify({ sinkling: 2, letters: packToJSON(S.pack), head: headToJSON(S.head) })], { type: 'application/json' }));

// ---------- step 3: papers & inks ----------
async function addPaper(entry, persist) {
  S.papers = S.papers.filter(p => p.id !== entry.id); S.papers.unshift(entry);
  if (persist) { const saved = (await store.get('papers', [])).filter(p => p.id !== entry.id); saved.unshift({ id: entry.id, name: entry.name, data: paperToJSON(entry.paper) }); await store.set('papers', saved.slice(0, 5)); }
}
async function loadPapers() {
  if (!S.papers.some(p => p.drawn)) for (const d of DRAWN) S.papers.push({ id: d.id, name: d.name, drawn: true, paper: null });
  for (const s of await store.get('papers', [])) if (!S.papers.some(p => p.id === s.id)) { try { S.papers.splice(S.papers.findIndex(p => p.drawn), 0, { id: s.id, name: s.name, paper: await paperFromJSON(s.data) }); } catch {} }
}
const paperOf = e => e.paper || (e.paper = drawnPaper(e.id));
function thumb(p) { const c = document.createElement('canvas'); c.width = 46; c.height = 62; const g = c.getContext('2d'); const k = Math.max(46 / p.W, 62 / p.H); g.drawImage(p.canvas, (46 - p.W * k) / 2, (62 - p.H * k) / 2, p.W * k, p.H * k); return c; }
function renderPapers() {
  const box = $('papers'); box.replaceChildren();
  for (const e of S.papers) {
    const b = document.createElement('button'); b.className = 'pp'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(e.id === S.paperId)); b.title = e.name;
    const s = document.createElement('span'); s.textContent = e.name; b.append(thumb(paperOf(e)), s);
    b.onclick = () => { S.paperId = e.id; S.cur = 0; renderPapers(); update(); savePrefs(); };
    box.append(b);
  }
  const add = document.createElement('button'); add.className = 'pp add'; add.textContent = '+'; add.title = 'Use a photo of your own blank paper'; add.onclick = () => $('paperFile').click(); box.append(add);
}
$('paperFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return; e.target.value = '';
  const p = await photoPaper(f), id = 'photo-' + Date.now();
  await addPaper({ id, name: 'Photo', paper: p }, true); S.paperId = id; renderPapers(); update(); savePrefs();
  if (!p.detected) toast('No printed lines found, using even spacing');
};
function penColour() {
  if (!S.pack) return '#223';
  const sum = [0, 0, 0]; let n = 0;
  for (const g of S.pack.glyphs.slice(0, 60)) { const d = g.cv.getContext('2d').getImageData(0, 0, g.w, g.h).data; for (let i = 0; i < d.length; i += 8) { const L = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; if (L < 140) { sum[0] += d[i]; sum[1] += d[i + 1]; sum[2] += d[i + 2]; n++; } } }
  return n ? `rgb(${sum.map(v => Math.round(v / n)).join(',')})` : '#223';
}
const allInks = () => [...INKS, ...S.inks];
const curInk = () => { const k = allInks().find(i => i.id === S.inkId) || INKS[0]; return { rgb: k.rgb, strength: 1 }; };
function renderInks() {
  const box = $('inks'); box.replaceChildren(); const pen = penColour();
  for (const k of allInks()) {
    const b = document.createElement('button'); b.className = 'sw'; b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(k.id === S.inkId));
    b.title = k.name || 'Custom'; b.setAttribute('aria-label', b.title); b.style.background = k.rgb ? `rgb(${k.rgb.join(',')})` : `radial-gradient(circle, #fff 0 22%, ${pen} 24%)`;
    b.onclick = () => { S.inkId = k.id; renderInks(); update(); savePrefs(); };
    box.append(b);
  }
  const add = document.createElement('button'); add.className = 'sw add'; add.textContent = '+'; add.title = 'Add an ink colour'; add.setAttribute('aria-label', 'Add an ink colour'); add.onclick = () => $('colorPick').click(); box.append(add);
}
$('colorPick').onchange = async e => {
  const h = e.target.value, rgb = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), id = 'c' + h.slice(1);
  if (!S.inks.some(i => i.id === id)) { S.inks.push({ id, rgb, name: h }); S.inks = S.inks.slice(-5); await store.set('inks', S.inks); }
  S.inkId = id; renderInks(); update(); savePrefs();
};
const savePrefs = () => store.set('prefs', { ink: S.inkId });

// ---------- step 3: write ----------
async function startWriting() {
  await loadPapers();
  if (!S.paperId || !S.papers.some(p => p.id === S.paperId)) S.paperId = S.papers.some(p => p.id === 'yours') ? 'yours' : 'ruled';
  renderPapers(); renderInks(); enable(3); go(3);
  $('mEdit').disabled = !(S.an && S.clean); $('mEdit').title = $('mEdit').disabled ? 'Add a photo first' : '';
  setMode('new');
}
function setMode(m) {
  S.mode = m;
  $('mNew').setAttribute('aria-pressed', String(m === 'new')); $('mEdit').setAttribute('aria-pressed', String(m === 'edit'));
  for (const id of ['txt', 'papers', 'paperLab', 'looseLab', 'repick']) $(id).hidden = m === 'edit';
  $('editTip').hidden = m !== 'edit'; $('stage').classList.toggle('editing', m === 'edit'); $('wordEdit').hidden = true;
  $('resetEdits').hidden = m !== 'edit' || !S.edits.size;
  update();
}
$('mNew').onclick = () => setMode('new');
$('mEdit').onclick = () => { if (!$('mEdit').disabled) setMode('edit'); };

let timer = 0; const later = () => { clearTimeout(timer); timer = setTimeout(update, 120); };
$('txt').addEventListener('input', later); $('loose').addEventListener('input', later);
$('repick').onclick = () => { S.seed++; update(); };
$('prev').onclick = () => { if (S.cur > 0) { S.cur--; update(); } };
$('next').onclick = () => { if (S.cur < S.pages.length - 1) { S.cur++; update(); } };
function notes(list) { $('notes').replaceChildren(...list.map(t => { const p = document.createElement('p'); p.textContent = t; return p; })); }
function startLine(p) {
  if (p.kind === 'yours' && S.an && S.an.lines[0]) { const y = S.an.lines[0].base(p.W / 2); let k = 0; p.lines.forEach((L, i) => { if (Math.abs(L.y(p.W / 2) - y) < Math.abs(p.lines[k].y(p.W / 2) - y)) k = i; }); return k; }
  return p.kind === 'photo' ? 2 : 1;
}
let boxes = [];
function update() {
  if (!S.pack) return;
  const cv = $('cv'), ctx = cv.getContext('2d'), ink = curInk();
  if (S.mode === 'edit') {
    if (!S.editor) S.editor = makeEditor(S.an, S.labels, S.pack, S.clean);
    cv.width = S.an.W; cv.height = S.an.H;
    const r = S.editor.render(ctx, S.edits, ink, S.seed); boxes = r.boxes;
    $('pager').hidden = true; $('dl').textContent = 'Download';
    const n = []; if (r.missing.length) n.push('Not in your handwriting yet: ' + r.missing.join(' ')); if (r.over) n.push('That line is getting crowded.'); notes(n);
    $('resetEdits').hidden = !S.edits.size;
    return;
  }
  const paper = paperOf(S.papers.find(p => p.id === S.paperId) || S.papers[0]);
  cv.width = paper.W; cv.height = paper.H;
  const L = layout($('txt').value, S.pack, paper, { startLine: startLine(paper), loose: +$('loose').value, seed: S.seed });
  S.pages = L.pages; S.cur = Math.min(S.cur, S.pages.length - 1);
  paint(ctx, paper, S.pages[S.cur], S.pack, ink);
  $('pager').hidden = S.pages.length < 2; $('pgl').textContent = `${S.cur + 1} / ${S.pages.length}`;
  $('dl').textContent = S.pages.length > 1 ? `Download ${S.pages.length} pages` : 'Download';
  const n = []; if (L.missing.length) n.push('Not in your handwriting yet: ' + L.missing.join(' ')); if (L.over) n.push('One word is longer than a line.'); notes(n);
}

// click a word in the photo to rewrite it
$('cv').addEventListener('click', e => {
  if (S.mode !== 'edit') return;
  const cv = $('cv'), r = cv.getBoundingClientRect(), k = cv.width / r.width, x = (e.clientX - r.left) * k, y = (e.clientY - r.top) * k, pad = S.an.xh * 0.4;
  const b = boxes.find(b => x >= b.x0 - pad && x <= b.x1 + pad && y >= b.y0 - pad && y <= b.y1 + pad); if (!b) return;
  const inp = $('wordEdit'), word = S.editor.words[b.i];
  inp.value = S.edits.has(b.i) ? S.edits.get(b.i) : word.text;
  inp.style.left = Math.max(0, b.x0 / k - 8) + 'px'; inp.style.top = Math.max(0, b.y0 / k - 44) + 'px'; inp.style.width = Math.max(140, (b.x1 - b.x0) / k + 60) + 'px';
  inp.hidden = false; inp.dataset.i = b.i; inp.focus(); inp.select();
});
function commitWord() {
  const inp = $('wordEdit'); if (inp.hidden) return; inp.hidden = true;
  const i = +inp.dataset.i, v = inp.value.trim(), orig = S.editor.words[i].text;
  if (v === orig) S.edits.delete(i); else S.edits.set(i, v);
  update();
}
$('wordEdit').addEventListener('keydown', e => { if (e.key === 'Enter') commitWord(); if (e.key === 'Escape') { $('wordEdit').hidden = true; } });
$('wordEdit').addEventListener('blur', commitWord);
$('resetEdits').onclick = () => { S.edits = new Map(); update(); };

const toBlob = () => new Promise(r => $('cv').toBlob(r, 'image/jpeg', 0.93));
$('dl').onclick = async () => {
  update();
  if (S.mode === 'edit') return save('edited-note.jpg', await toBlob());
  if (S.pages.length < 2) return save('handwritten-page.jpg', await toBlob());
  const zip = new JSZip(), ctx = $('cv').getContext('2d'), paper = paperOf(S.papers.find(p => p.id === S.paperId));
  for (let i = 0; i < S.pages.length; i++) { paint(ctx, paper, S.pages[i], S.pack, curInk()); zip.file(`page-${i + 1}.jpg`, await toBlob()); }
  paint(ctx, paper, S.pages[S.cur], S.pack, curInk());
  save('handwritten-pages.zip', await zip.generateAsync({ type: 'blob' }));
};

window.__sinkling = S; // for the console and tests
