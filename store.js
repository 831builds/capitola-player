// Keeps the game and the saves on this phone.
let db;
const open = () => db ??= new Promise((ok, no) => { const q = indexedDB.open('capitola', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
export async function get(key) { const d = await open(); return new Promise((ok, no) => { const q = d.transaction('kv').objectStore('kv').get(key); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }); }
// All changes in one call happen together or not at all. A value of null removes the entry.
export async function put(entries) {
  const d = await open();
  return new Promise((ok, no) => { const t = d.transaction('kv', 'readwrite', { durability: 'strict' }), s = t.objectStore('kv'); for (const [k, v] of Object.entries(entries)) v === null ? s.delete(k) : s.put(v, k); t.oncomplete = () => ok(); t.onerror = t.onabort = () => no(t.error); });
}
