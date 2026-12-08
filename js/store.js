// Everything saved stays on this device (IndexedDB). If storage isn't available the app
// still works, it just won't remember between visits.
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    try { const r = indexedDB.open('sinkling', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }
    catch (e) { rej(e); }
  });
  return dbp;
}
export async function get(key, fallback = null) {
  try { const d = await db(); return await new Promise(res => { const q = d.transaction('kv').objectStore('kv').get(key); q.onsuccess = () => res(q.result ?? fallback); q.onerror = () => res(fallback); }); }
  catch { return fallback; }
}
export async function set(key, value) {
  try { const d = await db(); await new Promise(res => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(value, key); t.oncomplete = res; t.onerror = res; }); return true; }
  catch { return false; }
}
