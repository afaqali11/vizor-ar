// One library for everything the tools save (measurements, remembered spots, fit checks), kept on this phone in IndexedDB.
const DB = 'vizor-space', STORE = 'items';
let dbP;
function db() {
  return (dbP ??= new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  }));
}
const tx = async (mode, fn) => { const d = await db(); return new Promise((ok, no) => { const t = d.transaction(STORE, mode), s = t.objectStore(STORE), r = fn(s); t.oncomplete = () => ok(r?.result); t.onerror = () => no(t.error); }); };
export const save = item => { const id = item.id || crypto.randomUUID?.() || String(Date.now() + Math.random()); return tx('readwrite', s => s.put({ at: Date.now(), ...item, id })); };
export const remove = id => tx('readwrite', s => s.delete(id));
export const get = id => tx('readonly', s => s.get(id));
export async function list() { const all = await tx('readonly', s => s.getAll()); return (all || []).sort((a, b) => b.at - a.at); }
export function when(t) {
  const d = new Date(t), now = new Date(), day = 864e5, diff = (now - d) / day;
  if (diff < 1 && now.getDate() === d.getDate()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (diff < 7) return d.toLocaleDateString([], { weekday: 'short' }) + ' ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}
