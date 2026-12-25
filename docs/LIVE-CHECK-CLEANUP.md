# Live check — Cleanup workspace execution (Stage 8)

**Date:** 2026-12-24/25
**Build:** queuebird `0.18.2` (extension manifest + package + userscript metadata)
**Status:** LOCAL VERIFIED — all real-X behaviour LIVE PENDING (test account suspended)

No live X contact was made for this check; the test account `@winniegoonx` is
suspended. Everything below was verified locally: unit tests plus a browser
smoke that serves a **local fixture page** at an x.com-shaped URL inside
headless Chromium (route interception; no request ever leaves the machine),
with the extension's own content script running against it. **Execute is never
clicked in any automated test.**

## Verdict table

| Item | Status | Evidence |
|---|---|---|
| Read-only open-tab scan (Likes/Bookmarks only) | **VERIFIED** local | `CLEANUP_SCAN` message (`extension/src/messages.js`) + `cleanupScan()` in `extension/src/content.js`: allow-lists `/i/history/likes` and `/i/history` via `core.surface.classify`, never clicks; harvest reader with opt-in `timestamps: true`; optional `limit` 1–200, `scroll` (default on, stops after 2 stable passes or 40 scrolls). `tests/extension-messages.test.js` (+2) and `tests/harvest.test.js` (+1); browser smoke test 16 of 16 in `browser-smoke/extension.cjs` |
| Five retention rules | **VERIFIED** local | `core/cleanup-rules.js` (new core module): `all`, `firstN` (1–200, default 25), `pastWeek` (1–365 days, default 7; undated → `no-date`; needs explicit `now`), `linkDeadEmbed` (only Library `unavailable`), `liveMedia`. `tests/cleanup-rules.test.js` (10 tests); smoke switches to `linkDeadEmbed` and sees exactly the Library-marked-dead post |
| Save-proof (Library → General Queue → parked photo pool) | **VERIFIED** local | `core/save-proof.js` (new core module): first matching pool names the method `library`/`general-queue`/`harvested`; anything else blocked `unverified-save`; explicit `at` required; at the time of this check the General Queue pool was an empty array until Stage C (since 2026-12-25 it is fed from `general::shared` — see `LIVE-CHECK-GENERAL-QUEUE.md`). `tests/save-proof.test.js` (9 tests) + `tests/dashboard-cleanup.test.js` (+11); smoke proves from the Library (`verified (library)`) and blocks the unknown post; smoke 17 of `LIVE-CHECK-GENERAL-QUEUE.md` proves from the General Queue (`verified (general-queue)`) |
| Live execution gating | **VERIFIED** local | Execute stays disabled until the live box is ticked **and** the confirmation box reads exactly `cleanup @<handle in lowercase>` **and** a pending batch exists. Smoke checks all three gates (wrong handle, missing tick, untick) and never clicks Execute |
| Paced batches of ≤25 via the live-proven rail | **VERIFIED static; real X LIVE PENDING** | `HARVEST_CLEANUP` gained optional `paceMs` (300–10000; workspace passes 1800) and per-id `results`; content.js `cleanupRun` gained an `already-running` guard and clears it in its final `then`. The unlike/unbookmark clicking itself is the same rail that was live-verified 2026-12-18 (`LIVE-CHECK-HARVEST-CLEANUP.md`); `tests/extension-messages.test.js` bounds-checks `paceMs` |
| Stop | **VERIFIED static; real X LIVE PENDING** | Stop button enabled only while executing; sends the existing `LIKE_STOP`, which the rail checks between posts; halts after the current post and the run is saved |
| Saved run, resume and clear | **VERIFIED** local | `cleanup:<handle>` version-1 record `{version, handle, surface, items, ledger, savedAt}`; strict `readRunRecord` replay (handle mismatch, wrong version, swapped order, tampered kinds, `done` without attempts all refused); `recordRunResults` maps `done→done`, `already→skipped`, `missing→failed(not-found)`, `failed→failed(unverified)`, retries failed once (2 attempts max), fails the whole call on unknown/already-settled ids; `nextBatch` ≤25 in ledger order. Round-trips, tampering and retry behaviour in `tests/dashboard-cleanup.test.js`; smoke checks Resume reports `No saved cleanup run for @alice` on a clean profile |
| Delete | **NOT BUILT** (fail-closed gate only) | No delete selectors exist in `core/selectors.js`. `cleanup-model.prepareDeleteRun` requires the exact `cleanup @handle` confirmation and every item `availability === 'unavailable'` (never `unknown`), and even then returns `{ok:true, executable:false, runnable:false, reason:'delete-not-verified'}`. No delete button in the UI; delete items never enter the scan plan. Tested in `tests/dashboard-cleanup.test.js` |
| Real-X scan on a real Likes/Bookmarks tab | **LIVE PENDING** | needs the replacement test account |
| Real-X unlike/unbookmark batch, Stop mid-run, resume | **LIVE PENDING** | needs the replacement test account |
| Delete menu contract | **NOT BUILT + LIVE PENDING** | requires a verified live delete-menu selector before any delete code |

