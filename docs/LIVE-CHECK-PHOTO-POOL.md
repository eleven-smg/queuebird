# Photo pool live check — local workspace VERIFIED (2026-12-21)

Feature: **Parked photo pool + Mix Pics** (Stage 7) — an opt-in harvest of
photo-only posts into a parked pool (`photos:<handle>`, max 500 photos), a
Library **Parked photos** panel, and Mix Pics folding one photo after every
N links (ratio 1–10, rotation cursor) into Send to Plan, Post Now and
Schedule all. Photos post as `/photo/1` text links; native image-file
attachment to X's composer is **not built**. Every check below ran in the
built dashboard with no X contact.

## Verdict

| Part | Result | Evidence |
| --- | --- | --- |
| `core/photo-pool.js` (32nd core module): strict pool record `{version 1, handle, capturedAt, mixPics, mixRatio 1–10 (default 1), cursor, photos[]}`, max 500 photos, `fold` mixes one photo after every N links with a rotation cursor, corrupt pool refused never overwritten | **VERIFIED (unit)** | `tests/photo-pool.test.js` 17/17 |
| `extension/dashboard/photo-pool-model.js`: `storeKey` → `photos:<handle>`, `readState`, `readRatio`, `photosFromLibrary`, `mergeFromLibrary`, `composePlan` | **VERIFIED (unit)** | `tests/photo-pool-model.test.js` 10/10 |
| Harvest **Collect photos (parked pool)** checkbox — default off (skips and counts photo-only posts once per run, `photosSkipped`), on collects with a cosmetic https thumbnail (max 500 chars); `photoSrcOf` + `MAX_THUMB 500` in `core/harvest.js`; HARVEST message accepts a strict boolean `photos` | **VERIFIED (unit)** | `tests/harvest.test.js` + `tests/extension-messages.test.js` updated and passing |
| Library **Parked photos** stat + panel (badge, stats, Mix Pics checkbox, ratio 1–10, two-step **Clear parked photos**, table with two-way used sync, first 100 rows) and Mix Pics folding into Send to Plan / Post Now / Schedule all | **VERIFIED** in local headless Chromium (no X contact) | browser smoke test below |
| Harvest on real X with the checkbox on — parked rows + thumbnails, `Photos: parked N photo(s).` note | **LIVE PENDING** | Live testing paused while the test account is suspended |
| X rendering of a scheduled or posted `/photo/1` link, and both used flags flipping after a real post | **LIVE PENDING** | Needs a replacement account; nothing was posted or scheduled on real X for this check |
| Native image-file attachment to X's composer | **NOT BUILT** | Photos post as `/photo/1` text links, like the legacy userscript |

Full suite: **918 tests, 0 failures** (`npm run verify` green, manifest
`0.18.2`, core bundle 32 modules).

## Built extension check (local Chromium, unpacked `extension/`)

Command:

```
node --test --test-name-pattern="parked photo pool" browser-smoke/extension.cjs
```

Result: `✔ the parked photo pool stays out of Plan until Mix Pics is on and
syncs with the Library` — passes in about 8 s; 1 test, 1 pass, 0 fail. The
full smoke suite is 13 tests.

What the test does, only through the dashboard's own controls (a seeded
`alice` profile with seeded Library and pool in `chrome.storage`;
`pbs.twimg.com` is routed to a local PNG so the decorative thumbnail renders
without any X contact):

1. Seeds the worker storage directly: a one-profile book (`alice`), a
   four-item Library (two text/video links `1001` / `1004`, two photo posts
   `1002` / `1003`, `1002` carrying a `pbs.twimg.com` thumbnail) and a parked
   pool with Mix Pics off, ratio 1, cursor 0 and the two photos.
2. Opens the dashboard and checks **Sources**: the **Collect photos (parked
   pool)** checkbox starts unticked — photo collection is opt-in.
3. Opens the Library: the **Parked photos** panel shows 2 rows and the parked
   stat reads `2`, Pool limit `500`, Mix Pics stat `off`, badge `Mix Pics
   off`, the Mix Pics checkbox unticked, ratio `1`, the row thumbnail
   pointing at the routed `pbs.twimg.com` URL, and both photo posts listed as
   `available` (the main table still holds all 4 items).
4. Sends available to Plan with Mix Pics off: the Plan textarea receives
   links only (`1001`, `1004`), the note reads `2 parked photo(s) kept out
   (Mix Pics is off)`, and the stored pool still has `mixPics: false`,
   `cursor: 0` — the photos stay parked.
5. Ticks Mix Pics in the panel (note and badge flip to `Mix Pics on`, stored
   `mixPics: true`) and sends again: the Plan receives `1001`, `1002`,
   `1004`, `1003` and the stored rotation cursor advanced to `1`.
6. Sets the ratio to `2`: the pool saves `mixRatio: 2` and the cursor resets
   to `0`; sending to Plan again yields `1001`, `1004`, `1002`, `1003` (one
   photo after every two links, leftovers appended).
7. Marks pool photo `1002` used: the pool record and the Library record both
   flip `used` to true. Removes pool photo `1003`: the pool holds only
   `1002`, the Library marks `1003` used, and the Library photo stat drops
   to `1` — the sync works both ways.
8. Clicks **Clear parked photos** twice (two-step): the button first reads
   `Confirm clear parked photos`, then the pool empties (`photos: []`,
   `capturedAt: null`), Mix Pics/ratio settings stay, the parked photos are
   marked used in the Library, and the plain link `1001` stays unused. No
   console or page errors during the whole run.

## Live checklist for when a replacement account arrives

Live testing is paused while the test account is suspended, so every live row
above stays pending. The checklist is written now so the check can run the
day a replacement account arrives; none of it may be marked done before that.

1. **Harvest with Collect photos OFF** — the note counts the skipped
   photo-only posts and the Library gains none of them.
2. **Harvest with Collect photos ON** — parked rows and thumbnails appear in
   the Library and the note reads `Photos: parked N photo(s).`.
3. **Mix Pics off** — Send to Plan contains no photo ids.
4. **Mix Pics on** — photo ids interleave per ratio, the note reports the
   mixed count, and the rotation advances on a second send.
5. **Ratio change** — changing the ratio resets the rotation.
6. **Schedule all** — a photo slot is scheduled with the
   `https://x.com/i/status/<id>/photo/1` link and X renders the photo.
7. **Post Now** — a photo item posts as caption + `/photo/1` link and both
   used flags (Library item and pool photo) flip.
8. **Clear parked photos** — the two-step behaviour behaves the same live.
9. **Native image attachment** — still not built; photos go out as
   `/photo/1` text links.

## Limits

- The pool holds at most 500 photos and the panel renders the first 100 rows.
- Thumbnails are decorative https URLs (max 500 chars) stored with the photo;
  the dashboard renders them as images, nothing more.
- Native image-file attachment to X's composer is not built (see checklist
  item 9).

Standing rule (`docs/TESTING.md`): test captions must look like normal posts —
plain, boring, plausible content for the account; nothing that reads as
suspicious (no "test", "check", "bot", "scheduler", no odd jokes). Ask the
owner before using unusual text. Posting is public and permanent.

No live X traffic was sent for this check.
