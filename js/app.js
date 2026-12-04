import * as db from './db.js';
import { MINERALS } from './minerals.js';
import { supabase } from './supabase.js';
import * as oldStorage from './db-local.js'; // the old browser-only storage, used to move old data online

/* ---------- constants & small helpers ---------- */

const ICONS = {
  animal: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5.5" cy="10" r="2.2"/><circle cx="9.5" cy="5.6" r="2.2"/><circle cx="14.5" cy="5.6" r="2.2"/><circle cx="18.5" cy="10" r="2.2"/><path d="M12 11.2c-3 0-6 4.4-6 6.9 0 1.7 1.3 2.5 3 2.5 1.2 0 2-.6 3-.6s1.8.6 3 .6c1.7 0 3-.8 3-2.5 0-2.5-3-6.9-6-6.9z"/></svg>',
  plant: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19C5 11 10 5 20 4c-1 10-7 15-15 15z"/><path d="M5 19l8-8"/></svg>',
  mineral: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M6.5 3.5h11L22 9.5 12 21 2 9.5z"/><path d="M2 9.5h20M12 21 8 9.5l4-6 4 6z"/></svg>',
};
const CATS = {
  animal: { label: 'Animals', one: 'Animal', icon: ICONS.animal, hint: 'e.g. American robin' },
  plant: { label: 'Plants', one: 'Plant', icon: ICONS.plant, hint: 'e.g. Wild garlic' },
  mineral: { label: 'Minerals', one: 'Mineral', icon: ICONS.mineral, hint: 'e.g. Rose quartz' },
};

const view = document.getElementById('view');
const titleEl = document.getElementById('title');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad3 = (n) => String(n).padStart(3, '0');
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

function nowLocal(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
const fmtDate = (s) => (s ? new Date(s).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
const fmtTime = (s) => (s ? new Date(s).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '');
const fmtDay = (s) => new Date(s).toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
const fmtCoords = (s) => (s.lat != null ? `${s.lat.toFixed(5)}, ${s.lng.toFixed(5)}` : '');

const store = {
  get(k, d) { try { return localStorage.getItem('envirodex.' + k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('envirodex.' + k, v); } catch { /* private mode */ } },
};

function setTitle(t) { titleEl.textContent = t; document.title = t === 'Envirodex' ? t : `${t} · Envirodex`; }

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = msg;
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, kind === 'celebrate' ? 3200 : 2200);
}

/* ---------- router ---------- */

let routeToken = 0;
let cleanups = [];
const onLeave = (fn) => cleanups.push(fn);

function blobUrl(blob) {
  const u = URL.createObjectURL(blob);
  onLeave(() => URL.revokeObjectURL(u));
  return u;
}

async function route() {
  cleanups.forEach((f) => { try { f(); } catch { /* ignore */ } });
  cleanups = [];
  const t = ++routeToken;
  const raw = location.hash.slice(1) || '/';
  const [path, qs] = raw.split('?');
  const params = new URLSearchParams(qs || '');
  const tab = path.startsWith('/entry') ? 'dex' : path.slice(1) || 'dex';
  document.querySelectorAll('.tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  document.body.dataset.route = tab;
  window.scrollTo(0, 0);
  let m;
  try {

    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return renderSignIn(t);

    if (path === '/') await renderDex(t);
    else if (path === '/journal') await renderJournal(t);
    else if ((m = path.match(/^\/entry\/([^/]+)$/))) await renderEntry(t, decodeURIComponent(m[1]));
    else if (path === '/log') await renderLog(t, params);
    else if (path === '/map') await renderMap(t);
    else if (path === '/data') await renderData(t);
    else location.hash = '#/';
  } catch (e) {
    console.error(e);
    if (t === routeToken) view.innerHTML = `<div class="empty"><p>Something went wrong.</p><pre>${esc(e.message)}</pre></div>`;
  }
}
window.addEventListener('hashchange', route);

supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') setTimeout(route, 0);
});

/* ---------- data loading ---------- */

async function loadAll() {
  const [entries, sightings] = await Promise.all([db.getAll('entries'), db.getAll('sightings')]);
  const byEntry = new Map(entries.map((e) => [e.id, { ...e, sightings: [] }]));
  for (const s of sightings) byEntry.get(s.entryId)?.sightings.push(s);
  const list = [...byEntry.values()];
  for (const e of list) {
    e.sightings.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)); // newest first
    e.count = e.sightings.length;
    e.last = e.sightings[0]?.date;
    e.first = e.sightings.at(-1)?.date ?? e.createdAt;
    e.cover = e.sightings.find((s) => s.thumbUrl)?.thumbUrl;
  }
  // Dex numbers follow the order you discovered things in.
  [...list].sort((a, b) => (a.first < b.first ? -1 : a.first > b.first ? 1 : 0)).forEach((e, i) => { e.no = i + 1; });
  return { list, byEntry, sightings };
}

const placeholder = (cat) => `<span class="ph">${CATS[cat].icon}</span>`;


/* ---------- Sign in ---------- */

