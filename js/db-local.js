// IndexedDB storage. Everything lives on the device.
//   entries:   one per species / mineral   { id, category, name, sci, taxonId, createdAt }
//   sightings: one per time you saw it     { id, entryId, date, lat, lng, acc, place, notes, hasPhoto, thumb }
//   photos:    full-size photo per sighting { id (= sighting id), blob }

const DB_NAME = 'envirodex';
const DB_VERSION = 1;
const STORES = ['entries', 'sightings', 'photos'];
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('entries')) d.createObjectStore('entries', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('sightings')) {
          d.createObjectStore('sightings', { keyPath: 'id' }).createIndex('entryId', 'entryId');
        }
        if (!d.objectStoreNames.contains('photos')) d.createObjectStore('photos', { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

const wrap = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = (t) => new Promise((res, rej) => {
  t.oncomplete = () => res();
  t.onerror = () => rej(t.error);
  t.onabort = () => rej(t.error || new Error('Transaction aborted'));
});

export async function getAll(store) {
  const d = await open();
  return wrap(d.transaction(store).objectStore(store).getAll());
}

export async function get(store, id) {
  const d = await open();
  return wrap(d.transaction(store).objectStore(store).get(id));
}

export async function put(store, value) {
  const d = await open();
  const t = d.transaction(store, 'readwrite');
  t.objectStore(store).put(value);
  return done(t);
}

/** Save a sighting and its photo together. photo: undefined = leave as is, null = remove, Blob = replace. */
export async function saveSighting(sighting, photo) {
  const d = await open();
  const t = d.transaction(['sightings', 'photos'], 'readwrite');
  t.objectStore('sightings').put(sighting);
  if (photo === null) t.objectStore('photos').delete(sighting.id);
  else if (photo) t.objectStore('photos').put({ id: sighting.id, blob: photo });
  return done(t);
}

export async function deleteSighting(id) {
  const d = await open();
  const t = d.transaction(['sightings', 'photos'], 'readwrite');
  t.objectStore('sightings').delete(id);
  t.objectStore('photos').delete(id);
  return done(t);
}

export async function deleteEntry(id) {
  const d = await open();
  const t = d.transaction(STORES, 'readwrite');
  t.objectStore('entries').delete(id);
  const photos = t.objectStore('photos');
  t.objectStore('sightings').index('entryId').openCursor(IDBKeyRange.only(id)).onsuccess = (e) => {
    const c = e.target.result;
    if (c) { photos.delete(c.primaryKey); c.delete(); c.continue(); }
  };
  return done(t);
}

/** Write many records at once (used by import). Existing ids are overwritten. */
export async function putMany({ entries = [], sightings = [], photos = [] }) {
  const d = await open();
  const t = d.transaction(STORES, 'readwrite');
  entries.forEach((v) => t.objectStore('entries').put(v));
  sightings.forEach((v) => t.objectStore('sightings').put(v));
  photos.forEach((v) => t.objectStore('photos').put(v));
  return done(t);
}

export async function clearAll() {
  const d = await open();
  const t = d.transaction(STORES, 'readwrite');
  STORES.forEach((s) => t.objectStore(s).clear());
  return done(t);
}
