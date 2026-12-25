# Remaining work — audited 2026-12-25

This is the complete list of what is **not finished**, taken from the shipped
build (`main` with the shared General Queue local, Cleanup workspace execution
local, wrapper resolution, DMs local code, caption extras, release hardening
local, manifest `0.18.2`, 1036 tests) and the staged plan in
`REBUILD-PLAN.md`. Each item says what is missing, the steps to finish it, how
it will be proven, and what blocks it.

Status legend: **NOT STARTED**, **PARTIAL**, **CODE DONE / LIVE PENDING**,
**DONE (local) — LIVE PENDING**.
Last audit: 2026-12-25.

Priority order is the owner's: Communities → proxy → DM bot, then the rest.

**Live-testing pause (2026-12-20):** the owner's test account `@winniegoonx`
was suspended, so **no new live X checks** run until a replacement account is
supplied. Work continues on code, tests, docs and local dry-runs only. The
proxy guard was already live-verified before the suspension
(`LIVE-CHECK-PROXY.md`).

---

## 1. Communities scheduling — Stage 10 — PARTIAL (planner built; live posting blocked)

The owner wants Communities schedulable, with collections and per-session
allocation. The legacy userscript records that X's native scheduler could not
schedule community posts (2026), which must be re-probed, not assumed.

**Done (2026-12-19, verified in the built dashboard — `LIVE-CHECK-COMMUNITIES.md`):**

- `core/communities.js` (pure): collections (max 5, 50 communities each),
  id/URL parsing for `x.com/i/communities/<id>` and
  `x.com/<handle>/communities/<id>`, session→collection map, staggered
  allocation with per-community cap (max 10) and no-repeat memory.
- Unit tests: `tests/communities.test.js` (13) +
  `tests/communities-model.test.js` (5).
- Storage `communities:<handle>` (read/write via the worker) and
  `communities-done:<handle>` (read by the planner; writer waits for live posting).
- Communities workspace in `docs/prototype/shell.html` + `live.js` wiring:
  collections editor, session mapping, **Build community plan**, plan table,
  summary stats, remove.
- Live probe 2026-12-19 (`LIVE-CHECK-COMMUNITIES-PROBE.md`):
  - Community pages exist with a **Join** button and a **Post** link.
  - Clicking **Post** as a non-member shows *"To post, you must first become a
    member."*
  - Clicking **Join** on two different public communities is refused:
    *"Sorry, you can't join right now. Your account state is not valid."*
    (account-level block on `@winniegoonx`).
  - `/compose/post` has **no audience / community selector**.

**Remaining (blocked until an X account that can join a community is available):**

5. Content script: community composer automation (open community → compose →
   caption + link → Post) with handle identity check and read-back verify.
6. **Live probe with a member account:** open that community's composer and
   record whether "Schedule post" exists and whether the picker accepts a time.
   This decides scheduled handoff vs. documented post-now fallback.
7. Live check: one real community post (opt-in), then the plan/done memory
   proves no repeat; then enable the two disabled buttons in the workspace and
   rerun `npm run verify`.

**Blocked by:** a signed-in X account that X allows to join a public community.
**Risk:** X DOM for community compose is still unmapped.

---

## 2. Per-brand proxy — Stage 12 — DONE (guard verified live 2026-12-20)

Chrome cannot proxy per tab; the working model (owner decision) is **one
Chrome instance per brand**, each with its own `--user-data-dir` and
`--proxy-server`. Queuebird configures, displays and verifies that.

**Delivered**

1. `core/profiles.js`: optional `proxy` field `{ type: "http"|"socks5",
   host, port }`, validated (host shape, port 1–65535, no credentials,
   unknown keys refused). Deliberately outside `PROFILE_FIELDS`, so profile
   books written before this change still read.
2. Accounts workspace: **Proxy** select, **Proxy host**, **Proxy port**, an
   explanatory note, and two status rows — **Proxy** (configured) and
   **Browser proxy** (what Chrome reports).