function renderSignIn(t) {
  if (t !== routeToken) return;
  setTitle('Sign in');
  document.body.dataset.route = 'signin';

  view.innerHTML = `
    <form id="signin" class="form signin">
      <img src="icons/icon.svg" alt="" width="72" height="72">
      <p class="meta">Sign in to open your dex.</p>
      <label class="field"><span>Email</span>
        <input type="email" id="email" autocomplete="email" autocapitalize="off" required>
      </label>
      <label class="field"><span>Password</span>
        <input type="password" id="password" autocomplete="current-password" required>
      </label>
      <p class="error" id="signin-error" hidden></p>
      <button class="btn primary" type="submit" id="signin-btn">Sign in</button>
    </form>`;

  const form = view.querySelector('#signin');
  const errorEl = view.querySelector('#signin-error');
  const btn = view.querySelector('#signin-btn');

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    errorEl.hidden = true;
    btn.disabled = true;
    btn.textContent = 'Signing in…';

    const { error } = await supabase.auth.signInWithPassword({
      email: view.querySelector('#email').value.trim(),
      password: view.querySelector('#password').value,
    });

    if (error) {
      errorEl.textContent = error.message;
      errorEl.hidden = false;
      btn.disabled = false;
      btn.textContent = 'Sign in';
    }
    // On success there's nothing to do here: onAuthStateChange redraws the app.
  });
}




/* ---------- Dex ---------- */

const ui = { cat: store.get('cat', 'all'), q: '', sort: store.get('sort', 'no') };

async function renderDex(t) {
  const { list } = await loadAll();
  if (t !== routeToken) return;
  setTitle('Envirodex');

  const counts = { animal: 0, plant: 0, mineral: 0 };
  let sightingsTotal = 0;
  list.forEach((e) => { counts[e.category]++; sightingsTotal += e.count; });

  if (!list.length) {
    view.innerHTML = `
      <div class="empty hero-empty">
        <img src="icons/icon.svg" alt="" width="88" height="88">
        <h2>Your dex is empty</h2>
        <p>Every animal, plant and mineral you log gets its own entry. Log it again to build up its history.</p>
        <a class="btn primary" href="#/log">Log your first find</a>
      </div>`;
    return;
  }

  view.innerHTML = `
    <section class="stats">
      ${Object.entries(CATS).map(([k, c]) => `
        <button class="stat cat-${k}" data-cat="${k}" aria-pressed="${ui.cat === k}">
          <span class="ico">${c.icon}</span><b>${counts[k]}</b><span>${c.label}</span>
        </button>`).join('')}
    </section>
    <div class="toolbar">
      <input type="search" id="q" placeholder="Search your dex" value="${esc(ui.q)}" aria-label="Search">
      <select id="sort" aria-label="Sort">
        <option value="no">Dex #</option>
        <option value="recent">Recently seen</option>
        <option value="count">Most seen</option>
        <option value="name">A–Z</option>
      </select>
    </div>
    <p class="meta" id="summary"></p>
    <div class="grid" id="grid"></div>`;

  const grid = view.querySelector('#grid');
  const summary = view.querySelector('#summary');
  const sortSel = view.querySelector('#sort');
  sortSel.value = ui.sort;

  const draw = () => {
    const q = ui.q.trim().toLowerCase();
    let items = list.filter((e) => (ui.cat === 'all' || e.category === ui.cat)
      && (!q || e.name.toLowerCase().includes(q) || (e.sci || '').toLowerCase().includes(q)));
    const sorters = {
      no: (a, b) => a.no - b.no,
      recent: (a, b) => (b.last || '').localeCompare(a.last || ''),
      count: (a, b) => b.count - a.count || a.no - b.no,
      name: (a, b) => a.name.localeCompare(b.name),
    };
    items.sort(sorters[ui.sort] || sorters.no);
    const scope = ui.cat === 'all' ? 'entries' : CATS[ui.cat].label.toLowerCase();
    summary.textContent = ui.cat === 'all' && !q
      ? `${list.length} entries · ${sightingsTotal} sightings`
      : `${items.length} ${scope}${q ? ` matching “${ui.q.trim()}”` : ''}`;
    view.querySelectorAll('.stat').forEach((b) => b.setAttribute('aria-pressed', String(ui.cat === b.dataset.cat)));
    grid.innerHTML = items.length ? items.map((e) => `
      <a class="card cat-${e.category}" href="#/entry/${encodeURIComponent(e.id)}">
        <div class="thumb">${e.cover ? `<img src="${esc(e.cover)}" alt="" loading="lazy">` : placeholder(e.category)}</div>
        <div class="card-body">
          <span class="no">#${pad3(e.no)}</span>
          <span class="name">${esc(e.name)}</span>
          <span class="count">${e.count === 1 ? 'Seen once' : `Seen ×${e.count}`}</span>
        </div>
      </a>`).join('') : '<p class="empty small">Nothing here yet.</p>';
  };

  view.querySelectorAll('.stat').forEach((b) => b.addEventListener('click', () => {
    ui.cat = ui.cat === b.dataset.cat ? 'all' : b.dataset.cat;
    store.set('cat', ui.cat);
    draw();
  }));
  view.querySelector('#q').addEventListener('input', (e) => { ui.q = e.target.value; draw(); });
  sortSel.addEventListener('change', () => { ui.sort = sortSel.value; store.set('sort', ui.sort); draw(); });
  draw();
}

