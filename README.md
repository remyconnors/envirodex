# Envirodex

A field log for the animals, plants and minerals you find. Each kind of thing gets
one **dex entry**, and every time you see it you add a **sighting** with the date,
GPS location, a photo and notes.

It's a plain web app with no build step and no server of its own. Your dex is stored
in [Supabase](https://supabase.com) (a hosted database, sign-in and file storage), so the
same dex appears on every device you sign in on. Logging and viewing need a connection.

## Screens

- **Dex**: every entry as a card, numbered in the order you discovered them. Filter
  by category, search, or sort by recently seen / most seen / A–Z.
- **Journal**: your life log, day by day. First sightings get a **New** badge.
- **+ (Log)**: pick a category and name, take or choose a photo, and save. The date
  and your location are filled in automatically. Animal and plant names are suggested
  by iNaturalist (when online), and minerals and rocks come from a built-in list.
- **Map**: all sightings as pins, colored by category.
- **Data**: account and sign-out, backup, CSV export, import, and erase.

Tap any sighting on an entry page to edit or delete it. Use **Edit entry** at the
bottom of the page to rename, recategorize or delete a whole entry.

## Getting it onto your phone

GPS and installing need the page served over **HTTPS**, so the easiest path is free
static hosting.

**GitHub Pages**
1. Push this folder to a GitHub repository.
2. Repository **Settings → Pages → Deploy from a branch → main / root**.
3. Open `https://<your-username>.github.io/<repo-name>/` on your phone.

**Netlify Drop** (no account setup beyond signing in)
1. Go to https://app.netlify.com/drop.
2. Drag this whole folder onto the page and open the URL it gives you.

**Then install it**
- **iPhone:** open the link in Safari, tap **Share → Add to Home Screen**.
- **Android:** open in Chrome, tap **⋮ → Install app**.

## Running it on your computer

It must be served over http (opening `index.html` directly won't work). This Mac
has Ruby built in:

```bash
cd ~/Desktop/Envirodex && ruby -run -e httpd . -p 8765
```

Then open http://localhost:8765.

## Your data

- Entries and sightings are rows in two Supabase tables, `entries` and `sightings`.
  Photos are files in a private Supabase Storage bucket called `photos`, in a folder named
  after your user ID.
- Row-level security rules on both tables and the bucket mean a signed-in user can only
  see and change their own rows and files.
- The key in `js/supabase.js` is the **publishable** key. It's designed to be public and
  is safe in this repository. Never put the `secret` or `service_role` key in this code.
- Turn off new sign-ups in Supabase (Authentication → Sign In / Providers) so only your
  account can ever exist.
- **Data → Download backup** saves every entry and sighting as JSON. Photos aren't
  included; they stay in Supabase Storage.
- If a browser still has data from the earlier browser-only version, **Data → Move to my
  online dex** uploads it, photos included.
- Photos are resized to 1600 px (and a 480 px thumbnail) before uploading.

## Files

| File | What it does |
|---|---|
| `index.html` | Page shell and bottom tab bar |
| `styles.css` | All styling, including dark mode |
| `js/app.js` | Screens, routing, sign-in, photo handling, export/import |
| `js/db.js` | Reading and writing your dex in Supabase |
| `js/supabase.js` | Supabase project address and publishable key |
| `js/db-local.js` | The old browser-only storage, kept to move old data online |
| `js/minerals.js` | Built-in mineral and rock name suggestions |
| `sw.js` | Service worker: keeps the app's own files cached |
| `manifest.webmanifest`, `icons/` | Home-screen install metadata and icons |

After changing files, bump `CACHE` in `sw.js` (for example `envirodex-v3`) so installed
copies drop the old cached files.

## Ideas for later

- Read date and GPS from a photo's EXIF data when choosing from the camera roll
- Offline logging: save to the browser first and upload when back online
- Badges and completion goals per category
- Offline map tiles for remote areas