3. `core/proxy.js` + `extension/dashboard/live.js`: reads
   `chrome.proxy.settings.get({})` (cached, refreshed on dashboard refresh and
   on `chrome.proxy.settings.onChange`) and gates **Post Now, Schedule all,
   Publish live, like/save runs, harvest and source harvest** with
   `proxy-match` / `no-proxy-required` allow and `proxy-mismatch`,
   `proxy-unverified`, `proxy-unknown`, `proxy-unsupported` refuse.
4. `scripts/brand-launcher.js`: prints (or `--write`s) the per-brand
   `"chrome" --user-data-dir="…" --proxy-server="type://host:port"` command.
5. `tests/proxy.test.js` (10) + `tests/profiles-proxy.test.js` (6) +
   `tests/brand-launcher.test.js` (4); manifest test allow-list updated with
   the reason for the new `proxy` permission.
6. Live check 2026-12-20 (`docs/LIVE-CHECK-PROXY.md`): proxy saved and rendered;
   bad host refused; **Post Now and harvest refused** with a proxy configured
   while Chrome reported `system`; proxy cleared to **Direct** → one real post
   published (`1 of 1 posted.`, audit `statusId 2129691368406524297`).

**Still open:** live allow path inside a real `--proxy-server` instance
(needs a working proxy and a second brand window) — unit-tested only.

**Risk, accepted:** MV3 `chrome.proxy` is per-profile, so the guard is the only
truthful enforcement; proxy credentials are unsupported by design.

---

## 3. DM reply bot — Stage 13 — PARTIAL (local done, live pending)

Reply **only** to incoming DMs; never send first; identify as automated.

**Done (verified 2026-12-20; scan code 2026-12-22)**

- `core/dm-rules.js` (pure): rule model (any / contains / equals; sender any /
  follows-me), `{{sender}}`, `{{time}}`, automated label appended when absent
  (idempotent), max 10 rules, duplicate-name and unknown-placeholder refusal,
  add/update/remove/move, hostile-getter safe.
- `core/dm-reply.js` (pure): newest inbound message per thread only, never
  twice (replied-id log), per-thread cooldown, per-hour cap counted from the
  log, age limit, outbound messages never answered, corrupt log fails closed.
- `core/dm-scan.js` (33rd core module, 12 tests): strict inbox-thread parser
  from a pasted scan; junk counted not fatal, no invented timestamps,
  group/partner fail-closed, dedupe + 500 cap.
- `core/selectors.js`: an **unprobed** `dm` selector group (never in
  `REQUIRED`, never blocks other probes); `SELECTOR_VERSION`
  `2026-12-07.1` → `2026-12-22.1`.
- `extension/src/content.js`: read-only `DM_SCAN` (only `/messages/<id>`,
  read-only selectors, date only from `time[datetime]`, id from
  `data-message-id` / `data-id` / `id`), `DM_REPLY` **fails closed** with
  `dm-send-not-verified` (the composer has never been live-probed), `DM_STOP`.
- `extension/dashboard/dm-model.js` + **DM Bot** workspace: rule editor, Up /
  Down / Edit / Enable / Remove, limits (max per hour 1–30, cooldown
  0–10080 min, age 1–720 h), dry run from a pasted scan JSON, replied log
  with Clear, live buttons disabled (`LIVE-CHECK-DM-BOT.md`).
- Dashboard **Scan open X tab (read-only)** button (`docs/prototype/shell.html`
  → generated `extension/dashboard/index.html`) with `askDmScan` /
  `runDMPlanner` / `onDMScanTab` / `dmScanEmptyText` in `extension/dashboard/live.js`.
- Tests: `tests/dm-rules.test.js` (11), `tests/dm-reply.test.js` (11),
  `tests/dm-model.test.js` (9), `tests/dm-scan.test.js` (12),
  `tests/extension-messages.test.js` (3 new DM protocol cases),
  `tests/selectors.test.js`, plus browser smoke tests in
  `browser-smoke/extension.cjs`.

**Still open**

1. A browser smoke test that actually **clicks** the Scan open X tab button
   (the current 14/14 suite proves no regression but does not click it).
2. **Sending is not built**: open a thread, read the newest inbound message,
   type the template, send, verify; strict pace + stop. `DM_REPLY` stays
   fail-closed until the composer is live-probed.