/* ---------- Journal (chronological life log) ---------- */

async function renderJournal(t) {
  const { byEntry, sightings } = await loadAll();
  if (t !== routeToken) return;
  setTitle('Journal');

  if (!sightings.length) {
    view.innerHTML = `<div class="empty"><h2>Nothing caught yet</h2><p>Your Envirodex finds will appear here.</p><a class="btn primary" href="#/log">Log a sighting</a></div>`;
    return;
  }

  const firstIds = new Set([...byEntry.values()].map((e) => e.sightings.at(-1)?.id).filter(Boolean));
  const sorted = [...sightings].sort((a, b) => (a.date < b.date ? 1 : -1));
  const days = new Map();
  for (const s of sorted) {
    const k = s.date.slice(0, 10);
    if (!days.has(k)) days.set(k, []);
    days.get(k).push(s);
  }

  view.innerHTML = [...days.entries()].map(([day, list]) => `
    <section class="day">
      <h3>${fmtDay(day + 'T12:00')}</h3>
      <ul class="rows">
        ${list.map((s) => {
          const e = byEntry.get(s.entryId);
          if (!e) return '';
          return `
          <li><a class="row cat-${e.category}" href="#/entry/${encodeURIComponent(e.id)}">
            <div class="row-thumb">${s.thumbUrl ? `<img src="${esc(s.thumbUrl)}" alt="" loading="lazy">` : placeholder(e.category)}</div>
            <div class="row-body">
              <b>${esc(e.name)}${firstIds.has(s.id) ? ' <span class="new">New</span>' : ''}</b>
              <span>${fmtTime(s.date)}${s.place ? ' · ' + esc(s.place) : ''}</span>
              ${s.notes ? `<p>${esc(s.notes)}</p>` : ''}
            </div>
          </a></li>`;
        }).join('')}
      </ul>
    </section>`).join('');
}

/* ---------- Entry detail ---------- */

async function renderEntry(t, id) {
  const { byEntry } = await loadAll();
  const e = byEntry.get(id);
  if (!e) { location.hash = '#/'; return; }
  const withPhoto = e.sightings.find((s) => s.photo_path);
  const photo = withPhoto ? await db.photoUrl(withPhoto.photo_path) : null;
  if (t !== routeToken) return;
  setTitle(`#${pad3(e.no)}`);

  const located = e.sightings.filter((s) => s.lat != null);
  const c = CATS[e.category];

  view.innerHTML = `
    <a class="back" href="#/">‹ Dex</a>
    <div class="hero cat-${e.category}">
      ${photo ? `<img src="${esc(photo)}" alt="${esc(e.name)}">` : placeholder(e.category)}
    </div>
    <div class="entry-head cat-${e.category}">
      <span class="badge">${c.icon}${c.one} · #${pad3(e.no)}</span>
      <h2>${esc(e.name)}</h2>
      ${e.sci ? `<p class="sci">${esc(e.sci)}</p>` : ''}
      ${e.taxonId ? `<a class="ext" href="https://www.inaturalist.org/taxa/${encodeURIComponent(e.taxonId)}" target="_blank" rel="noopener">About this species on iNaturalist ↗</a>` : ''}
    </div>
    <div class="facts">
      <div><b>${e.count}</b><span>${e.count === 1 ? 'sighting' : 'sightings'}</span></div>
      <div><b>${fmtDate(e.count ? e.first : null)}</b><span>first seen</span></div>
      <div><b>${fmtDate(e.last)}</b><span>last seen</span></div>
    </div>
    <a class="btn primary block" href="#/log?entry=${encodeURIComponent(e.id)}">+ Log another sighting</a>
    ${located.length ? '<div id="minimap" class="minimap"></div>' : ''}
    <h3 class="section">Sightings</h3>
    ${e.count ? `<ul class="rows">${e.sightings.map((s) => `
      <li><a class="row cat-${e.category}" href="#/log?sighting=${encodeURIComponent(s.id)}">
        <div class="row-thumb">${s.thumbUrl ? `<img src="${esc(s.thumbUrl)}" alt="" loading="lazy">` : placeholder(e.category)}</div>
        <div class="row-body">
          <b>${fmtDate(s.date)} · ${fmtTime(s.date)}</b>
          <span>${esc(s.place || fmtCoords(s) || 'No location')}</span>
          ${s.origin === 'collection' ? '<span>🗄 Collection</span>' : ''}
          ${s.notes ? `<p>${esc(s.notes)}</p>` : ''}
        </div>
        <span class="chev">›</span>
      </a></li>`).join('')}</ul>` : '<p class="meta">No sightings left for this entry.</p>'}

    <details class="edit">
      <summary>Edit entry</summary>
      <form id="edit-form" class="form">
        <label class="field"><span>Name</span><input id="e-name" required value="${esc(e.name)}"></label>
        <label class="field"><span>${e.category === 'mineral' ? 'Formula / type' : 'Scientific name'}</span><input id="e-sci" value="${esc(e.sci || '')}"></label>
        <label class="field"><span>Category</span>
          <select id="e-cat">${Object.entries(CATS).map(([k, v]) => `<option value="${k}" ${k === e.category ? 'selected' : ''}>${v.one}</option>`).join('')}</select>
        </label>
        <button class="btn primary" type="submit">Save entry</button>
        <button class="btn danger" type="button" id="e-del">Delete entry and all sightings</button>
      </form>
    </details>`;

  if (located.length) {
    makeMap(view.querySelector('#minimap'), located.map((s) => ({
      lat: s.lat, lng: s.lng, cat: e.category,
      popup: `<b>${fmtDate(s.date)}</b>${s.place ? '<br>' + esc(s.place) : ''}`,
    })), { scrollWheelZoom: false, dragging: !matchMedia('(pointer: coarse)').matches });
  }

  view.querySelector('#edit-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = view.querySelector('#e-name').value.trim();
    if (!name) return;
    const { sightings, count, last, first, cover, no, ...base } = e;
    await db.put('entries', { ...base, name, sci: view.querySelector('#e-sci').value.trim(), category: view.querySelector('#e-cat').value });
    toast('Entry updated');
    route();
  });
  view.querySelector('#e-del').addEventListener('click', async () => {
    if (!confirm(`Delete “${e.name}” and its ${e.count} sighting${e.count === 1 ? '' : 's'}? This can't be undone.`)) return;
    await db.deleteEntry(e.id);
    toast('Entry deleted');
    location.hash = '#/';
  });
}