## What changed

- `core/cleanup-rules.js` (new, 35th core module): pure `applyRules(items,
  options)`; malformed, duplicate or hostile rows fail the whole call; frozen
  inputs never mutate; every item lands in `candidates` or `skipped` with a
  reason (`beyond-limit`, `no-date`, `too-recent`, `not-confirmed-dead`,
  `no-media`, `confirmed-dead`).
- `core/save-proof.js` (new, 36th core module): pure `verifySave`/`verifyBatch`
  over `{library, generalQueue, harvested}` pools; requires explicit `at`;
  junk entries never create a proof; proofs feed `core/cleanup.js` unchanged.
- `core/harvest.js`: opt-in `timestamps: true` adds `observation.at` (epoch ms
  or `null`); default off keeps the legacy shape exactly.
- `core/README.md`: documents both new modules and the harvest shape change.
- `extension/src/messages.js`: `CLEANUP_SCAN` (read-only, bounded `limit`
  1–200, boolean `scroll`); `HARVEST_CLEANUP` optional `paceMs` (safe int
  300–10000).
- `extension/src/content.js`: `cleanupScan()` (Likes/Bookmarks allow-list,
  dedupe, optional scroll loop) and listener; `cleanupRun` gains an
  `already-running` guard, `paceMs` parsing and a per-id `results` array;
  `LIKE_STOP` handling unchanged.
- `extension/dashboard/cleanup-model.js`: `scanItems`, `libraryIndex`,
  `buildScanState`, `runKey`, `runRecordValue`, `readRunRecord`,
  `recordRunResults`, `nextBatch`, `prepareDeleteRun`. Requires an explicit
  `now`; the paste-preview functions are untouched.
- `extension/dashboard/live.js`: Cleanup wiring — `Scan tab`, `Stop`,
  `Execute next batch` (live tick + typed `cleanup @handle` + pending-batch
  gate, `paceMs: 1800`, ≤25/batch), `Resume next batch`, `Clear saved run`,
  candidate table (first 100 rows), saved-run card, `cleanup:<handle>`
  persistence through the worker's READ/WRITE with expectedRevision. The paste
  preview path is unchanged.
- `docs/prototype/shell.html` → generated `extension/dashboard/index.html`:
  Cleanup workspace rebuilt around the scan (rules panel, live confirmation,
  candidate table, saved-run card). The two dead disabled Unlike/Unbookmark
  buttons and the dead "Execution is not wired" note were removed; the paste
  form and preview card keep every existing id/attribute. Still no absolute
  `http(s)://` text in the shell.
- `browser-smoke/extension.cjs`: new test 16 — a local fixture Likes page
  (route-intercepted; the real content script runs on it), Library seeded with
  two known posts (one `available`, one `unavailable`), scan → rule check →
  `linkDeadEmbed` check → all three Execute gates. It never clicks Execute.

## Commands and results

```
npm run build
# core bundle 36 modules; extension 4 files; userscript rebuilt

npm run verify
# check green; tests 1011; pass 1011; fail 0; cancelled 0; skipped 0; todo 0
# build:check green

node --test browser-smoke/accessibility.cjs
# tests 5; pass 5; fail 0; skipped 0

node --test browser-smoke/extension.cjs
# tests 16; pass 16; fail 0; skipped 0
```

## Live checklist (when the replacement account arrives)

1. Open a real Likes tab, confirm identity in the dashboard, click **Scan
   tab**; the table must show real posts with `verified (library)` /
   `unverified (blocked)` matching the Library.
2. Switch to `linkDeadEmbed`; only Library-`unavailable` posts may appear.
3. Tick the live box, type `cleanup @<handle>`, **Execute next batch** on a
   small batch; verify X's Likes list loses exactly those posts, the saved-run
   card shows done counts, and a failed id is retried at most once.
4. **Stop** mid-batch: the run must halt after the current post and **Resume
   next batch** must continue from the next pending id.
5. Verify a Bookmarks scan plans `unbookmark` and refuses on a Likes tab.
6. Before adding delete: verify the real delete-menu DOM contract; delete
   stays closed (`delete-not-verified`) until selectors exist and are proven.

## Known limits

- At the time of this check the General Queue save-proof pool was an empty
  array until Stage C; **Stage 5 (2026-12-25) now feeds it from
  `general::shared`**, so General Queue saves prove as `general-queue`
  (`LIVE-CHECK-GENERAL-QUEUE.md`).
- Profile-page scanning (`/media` or `/posts`) from the original Stage 8 text
  is not built; the read scope is the open Likes or Bookmarks tab only.
- The per-post audit lives in the saved run ledger, not in Settings → Recent
  activity; no `core/log.js` wiring.
- The userscript panel is unchanged; the new Cleanup workspace is
  extension-only.