3. Dashboard live opt-in + confirmation + poll interval (min 5 min), wiring
   the real scanner into the same dry-run planner.
4. Live check with a second account that can DM in; record evidence or mark
   live pending honestly.
5. Mobile parity of the DM rules (later, Stage 14).

**Blocked by:** a second signed-in account for the live DM (or owner test),
and the live-testing pause after the test account was suspended.

---

## 4. Analytics — Stage 11 — PARTIAL (local done, live fetch pending)

**Done (verified 2026-12-20)**

- `core/analytics.js` (pure): strict post parser, engagement (likes + reposts +
  replies), summary totals with honest views, threshold filter + sort for Best
  posts, day×hour heatmap in a supplied offset (fixed number or per-timestamp
  function for DST), ranked best times, CSV rows. Max 5000 posts; hostile
  getters fail closed.
- `extension/dashboard/analytics-model.js`: stored record `analytics:<handle>`
  (`{version, handle, savedAt, threshold, posts}`), corrupt record refused,
  paste parser, IANA zone → offset resolver via `Intl` (unknown zone falls
  back to UTC with `resolvedZone: false`), report assembly.
- **Analytics** workspace (10th): stats (Posts, Engagement, Avg / post, Views),
  pasted-scan Build report, minimum-likes threshold + Apply threshold, Best
  posts table, Best times heatmap + top slots, Export CSV, live fetch buttons
  disabled (`LIVE-CHECK-ANALYTICS.md`).
- Tests: `tests/analytics.test.js` (11), `tests/analytics-model.test.js` (8),
  browser smoke test in the built unpacked extension, green.

**Still open**

1. Content script: scroll the own profile's `/posts`, read each post's time and
   engagement labels (likes, reposts, replies, views if present), feed the
   existing `parsePosts`.
2. Wire **Fetch analytics** + **Stop** in the dashboard with the guardrails
   used by harvest (pace, stop, read-only).
3. Read-only live check on the replacement account (no writes) and record
   evidence; until then the buttons stay disabled.

**Blocked by:** the live-testing pause (no live X checks until a replacement
account is supplied). **Risk:** engagement text formats vary (e.g. `1.2K`,
`1M`, localized labels).

---

## 5. Photo pool + Mix Pics — Stage 7 — DONE (local) — LIVE PENDING

**Done (local, verified 2026-12-21 — `LIVE-CHECK-PHOTO-POOL.md`)**

- `core/photo-pool.js` (pure): strict `parsePool`, `emptyPool`, `mergePhotos`
  (dedupe, max 500), `setMix`, `setRatio`, `setCursor`, `setUsed`,
  `removePhoto`, `clearPhotos`, `fold` (Mix Pics ON: one photo after every
  `ratio` links, leftovers appended, starting at rotation `cursor` then
  advancing one step; eligible = not used and availability != `unavailable`).
- `extension/dashboard/photo-pool-model.js`: `storeKey`, `emptyState`,
  `readState` (corrupt refused; missing pool treated as empty), `readRatio`,
  `photosFromLibrary`, `mergeFromLibrary`, `composePlan`.
- Sources: checkbox **Collect photos (parked pool)** (`data-harvest-photos`),
  default OFF. OFF skips photo-only posts and the harvest note adds
  `Skipped N photo post(s) (Collect photos is off).`; ON collects photos into
  the Library with an optional cosmetic https thumbnail (`thumb`, ≤ 500 chars).
  After a successful harvest save, Library photo rows are merged into
  `photos:<handle>` (storage `qb:photos:<handle>`), deduped, max 500; the note
  adds `Photos: parked N photo(s).` or
  `Photos: the parked photo pool is full (500).`
- Library **Parked photos** panel: badge Mix Pics on/off, stats parked count /
  limit 500 / Updated / Mix Pics, Mix Pics checkbox, ratio 1–10 input,
  **Clear parked photos** two-step button, table with 44 px thumbnail when
  present, Author, Post text, Availability, Used + Mark used/unused, Remove.
  Pool Mark used/unused and Remove sync Library `used`; Library Mark
  used/unused and Remove on photo rows sync the pool; Clear empties the pool
  and marks those photos used in the Library; corrupt pool refused and left
  untouched; ratio change resets cursor; first 100 rows rendered.
