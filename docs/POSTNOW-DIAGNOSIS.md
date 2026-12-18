# Post Now live diagnosis — 2026-12-18

Two instrumented live runs on real X (`@winniegoonx`), same unpacked extension
(`dlpckecgcdchmfekohkfmahbmbojfkhe`), same throwaway Chrome profile
(`%TEMP%\opencode\qb-live-profile`, CDP 9333). Both drove the real dashboard
with runtime-only instrumentation (wrapped `chrome.tabs.sendMessage`/`update`,
polled note/DOM state). No repo code was modified for either diagnosis.

- **Run A (05:23 UTC)** — original code (`e6ef65d`): found the `sleep` ReferenceError.
  Fixed in `ceb89a8` (sleep helper, refill returns to Home, catch chain).
- **Run B (16:02 UTC)** — the fixed code (`ceb89a8`): first end-to-end run after
  those fixes. It gets further — refill harvests, tab returns to Home — but the run
  still posts nothing. **A third, still-open defect was found: the Post Now queue
  is built from the worker response envelope instead of `record.value`, so it is
  always empty.**

## Current status

| Defect | Status |
| --- | --- |
| 1. `sleep()` never defined in `live.js` → `ReferenceError` in `refillIfNeeded` | Fixed in `ceb89a8` |
| 2. Refill leaves the X tab on `x.com/i/history` (no inline composer) | Fixed in `ceb89a8` (returns to `x.com/home` + 4 s wait) |
| 3. `onPostNow` passes `{ok, value, revision}` to `buildLibraryState` instead of `record.value` → queue is always `[]` → "0 of N posted, the Library ran dry", `POST_NOW` never sent | **Fixed in `c9f010c`** (+ regression test) |
| 4. `postImmediate` required the composer to *close*; X's inline Home composer only *clears* → real posts were reported `composer-still-open` and their Library ids stayed unused (double-post hazard on retry) | **Fixed in `9357a59`** (accept closed **or** draft cleared; result carries a best-effort `statusUrl`) |

**RESOLVED 2026-12-18 evening:** Post Now verified working end-to-end on live
X through the real dashboard UI — note progression `Preparing → Posting 1 of 1
→ Posted 1 of 1 → 1 of 1 posted` in 5 seconds, caption from the weighted pool,
source link reposted, Library id automatically marked `used`, audit
`post-now-finished {posted: 1, failed: 0}`. Full evidence (three post URLs,
note table, harness hazards) is in `LIVE-CHECK-POSTNOW-RESULT.md`.

## Run B — observed note sequence (2026-12-18, all times UTC)

Preconditions measured live: X Home tab signed in (`profileHref = /winniegoonx`),
dashboard profile `winniegoonx` active, identity input filled (identity gate
passed), one caption saved to the pool, Library `0`, count `1`, confirmation ticked.

| Time | Event |
| --- | --- |
| 16:02:39.101Z | `x.com/home`: `composerCount = 1` with the exact shipped `composer.composerBox` selector |
| 16:02:46.744Z | Post Now clicked (count = 1, confirmation ticked) |
| 16:02:47.430Z | Note: `The Library is short — harvesting Bookmarks to top up...`; X tab navigating |
| 16:02:50.811Z | X tab on `https://x.com/i/history`: **`composerCount = 0`** (sampled again 16:02:52.335Z, 16:02:53.586Z — always 0) |
| 16:02:54.703Z | `[HOOK] tabs.sendMessage type=queuebird:harvest` → response `ok:true` with observations (13 ms later) |
| 16:02:54.718Z | Library record merged: `capturedAt = 16:02:54.718Z`, `harvest.found = 3`, `duplicates = 0`, `unresolved = 0` (read back from storage) |
| 16:02:54.726Z | `[HOOK] tabs.update → https://x.com/home` (the `ceb89a8` Home restore working as intended) |
| 16:02:58.742Z | Audit log `post-now-finished` `{count: 1, failed: 0, posted: 0}` — `step()` exited exactly `sleep(4000)` after the Home restore |
| 16:03:03.329Z | X tab on `x.com/home`, **`composerCount = 1`** (i.e. a composer was available at `step()` time) |
| 16:03:09.431Z | Polled note: **`0 of 1 posted, the Library ran dry.`** Start re-enabled, Stop disabled, badge `idle`, Library label `3` |