/* ---------- Log / edit a sighting ---------- */

async function loadBitmap(file) {
  if ('createImageBitmap' in window) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* fall through */ }
  }
  return new Promise((res, rej) => {
    const img = new Image();
    const u = URL.createObjectURL(file);
    img.onload = () => { URL.revokeObjectURL(u); res(img); };
    img.onerror = () => { URL.revokeObjectURL(u); rej(new Error('That image format could not be read.')); };
    img.src = u;
  });
}

function scaleTo(src, max, quality) {
  const w = src.width, h = src.height;
  const s = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * s);
  c.height = Math.round(h * s);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Could not encode image'))), 'image/jpeg', quality));
}

async function processImage(file) {
  const bmp = await loadBitmap(file);
  const full = await scaleTo(bmp, 1600, 0.82);
  const thumb = await scaleTo(bmp, 480, 0.75);
  bmp.close?.();
  return { full, thumb };
}

const NOT_ANIMAL = ['Plantae', 'Fungi', 'Chromista', 'Protozoa'];
const fitsCategory = (cat, iconic) => (cat === 'plant'
  ? ['Plantae', 'Fungi', 'Chromista'].includes(iconic)
  : !NOT_ANIMAL.includes(iconic));

async function renderLog(t, params) {
  const sid = params.get('sighting');
  const eid = params.get('entry');
  let sighting = null, entry = null, photoUrl = null;
  if (sid) {
    sighting = await db.get('sightings', sid);
    if (!sighting) { location.hash = '#/'; return; }
    entry = await db.get('entries', sighting.entryId);
    if (sighting.photo_path) photoUrl = await db.photoUrl(sighting.photo_path);
  } else if (eid) {
    entry = await db.get('entries', eid);
  }
  const entries = await db.getAll('entries');
  if (t !== routeToken) return;

  const editing = !!sighting;
  const back = entry ? `#/entry/${encodeURIComponent(entry.id)}` : '#/';
  setTitle(editing ? 'Edit sighting' : 'New sighting');

  const st = {
    cat: entry?.category || params.get('cat') || (ui.cat !== 'all' ? ui.cat : 'animal'),
    chosen: null,
    taxonId: null,
    photo: undefined, // undefined = unchanged, null = removed, {full, thumb} = new
    lat: sighting?.lat ?? null, lng: sighting?.lng ?? null, acc: sighting?.acc ?? null,
  };

  view.innerHTML = `
    <form id="log" class="form" autocomplete="off" novalidate>
      ${entry ? `
        <div class="fixed-entry cat-${entry.category}">
          <span class="ico">${CATS[entry.category].icon}</span>
          <div><b>${esc(entry.name)}</b>${entry.sci ? `<span>${esc(entry.sci)}</span>` : ''}</div>
        </div>` : `
        <div class="seg" role="radiogroup" aria-label="Category">
          ${Object.entries(CATS).map(([k, c]) => `<button type="button" role="radio" class="cat-${k}" data-cat="${k}" aria-checked="${st.cat === k}">${c.icon}<span>${c.one}</span></button>`).join('')}
        </div>
        <label class="field"><span>What did you find?</span>
          <div class="suggest-wrap">
            <input id="name" required placeholder="${CATS[st.cat].hint}" enterkeyhint="next" autocapitalize="words">
            <ul id="sugg" class="suggest" hidden></ul>
          </div>
        </label>
        <label class="field"><span id="sci-label">Scientific name <i>optional</i></span><input id="sci" autocapitalize="off"></label>`}

      <div class="field"><span>Photo</span>
        <label class="photo-pick" id="photo-pick">
          ${photoUrl ? `<img src="${photoUrl}" alt="">` : '<span class="pick-hint">📷 Take or choose a photo</span>'}
          <input type="file" id="photo" accept="image/*" hidden>
        </label>
        <button type="button" class="link" id="photo-clear" ${photoUrl ? '' : 'hidden'}>Remove photo</button>
      </div>

      <div class="field"><span>Where was it?</span>
        <div class="origin">
          <label><input type="radio" name="origin" value="wild"> In the wild</label>
          <label><input type="radio" name="origin" value="collection"> In my collection</label>
        </div>
      </div>

      <label class="field"><span>When</span><input type="datetime-local" id="date" required value="${esc(sighting?.date || nowLocal())}"></label>

      <div class="field"><span>Location of find</span>
        <div class="loc">
          <span id="loc-status" class="loc-status"></span>
          <button type="button" class="btn small" id="loc-btn">Use my location</button>
        </div>
        <input id="place" placeholder="Place name (e.g. Riverside trail)" value="${esc(sighting?.place || '')}">
      </div>

      <label class="field"><span>Notes</span><textarea id="notes" rows="4" placeholder="Behaviour, habitat, weather, size…">${esc(sighting?.notes || '')}</textarea></label>

      <div class="actions">
        <button class="btn primary" type="submit" id="save">${editing ? 'Save changes' : 'Add to dex'}</button>
        <a class="btn" href="${back}">Cancel</a>
      </div>
      ${editing ? '<button type="button" class="btn danger block" id="del">Delete this sighting</button>' : ''}
    </form>`;

  const $ = (s) => view.querySelector(s);
  const nameIn = $('#name');
  const sciIn = $('#sci');
  const sugg = $('#sugg');
  const origin = sighting?.origin || 'wild';
    view.querySelector(`input[name="origin"][value="${origin}"]`).checked = true;

  /* category + name suggestions (only when creating from scratch) */
  if (nameIn) {
    let timer, aborter;
    const hide = () => { sugg.hidden = true; };
    const drawSugg = (local, ext) => {
      const names = new Set(local.map((x) => x.name.toLowerCase()));
      const items = [...local, ...ext.filter((x) => !names.has(x.name.toLowerCase()))];
      if (!items.length) return hide();
      sugg.innerHTML = items.map((x, i) => `
        <li><button type="button" data-i="${i}">
          ${x.img ? `<img src="${esc(x.img)}" alt="">` : `<span class="s-ico cat-${st.cat}">${CATS[st.cat].icon}</span>`}
          <span><b>${esc(x.name)}</b>${x.sci ? `<i>${esc(x.sci)}</i>` : ''}</span>
          ${x.entry ? '<em>In your dex</em>' : ''}
        </button></li>`).join('');
      sugg.hidden = false;
      sugg.querySelectorAll('button').forEach((b) => {
        b.addEventListener('pointerdown', (ev) => ev.preventDefault()); // keep input focused
        b.addEventListener('click', () => {
          const x = items[+b.dataset.i];
          nameIn.value = x.name;
          sciIn.value = x.sci || '';
          st.chosen = x.entry || null;
          st.taxonId = x.taxonId || null;
          hide();
        });
      });
    };
    const updateSugg = () => {
      const q = nameIn.value.trim().toLowerCase();
      clearTimeout(timer);
      if (!q) return hide();
      const local = entries
        .filter((e) => e.category === st.cat && (e.name.toLowerCase().includes(q) || (e.sci || '').toLowerCase().includes(q)))
        .slice(0, 5).map((e) => ({ name: e.name, sci: e.sci, entry: e }));
      if (st.cat === 'mineral') {
        const ext = MINERALS.filter((m) => m.name.toLowerCase().includes(q)).slice(0, 8);
        return drawSugg(local, ext);
      }
      drawSugg(local, []);
      if (q.length < 2 || !navigator.onLine) return;
      const cat = st.cat;
      timer = setTimeout(async () => {
        aborter?.abort();
        aborter = new AbortController();
        try {
          const r = await fetch(`https://api.inaturalist.org/v1/taxa/autocomplete?q=${encodeURIComponent(q)}&per_page=15&is_active=true`, { signal: aborter.signal });
          const j = await r.json();
          if (nameIn.value.trim().toLowerCase() !== q || st.cat !== cat) return;
          const ext = (j.results || []).filter((x) => fitsCategory(cat, x.iconic_taxon_name)).slice(0, 8).map((x) => ({
            name: cap(x.preferred_common_name || x.name), sci: x.name, taxonId: x.id, img: x.default_photo?.square_url,
          }));
          drawSugg(local, ext);
        } catch { /* offline or aborted: local suggestions stay */ }
      }, 300);
    };
    nameIn.addEventListener('input', () => { st.chosen = null; st.taxonId = null; updateSugg(); });
    nameIn.addEventListener('focus', updateSugg);
    nameIn.addEventListener('blur', () => setTimeout(hide, 150));
    onLeave(() => { clearTimeout(timer); aborter?.abort(); });

    const syncCat = () => {
      view.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.cat === st.cat)));
      nameIn.placeholder = CATS[st.cat].hint;
      $('#sci-label').innerHTML = st.cat === 'mineral' ? 'Formula / rock type <i>optional</i>' : 'Scientific name <i>optional</i>';
    };
    view.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => {
      st.cat = b.dataset.cat;
      st.chosen = null;
      st.taxonId = null;
      syncCat();
      if (document.activeElement === nameIn) updateSugg();
    }));
    syncCat();
    setTimeout(() => nameIn.focus(), 50);
  }

  /* photo */
  const pick = $('#photo-pick');
  const clearBtn = $('#photo-clear');
  $('#photo').addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    pick.innerHTML = '<span class="pick-hint">Processing photo…</span>';
    pick.append(ev.target);
    try {
      st.photo = await processImage(file);
      const img = document.createElement('img');
      img.src = blobUrl(st.photo.full);
      img.alt = '';
      pick.querySelector('.pick-hint')?.remove();
      pick.prepend(img);
      clearBtn.hidden = false;
    } catch (e) {
      pick.querySelector('.pick-hint').textContent = e.message;
    }
    ev.target.value = '';
  });
  clearBtn.addEventListener('click', () => {
    st.photo = null;
    pick.querySelector('img')?.remove();
    if (!pick.querySelector('.pick-hint')) pick.insertAdjacentHTML('afterbegin', '<span class="pick-hint">📷 Take or choose a photo</span>');
    clearBtn.hidden = true;
  });

  /* location */
  const locStatus = $('#loc-status');
  const locBtn = $('#loc-btn');
  const showLoc = () => {
    if (st.lat != null) {
      locStatus.innerHTML = `📍 ${fmtCoords(st)}${st.acc ? ` <small>±${Math.round(st.acc)} m</small>` : ''} <button type="button" class="link" id="loc-clear">clear</button>`;
      locStatus.querySelector('#loc-clear').addEventListener('click', () => { st.lat = st.lng = st.acc = null; showLoc(); });
      locBtn.textContent = 'Update';
    } else {
      locStatus.textContent = 'No location';
      locBtn.textContent = 'Use my location';
    }
  };
  const locate = () => {
    if (!('geolocation' in navigator)) { locStatus.textContent = 'Location not available on this device'; return; }
    locStatus.textContent = 'Finding you…';
    locBtn.disabled = true;
    navigator.geolocation.getCurrentPosition((pos) => {
      if (t !== routeToken) return;
      st.lat = pos.coords.latitude;
      st.lng = pos.coords.longitude;
      st.acc = pos.coords.accuracy;
      locBtn.disabled = false;
      showLoc();
    }, (err) => {
      if (t !== routeToken) return;
      locBtn.disabled = false;
      showLoc();
      locStatus.textContent = err.code === 1 ? 'Location permission denied' : 'Could not get location';
    }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 });
  };
  locBtn.addEventListener('click', locate);
  showLoc();
  if (!editing) locate();

  /* save */
  let saving = false;
  $('#log').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (saving) return;
    let entryId = entry?.id;
    let isNew = false;
    let name = entry?.name;
    if (!entryId && !nameIn.value.trim()) { nameIn.focus(); nameIn.classList.add('invalid'); return; }
    saving = true;
    $('#save').disabled = true;
    try {
    if (!entryId) {
      name = nameIn.value.trim();
      const sci = sciIn.value.trim();
      let target = st.chosen || entries.find((e) => e.category === st.cat && e.name.toLowerCase() === name.toLowerCase());
      if (!target) {
        target = { id: uid(), category: st.cat, name, sci, taxonId: st.taxonId, createdAt: nowLocal() };
        isNew = true;
        await db.put('entries', target);
      } else if (!target.sci && sci) {
        await db.put('entries', { ...target, sci });
      }
      entryId = target.id;
      name = target.name;
    }
      const s = sighting ? { ...sighting } : { id: uid(), entryId, createdAt: nowLocal() };
      s.date = $('#date').value || nowLocal();
      s.lat = st.lat; s.lng = st.lng; s.acc = st.acc;
      s.place = $('#place').value.trim();
      s.notes = $('#notes').value.trim();
      s.origin = view.querySelector('input[name="origin"]:checked').value;
      let photoBlob;
      if (st.photo === null) { s.hasPhoto = false; s.thumb = null; photoBlob = null; }
      else if (st.photo) { s.hasPhoto = true; s.thumb = st.photo.thumb; photoBlob = st.photo.full; }
      await db.saveSighting(s, photoBlob);
      if (isNew) toast(`<b>New entry!</b> ${esc(name)} joined your dex`, 'celebrate');
      else toast(editing ? 'Sighting updated' : 'Sighting logged');
      location.hash = `#/entry/${encodeURIComponent(entryId)}`;
    } catch (e) {
      saving = false;
      $('#save').disabled = false;
      alert('Could not save: ' + e.message);
    }
  });

  $('#del')?.addEventListener('click', async () => {
    if (!confirm('Delete this sighting? This can\'t be undone.')) return;
    await db.deleteSighting(sighting.id);
    toast('Sighting deleted');
    location.hash = back;
  });
}