- **Send available to Plan**: Mix Pics OFF → links only, note says parked
  photos were kept out; ON → photos interleaved per ratio/cursor; corrupt pool
  → links only with note; nothing scheduled.
- **Post Now**: queue uses the same composition; photo items post
  `https://x.com/<author>/status/<id>/photo/1` (author or `i`); on success the
  item is marked used in the Library and, if a photo, in the pool. Refill
  harvest stays links-only.
- **Schedule all**: a plan slot whose status id is a Library photo posts
  `https://x.com/i/status/<id>/photo/1`; on a verified schedule the item is
  marked used in the Library and, if a photo, in the pool. Plan preview math
  unchanged.
- Harvest message: optional strict boolean `photos`.
- Tests: `tests/photo-pool.test.js`, `tests/photo-pool-model.test.js`, updates
  to `tests/library-model.test.js`, `tests/harvest.test.js`,
  `tests/extension-messages.test.js` — **918 tests, 0 failures**,
  `npm run verify` green (core bundle 32 modules, manifest 0.18.2).
- Browser smoke: `browser-smoke/extension.cjs` — "the parked photo pool stays
  out of Plan until Mix Pics is on and syncs with the Library" passes in the
  built unpacked extension (local Chromium); the existing Library smoke test
  was re-run and passes.

**Decision — native photo-file attachment NOT built.** The original Stage 7
plan line "attach a photo to the composer (file input / DataTransfer)" was not
implemented. The chosen approach posts the photo status link with the
`/photo/1` suffix, like the legacy userscript. It is recorded here so it is not
silently dropped; if a real uploaded image is wanted instead of a link, that is
new content-script work.

**Still open — live pending (blocked by the live-testing pause)**

1. Harvest real X with **Collect photos** ON; confirm parked rows and
   thumbnails.
2. Mix Pics off → Send to Plan links only; on → Plan includes photos
   interleaved.
3. Schedule all one photo slot → verify the X scheduled item; confirm used
   state.
4. Post Now one photo → check the live posted tweet; confirm used state.
5. Record the evidence in `LIVE-CHECK-PHOTO-POOL.md`.

**Blocked by:** a replacement X account (test account `@winniegoonx`
suspended, live testing paused). **Risk:** how X renders a `/photo/1` status
link in a published post is not yet observed.

---

## 6. Caption extras — Stage 6 — PARTIAL (local done, live pending)

Weighted pool + per-run assignment were built and live-proven (Post Now,
Schedule all). The three extras are now built locally.

**Done (2026-12-23, verified locally — `docs/LIVE-CHECK-CAPTION-EXTRAS.md`)**

- `core/caption-pool.js`: captions gain `media` (`any`/`photo`/`video`/`text`)
  and `mediaKey`. `buildPlan({ ..., items })` resolves each slot — a caption
  pinned to the slot's clip name wins, then the slot's media group, then the
  general captions, then the whole pool — draws without repeating inside a
  group and reshuffles when it is spent, and returns `link: false` for a
  `captionOnly` slot. The legacy call without `items` is unchanged (the live
  weighted behaviour is untouched).
- `core/caption-pool.js` `rotateOwnMedia({ entries, count, seed })`: unused
  entries first in seeded order, picked entries marked used in the returned
  list (input never mutated), whole list reshuffles when every entry is used,
  `reshuffled` flag for the caller.
- `extension/dashboard/caption-model.js` (new): pool text parsing
  (`text`, `text|7`, `text|photo`, `text|7|photo`, `text||clip-42`,
  `text|7|clip-42`), round-trip formatting, own-media text parsing
  (`clip name`, `clip name|link`), stored record read/write
  (`{ version, pool, ownMedia }` — legacy records still read, junk refused),
  and the slot builders (`slotForItem`, `captionOnlySlots`, `ownMediaSlots`).
- Plan workspace: **Caption-only posts (no link)** input, **Take links from own
  media rotation instead of the Library** checkbox, **Own media rotation** panel
  (**Save own media**, **Reset rotation**, `N of M used` line), caption pool
  panel with the new syntax note; the boxes refill from storage on profile
  change.
