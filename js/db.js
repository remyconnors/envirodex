//let's connect to supabase

import { supabase } from './supabase.js';

// Supabase returns { data, error } instead of throwing. This turns an error into a
// thrown exception so route() can catch it and show it on screen.
function check({ data, error }) {
  if (error) throw error;
  return data;
}

// Where things live:
//   entries table:   { id, category, name, sci, taxonId, createdAt, user_id }
//   sightings table: { id, entryId, createdAt, date, lat, lng, acc, place, notes, origin,
//                      photo_path, thumb_path, user_id }
//   photos bucket:   <user id>/<sighting id>.jpg and <user id>/<sighting id>-thumb.jpg
// When sightings are loaded, each one also gets a temporary `thumbUrl` for display.
// The old browser-only (IndexedDB) storage is in db-local.js, used to move old data online.

const BUCKET = 'photos';
const URL_LIFETIME = 60 * 60 * 12; // signed photo links stay valid for 12 hours

// The columns each table actually has. Anything else on an object is left out when saving.
// user_id is deliberately missing: the database fills it in from whoever is signed in.
const ENTRY_COLUMNS = ['id', 'category', 'name', 'sci', 'taxonId', 'createdAt'];
const SIGHTING_COLUMNS = ['id', 'entryId', 'createdAt', 'date', 'lat', 'lng', 'acc',
  'place', 'notes', 'origin', 'photo_path', 'thumb_path'];

function pick(obj, keys) {
  return Object.fromEntries(keys.filter((k) => k in obj).map((k) => [k, obj[k]]));
}

async function currentUserId() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Not signed in');
  return session.user.id;
}

/* ---------- photo files ---------- */

/** Turn storage paths into temporary links an <img> can show. Returns { path: url }. */
async function signedUrls(paths) {
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length) return {};
  const results = check(await supabase.storage.from(BUCKET).createSignedUrls(unique, URL_LIFETIME));
  return Object.fromEntries(results.filter((r) => r.signedUrl).map((r) => [r.path, r.signedUrl]));
}

/** A temporary link for one photo, or null. */
export async function photoUrl(path) {
  if (!path) return null;
  return (await signedUrls([path]))[path] || null;
}

async function uploadFile(path, blob) {
  // upsert: true replaces the file if this sighting already had a photo
  check(await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: true }));
}

async function removeFiles(paths) {
  const list = paths.filter(Boolean);
  if (list.length) check(await supabase.storage.from(BUCKET).remove(list));
}

/* ---------- reading ---------- */

export async function getAll(store) {
  const rows = check(await supabase.from(store).select('*'));
  if (store === 'sightings') {
    // One request for every thumbnail link, rather than one per sighting
    const urls = await signedUrls(rows.map((s) => s.thumb_path));
    rows.forEach((s) => { s.thumbUrl = urls[s.thumb_path] || null; });
  }
  return rows;
}

export async function get(store, id) {
  return check(await supabase.from(store).select('*').eq('id', id).maybeSingle());
}

/* ---------- saving ---------- */

export async function put(store, value) {
  const row = store === 'entries' ? pick(value, ENTRY_COLUMNS) : value;
  check(await supabase.from(store).upsert(row));
}

/**
 * Save a sighting and its photo.
 * photo: undefined = leave the photo as it is, null = remove it, Blob = new full-size photo
 * (the thumbnail comes in as sighting.thumb).
 */
export async function saveSighting(sighting, photo) {
  const row = pick(sighting, SIGHTING_COLUMNS);
  const oldFiles = [sighting.photo_path, sighting.thumb_path];

  if (photo) {
    // Upload first, so the row never points at a file that doesn't exist yet
    const uid = await currentUserId();
    row.photo_path = `${uid}/${sighting.id}.jpg`;
    row.thumb_path = `${uid}/${sighting.id}-thumb.jpg`;
    await uploadFile(row.photo_path, photo);
    await uploadFile(row.thumb_path, sighting.thumb || photo);
  } else if (photo === null) {
    row.photo_path = null;
    row.thumb_path = null;
  }

  check(await supabase.from('sightings').upsert(row));

  // Delete removed files only after the row no longer points at them
  if (photo === null) await removeFiles(oldFiles);
}

/**
 * Add many records at once: used by "Import a backup" and by moving old browser data online.
 * An imported entry with the same category and name as one you already have is merged into it
 * instead of creating a duplicate. photos: [{ id: sighting id, blob }].
 * onProgress(done, total) is called after each sighting, if given.
 */
export async function putMany({ entries = [], sightings = [], photos = [] }, onProgress) {
  const key = (e) => `${e.category}|${String(e.name).trim().toLowerCase()}`;
  const existing = new Map((await getAll('entries')).map((e) => [key(e), e.id]));

  const remap = new Map(); // imported entry id -> the id of the entry you already have
  const newEntries = [];
  for (const e of entries) {
    const match = existing.get(key(e));
    if (match && match !== e.id) {
      remap.set(e.id, match);
    } else {
      newEntries.push(pick(e, ENTRY_COLUMNS));
      existing.set(key(e), e.id);
    }
  }
  if (newEntries.length) check(await supabase.from('entries').upsert(newEntries));

  const photoFor = new Map(photos.map((p) => [p.id, p.blob]));
  let done = 0;
  for (const s of sightings) {
    const photo = photoFor.get(s.id);
    const sighting = { ...s, entryId: remap.get(s.entryId) || s.entryId };
    if (photo) {
      // Photo paths from a backup belong to whoever made it; new ones are created on upload
      delete sighting.photo_path;
      delete sighting.thumb_path;
    }
    await saveSighting(sighting, photo || undefined);
    onProgress?.(++done, sightings.length);
  }
}

/* ---------- deleting ---------- */

export async function deleteSighting(id) {
  const s = check(await supabase.from('sightings').select('photo_path, thumb_path').eq('id', id).maybeSingle());
  check(await supabase.from('sightings').delete().eq('id', id));
  if (s) await removeFiles([s.photo_path, s.thumb_path]);
}

export async function deleteEntry(id) {
  // Note the photo files first: once the entry is gone, its sightings are gone too
  const rows = check(await supabase.from('sightings').select('photo_path, thumb_path').eq('entryId', id));
  check(await supabase.from('entries').delete().eq('id', id)); // sightings follow via "on delete cascade"
  await removeFiles(rows.flatMap((s) => [s.photo_path, s.thumb_path]));
}

/** Erase everything you own: all entries (their sightings follow) and every file in your photo folder. */
export async function clearAll() {
  const uid = await currentUserId();
  check(await supabase.from('entries').delete().eq('user_id', uid));
  const paths = [];
  for (let offset = 0; ; offset += 1000) {
    const files = check(await supabase.storage.from(BUCKET).list(uid, { limit: 1000, offset }));
    paths.push(...files.map((f) => `${uid}/${f.name}`));
    if (files.length < 1000) break;
  }
  await removeFiles(paths);
}
