# Live check — General Queue + multi-account (rebuild Stage 5)

**Date:** 2026-12-25
**Build:** queuebird `0.18.2` (extension manifest + package + userscript metadata)
**Status:** LOCAL VERIFIED — all real-X behaviour LIVE PENDING (test account suspended)

No live X contact was made for this check; the test account `@winniegoonx` is
suspended. Everything below was verified locally: unit tests plus a browser
smoke (test 17 of `browser-smoke/extension.cjs`) running the built extension in
headless Chromium with two seeded profiles. The Cleanup save-proof check inside
smoke test 17 uses a **local fixture page** at an x.com-shaped URL (route
interception; no request ever leaves the machine).

## Verdict table

| Item | Status | Evidence |
|---|---|---|
| Shared browser-wide record | **VERIFIED** local | `core/general-queue.js` (new, 37th core module): `general::shared` shape `{ version: 1, items: [ { statusId, tag, addedAt, source } ], savedAt }`; strict `parseQueue` refuses malformed records and duplicate ids whole; `MAX_ITEMS = 2000`; no clock inside the module (callers pass `at`). `tests/general-queue.test.js` (16 tests) + `extension/dashboard/general-queue-model.js` `tests/general-queue-model.test.js` (9 tests) |
| Tags and pull filter | **VERIFIED** local | Stored tags `all` / `niche` / `longform`; pull filter `any` (wildcard, not storable) or one tag. Smoke adds two ids under `niche`, sees `all 0 / niche 2 / longform 0`, rows tagged `niche` |
| Add available from Library | **VERIFIED** local | **Add available to General Queue** takes the active profile's unused, non-unavailable Library ids (`libraryModel.availableIds`), sets `source` to the active handle and `at` to the dashboard clock; existing ids are counted as duplicates, anything past 2000 as overflow (never exceeds). Disabled when no profile, Library unreadable, or no unused posts. Smoke: adds 2, replays and sees `Added 0 post(s) … 2 already queued.` |
| Pull into Plan skipping what the account already holds | **VERIFIED** local | **Pull from General Queue** excludes the active profile's Library ids (`libraryModel.itemIds`), counts `excluded` / `filtered`, copies the surviving ids into Plan's **Status ids** box and switches to Plan; the queue is never mutated and nothing is scheduled. Smoke: switch to bob (whose Library holds 1001) → Plan gets only `1002`; note `Pulled 1 id(s) into Plan for @bob (1 already held, 0 other tag(s) skipped). Nothing was scheduled.`; the stored queue still holds both entries |
| Cross-account reuse tracking | **PARTIAL (by design)** local | Reuse is skipped through each profile's Library ids (used or unused). There is no separate posted ledger, and the queue does not record which account actually posted an entry on X. Documented in FEATURE-GUIDE 5.13 |
| Staggered scheduling across accounts | **READ-ONLY GUIDANCE** local; real X **LIVE PENDING** | `staggerOffsets(handles, stepDays = 7)` returns `[{ handle, position, offsetDays }]`; the Library panel prints `Scheduling order: @alice from +0d, @bob from +7d. Guidance only; Plan each account in its own window.` It writes no schedule |
| Export / import JSON | **VERIFIED** local | `exportQueue` deep copy → `queuebird-general-queue.json` download; `parseImport` guards text ≤ 1 MB and JSON errors; `importMerge` keeps existing local ids (local wins), counts duplicates and overflow, sets `savedAt`. Smoke: export → verify downloaded file (2 entries, tags, source) → clear → import (`Imported 2 new entry(ies); 0 already present.`) → re-import (`Imported 0 new entry(ies); 2 already present.`) |
| Two-step clear, corrupt records, write races | **VERIFIED** local (model + smoke for clear) | **Clear queue** → **Confirm clear** → writes an empty queue for every profile; the empty record disables the button again. A corrupt local record is refused by add/pull/export/import (`corrupt-queue`) and can still be cleared by writing an empty queue at the revision just read. Every write uses `expectedRevision` compare-and-swap; a lost race shows `The queue changed elsewhere; nothing was saved. Try again.` Corrupt-record UI handling is covered by model tests, not by the browser smoke |
| Status strip **Queued** | **VERIFIED** local | `extension/src/dashboard-model.js` `queueItems` reads `general::shared` entries (old `entries.queue` array shape no longer counted); **Next slot** stays `not planned` because queue entries carry no scheduled time. `tests/extension-dashboard-model.test.js` updated (7 tests) |
| Cleanup save-proof pool | **VERIFIED** local | `readCleanupPools` in `extension/dashboard/live.js` reads the General Queue ids (unreadable → empty, which proves nothing) as the `generalQueue` pool. Smoke clears alice's Library, runs a local Likes fixture scan, and sees `1001` / `1002` as `verified (general-queue)` while `1003` stays `unverified (blocked)`; Execute stays disabled |
| Real-X cross-account scheduling (add on account A → pull and schedule on account B) | **LIVE PENDING** | needs the replacement test account |
| Real multi-account switching on x.com | **LIVE PENDING** | account switching stays manual; nothing in this stage automates it |