- **Post Now**: media-aware captions per Library row, caption-only posts with no
  link, own-media rotation marked used before the first post (a run that dies
  halfway cannot hand out the same clips again), clips without a link skipped
  and counted, reshuffle reported, Library/pool used-sync untouched for
  caption-only and own-media posts.
- **Schedule all**: each slot asks for the caption group of the Library row it
  posts.
- Tests: `tests/caption-pool.test.js` (15), `tests/caption-model.test.js` (8);
  **961 tests at that stage, 0 failures**; browser smoke **15/15** with the new
  caption test in `browser-smoke/extension.cjs` (current baseline 1036).

**Not built (recorded so it is not silently dropped)**

1. **No upload.** Own media schedules the link saved for each clip; attaching a
   media file to X's composer is not built (same decision as the photo pool).
2. **Schedule all has no caption-only slots** — its rows are status ids.

**Still open — live pending (blocked by the live-testing pause)**

1. A real run where a photo post carries the photo caption and a video post the
   video caption.
2. A real caption-only post (no link) from Post Now.
3. Two own-media runs: unused-first, reshuffle when spent, a linkless clip
   skipped and counted, reset works.
4. Schedule all with media captions on photo/video slots.
5. Record the evidence in `LIVE-CHECK-CAPTION-EXTRAS-RESULT.md`.

**Blocked by:** a replacement X account (test account `@winniegoonx` suspended).

---

## 7. General queue + multi-account — Stage 5 — PARTIAL (local done, live pending; reuse tracking partial)

Local build verified 2026-12-24/25 — `docs/LIVE-CHECK-GENERAL-QUEUE.md`.

**Built locally**

1. **Shared queue record** — `core/general-queue.js` (new, 37th core module):
   browser-wide `general::shared` `{ version: 1, items: [{ statusId, tag,
   addedAt, source }], savedAt }`; tags `all` / `niche` / `longform`; cap
   `MAX_ITEMS = 2000`; strict `parseQueue` (malformed record refused whole,
   duplicate statusIds corrupt); no clock in the module. `extension/dashboard/
   general-queue-model.js` maps it to panel state and guards JSON import
   (≤ 1 MB, JSON errors refused).
2. **Cross-account reuse** — Library **General queue** panel: **Add available
   to General Queue** copies the active profile's unused, non-unavailable
   Library ids under one tag (source = handle, dedupe + overflow counted);
   **Pull from General Queue** copies matching entries (filter `Any tag` or one
   tag) into Plan's **Status ids** box, skipping ids already in the active
   profile's Library (used or unused) and counting `excluded` / `filtered`.
   Pulling never removes from the queue, so the same post can be planned on
   several accounts. **Limit:** exclusion uses the Library only; there is no
   separate posted ledger and the queue does not record which account posted
   on X.
3. **Staggered scheduling** — read-only guidance only: `staggerOffsets(handles,
   stepDays = 7)` renders `Scheduling order: @a from +0d, @b from +7d …` from
   the local profile order. It writes no schedule; the owner still sets each
   account's start date in Plan/Publish. No automatic cross-account stagger is
   built.
4. **Export / import** — **Export queue** downloads `queuebird-general-queue
   .json` (deep copy); collapsed **Import queue JSON** parses strictly and
   merges (existing local ids win, duplicates/overflow counted, `savedAt`
   updated); two-step **Clear queue**; every write compare-and-swap via
   `expectedRevision` with a "changed elsewhere" refusal on a lost race.
5. **Status strip `Queued` real** — `extension/src/dashboard-model.js`
   `queueItems` reads `general::shared`; **Next slot** stays `not planned`
   (entries carry no scheduled time). Cleanup save-proof's `generalQueue` pool
   is now fed from `general::shared` (Stage 8's empty-until-Stage-C note is
   resolved).