Notes on the polling: the note poll at 16:03:03 still showed the refill message
although the audit entry timestamps `step()`'s exit at 16:02:58.742; the audit
write is synchronous with `setPostNowNote`, so treat 16:02:58.742Z as the exact
exit time and the 16:03:09 poll as the first read that observed it (background-tab
throttling on this machine). No dashboard reload occurred at any point — the
injected hooks kept logging for the whole run.

### Exact error / `result.reason`

There is **no `result.reason` and no `chrome.runtime.lastError`**: `POST_NOW` was
**never sent**. The instrumented `chrome.tabs.sendMessage` logged exactly one
message all run (`queuebird:harvest`). The run terminated in `step()`'s entry
guard (`index >= queue.length`, `0 >= 0`), so `lastError` stayed `null`, the note
became `0 of 1 posted, the Library ran dry.`, and the audit trail shows
`post-now-finished {posted: 0, failed: 0}` — no `post-now-item`, no
`post-now-failed`.

### Did the Library refill run?

Yes, fully: navigation to `x.com/i/history`, harvest `ok`, merge of 3 new items
(`library:winniegoonx`, `capturedAt = 16:02:54.718Z`), write succeeded
(`revision = 1`), tab restored to `x.com/home`. The stored items are
`availability: "available"`, `used: false`, with valid numeric `statusId`s —
exactly what `availableIds` accepts.

### X tab URL and composer at POST_NOW time

Not applicable — no send happened. At `step()` time the tab was on
`https://x.com/home` with the inline composer present (`composerCount = 1`).
Composer measured with the exact shipped selector
(`queuebird-core.js` `composer.composerBox`):

- `https://x.com/home`: `composerCount = 1`
- `https://x.com/i/history`: `composerCount = 0`

## Root cause of the current failure (Run B)

`readLibrary(profile)` returns the **full worker response** as `record`
(`{ok, value, revision, reason}` — confirmed live: `recordTopLevelKeys =
["ok","value","revision","reason"]`). Both queue builds in `onPostNow` hand that
whole envelope to the pure model instead of the unwrapped record:

- initial build — `extension/dashboard/live.js` line 2074: `record: library.record,`
- post-refill build — line 2105: `record: refreshed.record,`

`buildLibraryState` → `parseLibrary` cannot parse `{ok, value, revision}`, so the
state is `corrupt` with `items: []`, and `availableIds` returns `[]`. This happens
on **every** run, whether the Library is empty or full, so Post Now can never
reach `step()`'s send.

**Live replay of the exact shipped expression against the live stored record**
(read-only, in the dashboard page, after the run):

```json
{
  "shipped": { "state": "corrupt", "reason": "corrupt-library", "collected": 0, "queue": [] },
  "fixed":   { "state": "ok", "collected": 3,
               "queue": ["2133062335795233113", "2133128842336231557", "2132939754387673381"] }
}
```

The Library **view** is not affected because it unwraps correctly
(`renderLibraryWorkspace`, line 1022: `record: record ? record.value : null`).
That is why the dashboard shows "3 collected" while Post Now insists the Library
ran dry. `harvestIntoLibrary` and `writeLibrary` also unwrap `record.value`
correctly — only the two `onPostNow` call sites have the bug.

(Storage also contains `qb:library::winniegoonx` — double colon — holding one
"direct write test" item from an earlier probe. `libraryModel.libraryKey()`
returns the single-colon `library:winniegoonx`; the double-colon record is a test
artifact, unrelated to this defect.)

## Leading hypothesis (composer-not-found on Bookmarks): verdict

- **Refuted as the live blocker in both runs.** Run A died before any send
  (`sleep` ReferenceError); Run B died before any send (empty queue). In Run B
  the `ceb89a8` Home restore provably worked: the tab was on `x.com/home` with a
  composer when `step()` ran.
