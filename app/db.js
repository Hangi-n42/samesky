// Trips live on the device first (IndexedDB). The network only carries copies.
let ready;
const db = () => ready ||= new Promise((res, rej) => {
  const r = indexedDB.open('samesky', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('trips', { keyPath: 'id' }); r.result.createObjectStore('photos'); };
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const run = async (store, mode, f) => {
  const tx = (await db()).transaction(store, mode), q = f(tx.objectStore(store));
  return new Promise((res, rej) => { tx.oncomplete = () => res(q?.result); tx.onerror = tx.onabort = () => rej(tx.error); });
};
export const allTrips = () => run('trips', 'readonly', s => s.getAll());
export const getTrip = id => run('trips', 'readonly', s => s.get(id));
export const putTrip = t => run('trips', 'readwrite', s => s.put(t));
export const dropTrip = id => run('trips', 'readwrite', s => s.delete(id));
export const getPhoto = id => run('photos', 'readonly', s => s.get(id));
export const putPhoto = (id, bytes) => run('photos', 'readwrite', s => s.put(bytes, id));
export const dropPhoto = id => run('photos', 'readwrite', s => s.delete(id));
/** Ask the browser not to clear this under storage pressure. */
export const persist = () => navigator.storage?.persist?.().catch(() => {});