6. **Tests** — `tests/general-queue.test.js` (16), `tests/general-queue-model
   .test.js` (9), `tests/extension-dashboard-model.test.js` (7, queue tests
   rewritten for the shared record), browser smoke test 17 in
   `browser-smoke/extension.cjs` (add → duplicate → export → switch profile →
   pull skipping held id → clear → import → re-import → Cleanup save-proof from
   the General Queue on a local fixture Likes page). **1036 unit tests, 0
   failures; browser smoke 17/17; a11y 5/5.**

**Still missing / live pending**

- Real-X cross-account scheduling: add on account A, pull and schedule on
  account B's real X account, then confirm A/C can still plan the same post in
  a later window (live pending — `@winniegoonx` suspended).
- Real multi-account switching on x.com stays manual; no automated account
  switching is built.
- Per-account posting ledger / explicit cross-account already-posted tracking
  beyond each profile's Library `used` flag.
- Tour refresh for the new panel (§12).

**Blocked by:** replacement X test account (live half only). **Risk:** storage
revision races across profiles are handled by compare-and-swap; remaining risk
is a user ignoring the "changed elsewhere" note.

---

## 8. Cleanup workspace execution — Stage 8 — PARTIAL (local done, live pending; delete not built)

Harvest-time unlike/unbookmark is built and live-proven. The standalone Cleanup
workspace now also has the local half built and verified (2026-12-24,
`docs/LIVE-CHECK-CLEANUP.md`): read-only scan of the open Likes or Bookmarks
tab, five retention rules, save-proof, paced ≤25 unlike/unbookmark batches over
the live-proven harvest rail, Stop, and a saved resumable run.

**Built locally**

1. **Scan from the open tab** — `CLEANUP_SCAN` message + `cleanupScan()` in
   `extension/src/content.js`: reuses the harvest reader with
   `timestamps: true`, strictly allows only `/i/history/likes` (Likes) and
   `/i/history` (Bookmarks), other surfaces refused `surface-unsupported`;
   scroll loop stops at 2 stable passes or 40 scrolls; optional `limit` 1–200
   (default 50) and `scroll` (default on). **Profile-page scan from
   `REBUILD-PLAN` Stage 8 is not built** (the open Likes/Bookmarks tab is the
   read scope).
2. **Rules** — `core/cleanup-rules.js` (pure): `all`, `firstN` (1–200, default
   25), `pastWeek` (1–365 days, default 7; undated skipped `no-date`; needs
   explicit `now`), `linkDeadEmbed` (only Library `unavailable`; everything
   else `not-confirmed-dead`), `liveMedia` (rendered video/photo and not
   confirmed dead). The rules only filter candidates; malformed/duplicate rows
   fail the whole call.
3. **Save-proof** — `core/save-proof.js` (pure): checks Library, then General
   Queue (fed from `general::shared` since Stage 5, 2026-12-25), then parked
   photo pool (`harvested`); anything else is blocked `unverified-save`;
   requires explicit `at`.
   `extension/dashboard/cleanup-model.js` maps scanned rows + pools into
   candidates / actionable / blocked / plan / ledger.
4. **Execution** — Cleanup workspace **Rules and live execution** panel: live
   tick-box (off) + typed confirmation `cleanup @handle` + pending batch gate
   **Execute next batch**; at most 25 posts per batch, 1800 ms pace via the
   additive `paceMs` on `HARVEST_CLEANUP`; result mapping
   `done→done`, `already→skipped`, `missing→failed(not-found)`,
   `failed→failed(unverified)`; failed posts retried once (2 attempts max);
   the rail's existing 3-strike stop applies; **Stop** sends `LIKE_STOP`.
5. **Saved run / resume** — `cleanup:<handle>` version 1 record
   `{version, handle, surface, items, ledger, savedAt}` validated by replaying
   `core/cleanup.js`; **Resume next batch** loads it (does not execute by
   itself), **Clear saved run** writes an empty run. Unchanged paste preview
   stays dry-run only.

**Still missing / live pending**

- Real-X scan and unlike/unbookmark execution, Stop and resume on the
  replacement test account (live pending — `@winniegoonx` suspended).
- **Delete is not built.** No delete selectors exist in `core/selectors.js`;
  `prepareDeleteRun` is model-level gating only (typed `cleanup @handle` and
  every item `unavailable`, never `unknown`; even then returns
  `executable: false`, `reason: 'delete-not-verified'`). No delete button in
  the UI.