- **The underlying measurement is confirmed:** `x.com/i/history` has no inline
  composer (`composerCount = 0`), `x.com/home` has one. Without the Home restore
  the next failure would indeed have been `composer-not-found`.

## Is the note reset a dashboard reload? Does the run continue?

- Run A: no reload (instrumentation marker survived, no `pagehide`); the run
  **froze** on the refill note with Start disabled — an unhandled rejection.
- Run B: no reload; the run **completed to `step()`'s exit** and re-enabled
  Start. It does not continue posting afterwards.
- The earlier session's "note flips back to the initial text" matches a dashboard
  page reload (the known driver/Chrome instability), not product behaviour.

## Minimal fix recommendation (for the open defect)

In `extension/dashboard/live.js`, unwrap the worker response at the two
`onPostNow` queue-build sites (both are already guarded by `record.ok === true`):

```js
// line 2074 (initial build)
record: library.record.value,
// line 2105 (post-refill build)
record: refreshed.record.value,
```

No other changes are needed for this defect: the refill, Home restore, harvest
merge, and used-marking (`writeLibrary`) already handle the record shape
correctly. After this fix the run reaches `POST_NOW` on `x.com/home` with the
composer present — the direct `POST_NOW` path itself was already proven on live
X on 2026-12-17 (`docs/LIVE-CHECK-POSTNOW-RESULT.md`).

Suggested regression test: feed `readLibrary`'s exact return shape
(`{record: {ok, value, revision}, ids, missing}`) through the `onPostNow` queue
build and assert a non-empty queue for a record with available items, so the
envelope/unwrap mismatch cannot recur silently.

Then re-run the live Post Now check (count = 1–2) to confirm an actual post and
the `setUsed` write, and finally the 5-case harvest live-check
(`docs/LIVE-CHECK-HARVEST.md`).

## Run A — original failure, for the record (05:23 UTC, code `e6ef65d`)

Note sequence: `Tick the confirmation…` → click → `Preparing 1 post(s)…` →
`tabs.update → x.com/i/history` → `The Library is short…` →

```
ReferenceError: sleep is not defined
    at refillIfNeeded (dashboard/live.js:2036:15)
```

`sleep(...)` was called in 5 places in `live.js` but defined in none of the
scripts the dashboard loads. The chain died as an unhandled rejection before any
harvest or `POST_NOW`; the note froze, Start stayed disabled, and no audit entry
was written. Fixes implemented in `ceb89a8`: `sleep` helper defined, refill
returns the tab to Home with a 4 s wait, and a `.catch` on the refill chain that
surfaces errors in the note and re-enables Start. Verification before that
commit: `node --check`, `npm run check`, `npm test` (789 passing),
`npm run build:check` — all passed.

## Evidence files

Run B (this diagnosis):

- Full timestamped timeline + console capture: `%TEMP%\opencode\xsched-live\postnow-timeline.json`
- Dashboard screenshot at run end (note `0 of 1 posted, the Library ran dry.`): `%TEMP%\opencode\xsched-live\shots\dash-after.png`
- Read-only live replays: `%TEMP%\opencode\xsched-live\probe-library.cjs`, `probe-log.cjs`, `probe-queue.cjs` (outputs quoted above)
- Harness (console/pageerror capture, control API 9335): `%TEMP%\opencode\xsched-live\postnow-driver.cjs`, run script `postnow-run.cjs`

Run A:

- Console + exceptions: `%TEMP%\opencode\xsched-live\diag\console.jsonl`
- Timestamped samples: `%TEMP%\opencode\xsched-live\diag\timeline.jsonl`
- `chrome.tabs` event log: `%TEMP%\opencode\xsched-live\diag\dashboard-events.json`
- Screenshots: `%TEMP%\opencode\xsched-live\diag\dash-final.png`, `x-final.png`

No credentials, cookies, tokens, or keys were captured or logged by either probe.