## What changed

- `core/general-queue.js` (new, 37th core module): pure `emptyQueue`,
  `parseQueue`, `normalizeItem`, `normalizeHandle`, `addItems`, `pullItems`,
  `exportQueue`, `importMerge`, `staggerOffsets`. Frozen outputs, inputs never
  mutated, no DOM/storage/network/clock.
- `extension/dashboard/general-queue-model.js` (new): `STORE_KEY = 'general::shared'`,
  `readState`, `buildQueueState`, `addToQueue`, `pullForPlan`, `mergeImport`,
  `exportText`, `parseImport` (1 MB cap, JSON-error refusal), `stagger`.
- `extension/src/dashboard-model.js`: `queueItems` reads `general::shared`
  items; status strip `Queued` is real.
- `extension/dashboard/live.js`: General Queue wiring — read/persist with
  `expectedRevision`, render badge/summary/rows/stagger line, Add (Library
  available ids), Pull (Library exclusion → Plan textarea), Export (JSON
  download), Clear (two-step), Import (merge), and the Cleanup save-proof pool
  now reads `general::shared` instead of an empty array.
- `core/save-proof.js`: comment updated (pool is now fed); behaviour unchanged.
- `docs/prototype/shell.html` → generated `extension/dashboard/index.html`:
  Library gains the **General queue** panel between **Parked photos** and
  **Availability rules** (`data-gq-*` controls, `#general-queue-note`,
  `data-gq-rows` table, collapsed **Import queue JSON** form). No absolute
  `http(s)://` text in the shell.
- `scripts/build-extension.js` + `package.json`: new dashboard script and
  `node --check` entries for the core and the model.
- Tests: `tests/general-queue.test.js` (16, new), `tests/general-queue-model.test.js`
  (9, new), `tests/extension-dashboard-model.test.js` (3 queue tests rewritten
  for the shared record), `browser-smoke/extension.cjs` test 17 (new, total 17).

## Commands and results

```
npm run build
# core bundle 37 modules; extension 4 files; userscript rebuilt

npm run verify
# check green; tests 1036; pass 1036; fail 0; cancelled 0; skipped 0; todo 0
# build:check green

node --test browser-smoke/accessibility.cjs
# tests 5; pass 5; fail 0; skipped 0

node --test browser-smoke/extension.cjs
# tests 17; pass 17; fail 0; skipped 0
```

## Live checklist (when the replacement account arrives)

1. Create/confirm two profiles **A** and **B** in Accounts; open each X tab and
   confirm the dashboard identity line matches the acting handle.
2. With A active, harvest a real Bookmarks page into the Library, then Library →
   **Tag to add** `niche` → **Add available to General Queue**. The header
   **Queued** count must equal the entries added; rows show `@A` as Added by.
3. Switch to B (Accounts) and confirm B's Library holds one of those ids. Open
   Library → **Pull with tag** `any` → **Pull from General Queue** → Plan opens
   with only the ids B does not already hold. Schedule a small batch from
   Plan/Publish as usual; verify X schedules exactly those posts on B's account.
4. Re-check the General Queue: every entry is still there, so the same post can
   be planned on A (or C) in a later window. Verify a post already in B's
   Library is never offered to B again.
5. Export `queuebird-general-queue.json`, clear the queue, import the file
   (tags/items restored), then import it again (0 new, all duplicates). Ideally
   also export on one browser profile and import into another.
6. In Cleanup, scan a real Likes tab containing a post that is only in the
   General Queue (not in that profile's Library); it must show
   `verified (general-queue)` and never Execute on it without the live gates.
7. Stagger remains guidance: plan B's start date 7 days after A's by hand.

## Known limits

- Pulling checks only the active profile's Library ids (no separate posted
  ledger; the queue does not track which account posted on X).
- Stagger is a read-only guidance line (7-day steps, bounded 1–365); it never
  writes a schedule or changes any account's Plan.
- Queue cap is 2000 entries; surplus adds/imports are counted and skipped.
- The queue lives in one browser profile's storage until exported/imported.
- Accounts stay manual: this stage adds no automated X account switching and
  keeps the existing local profile book.
- The userscript panel is unchanged; the General Queue panel is extension-only.
- Smoke test 17 never contacts X and never schedules anything; the corrupt
  record path is covered by unit/model tests, not by the browser smoke.