- Profile-page scan (own profile `/media` or `/posts`) from the original
  Stage 8 text is not built.
- Rules from the original text `unliked by owner`, `duplicate`, `tag` are not
  built (the five shipped rules are the ones in `core/cleanup-rules.js`).
- The per-post audit lives in the saved run ledger, not in Settings → Recent
  activity; no `core/log.js` wiring.

**Steps to finish:** live scan + cleanup batch check on the replacement account
(fixture parity first), then verify a real delete menu contract before adding
delete selectors and execution gating, then wire the real-X check.

**Blocked by:** replacement X test account (live half only). **Risk:** the
delete selectors are unverified; DOM contract for the cleanup buttons is the
existing live-proven harvest rail.

---

## 9. Wrapper → original resolution — M4 exit — PARTIAL (local done, live pending)

**Done (2026-12-22, verified locally — `docs/LIVE-CHECK-WRAPPER.md`)**

- `core/wrapper.js`: `resolveWrapper({ ownId, embedHrefs })` (pure) turns the raw
  status hrefs inside one harvested article into the original `{ id, author }`.
  Conservative: exactly one distinct embedded status id that is not the wrapper
  itself wins; zero or several keep the wrapper. Every href is parsed
  (`parseStatusHref`), foreign hosts refused, malformed input returns null.
- `core/harvest.js`: opt-in `wrappers: true` adds `socialContext` and
  `embedHrefs` (deduped, capped at 8) to each observation and picks the own
  permalink as the anchor wrapping `<time>`; default off keeps the legacy
  observation shape.
- `extension/src/content.js`: harvest pass now sends `wrappers: true` and
  forwards `embedHrefs` (absolutized) and `socialContext` to the dashboard.
- `extension/dashboard/library-model.js`: a quote/repost wrapper is stored **as
  the original post** — `statusId`, `author`, `url` are the original's, so Plan,
  Post Now, Schedule all, Send available to Plan and the post URL all use the
  original automatically — with `wrapperOf: { id, author }` kept as display-only
  provenance. Duplicates are checked against the resolved original, so a wrapper
  of an already-stored post counts as a duplicate and is not stored twice. A
  malformed `wrapperOf` degrades to null; older library records still read.
  Search also matches the wrapper handle/id.
- Library table: the Author cell shows `via wrapper @handle` (or
  `via wrapper #id`) for resolved items.
- Tests: `tests/wrapper.test.js` (+2 `resolveWrapper` tests, 17 total),
  `tests/harvest.test.js` (+3 `wrappers` tests), `tests/library-model.test.js`
  (+6 wrapper tests); total **945 tests, 0 failures**; browser smoke
  **14/14** with a new wrapper test in `browser-smoke/extension.cjs`.

**Remaining:** live check on a real quote/repost bookmark (DOM rule on current
X markup and the exact `embedHrefs` collected) — **live pending** until a
replacement test account exists (test account suspended). The syndication
lookup (`originalFromSyndication`) is still not wired into harvest: resolution
is DOM-only (one embedded status link), with no network call. Not built:
fetched syndication fallback when the DOM shows no embedded link.

---

## 10. Release hardening — M7 — DONE (local) — Tampermonkey update prompt live pending

**Done locally (2026-12-24):**

1. **Version visible in the dashboard.** Settings → **Version** reads the
   worker ping version (manifest `0.18.2`), with a dashboard fallback to
   `chrome.runtime.getManifest().version` when the ping has no readable version
   (`extension/dashboard/live.js` `manifestVersion()`). Verified in the built
   unpacked extension smoke test, which asserts the Settings readout equals the
   manifest version.
2. **Storage migration for every new key.** New pure `core/migrations.js`
   upgrades unversioned legacy records for six profile-scoped families:
   `captions::<handle>`, `photos:<handle>`, `library:<handle>`,
   `communities:<handle>`, `dm:<handle>`, `analytics:<handle>`. `version: 1`
   records return unchanged; an explicit wrong version, non-plain object or
   invalid required container fails closed and writes nothing; unknown keys pass
   through. `extension/src/router.js` applies the upgrade on READ and writes the
   upgraded value back with the revision it just read (best-effort
   compare-and-swap). Covered by `tests/migrations.test.js` (8), two added
   `tests/extension-router.test.js` cases and explicit wrong-version refusal
   tests in the DM, Analytics and Communities dashboard models (total 978
   tests).