/* ---------- Maps ---------- */

function catColor(cat) {
  return getComputedStyle(document.documentElement).getPropertyValue(`--${cat}`).trim() || '#888';
}

function makeMap(el, points, opts = {}) {
  if (!window.L) {
    el.innerHTML = '<p class="meta pad">The map needs an internet connection.</p>';
    return null;
  }
  const map = L.map(el, { zoomControl: true, ...opts });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  const layer = L.layerGroup().addTo(map);
  const draw = (pts) => {
    layer.clearLayers();
    pts.forEach((p) => {
      L.circleMarker([p.lat, p.lng], { radius: 8, color: '#fff', weight: 2, fillColor: catColor(p.cat), fillOpacity: 0.95 })
        .bindPopup(p.popup || '').addTo(layer);
    });
    const ll = pts.map((p) => [p.lat, p.lng]);
    if (ll.length === 1) map.setView(ll[0], 14);
    else if (ll.length) map.fitBounds(ll, { padding: [30, 30], maxZoom: 15 });
    else map.setView([20, 0], 2);
  };
  draw(points);
  onLeave(() => map.remove());
  return { map, draw };
}

async function renderMap(t) {
  const { byEntry, sightings } = await loadAll();
  if (t !== routeToken) return;
  setTitle('Map');
  const pts = sightings.filter((s) => s.lat != null && byEntry.has(s.entryId)).map((s) => {
    const e = byEntry.get(s.entryId);
    return {
      lat: s.lat, lng: s.lng, cat: e.category,
      popup: `<a href="#/entry/${encodeURIComponent(e.id)}"><b>${esc(e.name)}</b></a><br>${fmtDate(s.date)}${s.place ? '<br>' + esc(s.place) : ''}`,
    };
  });
  let filter = 'all';
  view.innerHTML = `
    <div class="map-wrap">
      <div class="chips">
        <button data-cat="all" aria-pressed="true">All <small>${pts.length}</small></button>
        ${Object.entries(CATS).map(([k, c]) => `<button class="cat-${k}" data-cat="${k}" aria-pressed="false"><i></i>${c.label}</button>`).join('')}
      </div>
      <div id="bigmap" class="bigmap"></div>
      ${pts.length ? '' : '<p class="map-note">Sightings with a location will appear here.</p>'}
    </div>`;
  const m = makeMap(view.querySelector('#bigmap'), pts);
  view.querySelectorAll('.chips button').forEach((b) => b.addEventListener('click', () => {
    filter = b.dataset.cat;
    view.querySelectorAll('.chips button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    m?.draw(filter === 'all' ? pts : pts.filter((p) => p.cat === filter));
  }));
}

/* ---------- Data: backup, export, import ---------- */

const blobToDataURL = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
const dataURLToBlob = async (u) => (await fetch(u)).blob();

async function saveFile(blob, filename) {
  const file = new File([blob], filename, { type: blob.type });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

const csvCell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const fmtBytes = (n) => (n > 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.round(n / 1e3) + ' KB');

async function renderData(t) {
  const { list, sightings } = await loadAll();
  const { data: { session } } = await supabase.auth.getSession();
  // Anything still sitting in this browser's old storage, from before the move to Supabase?
  const [localEntries, localSightings] = await Promise.all([
    oldStorage.getAll('entries').catch(() => []),
    oldStorage.getAll('sightings').catch(() => []),
  ]);
  if (t !== routeToken) return;
  setTitle('Your data');
  const photos = sightings.filter((s) => s.photo_path).length;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;

  view.innerHTML = `
    <section class="panel">
      <h3>Account</h3>
      <p class="meta">Signed in as <b>${esc(session?.user?.email)}</b></p>
      <button class="btn" id="signout">Sign out</button>
    </section>

    <section class="panel">
      <h3>Your dex</h3>
      <div class="facts">
        <div><b>${list.length}</b><span>entries</span></div>
        <div><b>${sightings.length}</b><span>sightings</span></div>
        <div><b>${photos}</b><span>photos</span></div>
      </div>
      <p class="meta">Stored online and shared by every device you sign in on.</p>
    </section>

    ${localEntries.length || localSightings.length ? `
    <section class="panel">
      <h3>Old data in this browser</h3>
      <p class="meta">This browser still holds ${localEntries.length} entries and ${localSightings.length} sightings
      saved before your dex moved online. Moving them uploads everything, photos included, to your online dex.
      Entries you already have online are merged, not duplicated. The old copy in this browser is removed afterwards.</p>
      <button class="btn primary" id="migrate">Move to my online dex</button>
      <p class="meta" id="migrate-status"></p>
    </section>` : ''}

    <section class="panel">
      <h3>Back up &amp; export</h3>
      <p class="meta">A backup holds every entry and sighting. Photos stay in your online storage and aren't included.</p>
      <div class="stack">
        <button class="btn primary" id="exp-json">Download backup (.json)</button>
        <button class="btn" id="exp-csv">Export spreadsheet (.csv, no photos)</button>
        <label class="btn">Import a backup…<input type="file" id="imp" accept="application/json,.json" hidden></label>
      </div>
      <p class="meta" id="data-status"></p>
    </section>

    ${standalone ? '' : `
    <section class="panel">
      <h3>Install on your phone</h3>
      <p class="meta"><b>iPhone:</b> open this page in Safari, tap Share, then <i>Add to Home Screen</i>.<br>
      <b>Android:</b> open in Chrome, tap ⋮, then <i>Install app</i>.<br>
      Once installed it opens full-screen like an app.</p>
    </section>`}

    <section class="panel danger-zone">
      <h3>Erase everything</h3>
      <p class="meta">Permanently deletes all your entries, sightings and photos from your online dex, on every device.</p>
      <button class="btn danger" id="wipe">Erase all data</button>
    </section>`;

  const status = view.querySelector('#data-status');
  const stamp = nowLocal().slice(0, 10);

  view.querySelector('#migrate')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    const migrateStatus = view.querySelector('#migrate-status');
    btn.disabled = true;
    try {
      const photosLocal = await oldStorage.getAll('photos');
      await db.putMany({ entries: localEntries, sightings: localSightings, photos: photosLocal }, (n, total) => {
        migrateStatus.textContent = `Uploading sighting ${n} of ${total}…`;
      });
      await oldStorage.clearAll(); // only reached if every upload above succeeded
      toast(`Moved ${localEntries.length} entries and ${localSightings.length} sightings online`);
      route();
    } catch (e) {
      migrateStatus.textContent = `Stopped: ${e.message}. Nothing was removed from this browser, so you can try again.`;
      btn.disabled = false;
    }
  });

   view.querySelector('#signout').addEventListener('click', async (ev) => {
    ev.currentTarget.disabled = true;
    await supabase.auth.signOut();
  });

  view.querySelector('#exp-json').addEventListener('click', async () => {
    status.textContent = 'Preparing backup…';
    const [entries, rawSightings] = await Promise.all([db.getAll('entries'), db.getAll('sightings')]);
    const out = {
      app: 'envirodex', version: 2, exportedAt: new Date().toISOString(), entries,
      // thumbUrl is a temporary link, so it's left out
      sightings: rawSightings.map(({ thumbUrl, ...s }) => s),
    };
    await saveFile(new Blob([JSON.stringify(out)], { type: 'application/json' }), `envirodex-backup-${stamp}.json`);
    status.textContent = '';
  });

  view.querySelector('#exp-csv').addEventListener('click', async () => {
    const { byEntry } = await loadAll();
    const rows = [['dex_no', 'category', 'name', 'scientific_name', 'date', 'latitude', 'longitude', 'accuracy_m', 'origin','place', 'notes']];
    [...sightings].sort((a, b) => (a.date < b.date ? -1 : 1)).forEach((s) => {
      const e = byEntry.get(s.entryId);
      if (!e) return;
      rows.push([e.no, e.category, e.name, e.sci, s.date, s.lat, s.lng, s.acc ? Math.round(s.acc) : '', s.origin || 'wild', s.place, s.notes]);
    });
    const csv = rows.map((r) => r.map(csvCell).join(',')).join('\n');
    await saveFile(new Blob([csv], { type: 'text/csv' }), `envirodex-${stamp}.csv`);
  });

  view.querySelector('#imp').addEventListener('change', async (ev) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    status.textContent = 'Importing…';
    try {
      const data = JSON.parse(await file.text());
      if (data.app !== 'envirodex') throw new Error('This file is not an Envirodex backup.');
      const sightingsIn = await Promise.all((data.sightings || []).map(async (s) => ({ ...s, thumb: s.thumb ? await dataURLToBlob(s.thumb) : null })));
      const photosIn = await Promise.all((data.photos || []).map(async (p) => ({ id: p.id, blob: await dataURLToBlob(p.blob) })));
      await db.putMany({ entries: data.entries || [], sightings: sightingsIn, photos: photosIn }, (n, total) => {
        status.textContent = `Importing sighting ${n} of ${total}…`;
      });
      toast(`Imported ${data.entries?.length || 0} entries and ${sightingsIn.length} sightings`);
      route();
    } catch (e) {
      status.textContent = 'Import failed: ' + e.message;
    }
  });

  view.querySelector('#wipe').addEventListener('click', async () => {
    if (!confirm(`Erase ${list.length} entries, ${sightings.length} sightings and ${photos} photos from your online dex, on every device? This can't be undone.`)) return;
    if (!confirm('Really erase everything? Make sure you have a backup.')) return;
    await db.clearAll();
    toast('All data erased');
    location.hash = '#/';
  });
}

/* ---------- boot ---------- */

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker not registered', e));
}
route();