3. **Auto-update path and preview-channel install documented.**
   `docs/RELEASING.md` records the stable/preview/pinned userscript URLs, the
   extension preview-channel unpacked install steps, and that unpacked
   extensions must be reloaded manually. The generated userscript header
   carries `@version 0.18.2` and `@updateURL`/`@downloadURL` pointing at the
   stable raw file on `main`; `.github/workflows/preview.yml` mirrors `main` to
   `preview`. `tests/release-hardening.test.js` checks those metadata and
   workflow invariants. An actual Tampermonkey update prompt was not exercised
   here — **live pending**.
4. **Legacy build deprecation notice.** Settings → **About this build** carries
   `data-legacy-notice` explaining that the Tampermonkey userscript
   (`src/x-bulk-scheduler.user.js`) is the legacy build and the newer tools
   (sessions, Schedule all, Post Now, caption extras, photo pool, Communities
   planner, DM Bot, Analytics) are extension-only. Asserted in the built
   extension smoke test.
5. **Accessibility pass.** `browser-smoke/accessibility.cjs` audits all ten
   workspaces plus landing at 360 px and 1440 px: **5/5 tests pass**, axe-core
   critical/serious WCAG A/AA violations = 0, no horizontal page overflow,
   keyboard-only rail navigation reaches all ten workspaces. `.table-wrap`
   scroll regions are keyboard-focusable (`tabindex="0"`).
6. **Clean-clone verification.** Fresh clone of `origin/main` at `d2378a9`:
   `npm run verify` = 978/978 with zero installed packages (`npm ci` is not
   applicable — the repo carries no lockfile by design; zero runtime deps).
   Evidence in `docs/LIVE-CHECK-RELEASE-HARDENING.md`.

**Still open**

- An actual Tampermonkey update-check prompt on a device (live pending).
- `docs/tour/onboarding.html` refresh (tracked in §12).

---

## 11. Mobile userscript parity — Stage 14 — NOT STARTED

The userscript in `src/x-bulk-scheduler.user.js` is the legacy build. New
features (sessions, Schedule all, Post Now, cleanup boxes, like/save, and the
three features above) are extension-only.

**Steps:** bundle the new core modules, port each adapter (storage, harvest,
publish, cleanup, engage, communities, analytics, DM), responsive panel,
auto-update URL, live check on Firefox Android / Kiwi.

**Blocked by:** a mobile device/browser to test on.

---

## 12. Docs and tour refresh — PARTIAL

- `docs/tour/onboarding.html` has 13 screenshots from before Post Now,
  Schedule all, the cleanup boxes and the like/save card.
- ✅ Fixed 2026-12-19: `FEATURE-GUIDE.md` status table (now §13) refreshed and
  new §8 Communities added; ROADMAP status board updated.
- Still to do: regenerate the tour with screenshots of the new workspaces.
  Every new workspace needs a guide section + tour step. (Cleanup §11 guide
  section rewritten 2026-12-24 for the tab scan/rules/saved run; Library §5.13
  General queue panel added 2026-12-25; the tour screenshots still predate both.)

---

## Standing rules for every item

- Evidence is the only completion mark: test output, live URL/id, or a
  recorded browser observation.
- `npm run verify` green before every commit (baseline **1036**).
- Never print credentials, cookies or tokens.
- **Test captions must look like normal posts** — plain, boring, plausible
  content for the account, no jokes about automation, bans, bans-adjacent
  words, "test", "check", "bot", "scheduler", or anything that reads as
  suspicious if a human or a reviewer sees it on the timeline. If a test needs
  unusual text, **ask the owner first**. Posting is done by the owner's own
  scheduler on a real account, so the text is public and permanent.
- A live check that cannot be run is recorded as "live pending", never as
  "done".
