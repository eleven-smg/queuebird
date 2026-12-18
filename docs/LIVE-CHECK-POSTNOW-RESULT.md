# Post Now live check — VERIFIED WORKING (2026-12-18)

Post Now now works end-to-end on real X (`@winniegoonx`), driven through the
actual dashboard UI (count field, confirmation checkbox, **Post now** button).
Three real posts went out during verification; the last one exercised the
fully fixed pipeline and was reported, marked and audited correctly.

Commits: `ceb89a8` (sleep/Home restore), `c9f010c` (queue envelope),
`9357a59` (composer-clear verification). CI green on all three; `npm run
verify` = 800 tests, 0 failures.

## Final verified run (17:47:40–17:47:45 UTC)

Dashboard note progression, captured by a MutationObserver on `#postnow-note`:

| Time (UTC) | Note |
| --- | --- |
| 17:47:40 | Tick the confirmation to enable Post Now. |
| 17:47:41 | Preparing 1 post(s) for @winniegoonx... |
| 17:47:41 | Posting 1 of 1: caption "Queuebird live check - posted by my own scheduler."... |
| 17:47:42 | **Posted 1 of 1. Next in ~3s...** |
| 17:47:45 | **1 of 1 posted.** |

- The caption came from the saved weighted pool (`Queuebird live check…|7`,
  `Scheduler test post.|1`); the text only exists in that pool, so the pool →
  plan → composer path is proven.
- The posted text was the caption plus the next unused Library link
  (`@ashleyrojaz`, status `2132939754387673381`).
- **Library `used` flipped automatically** for that id right after the post.
- Audit log: `post-now-item {statusId: 2132939754387673381}` then
  `post-now-finished {count: 1, failed: 0, posted: 1}`.
- The inline Home composer was empty after the post — the exact signal the
  fixed verification waits for.

## The three posts on @winniegoonx (all deletable test content)

| Post URL | Caption | Source link reposted | Library `used` |
| --- | --- | --- | --- |
| `/winniegoonx/status/2133971639461192040` | Queuebird live check… | `@lunnaverra` `2133062335795233113` | marked by hand (false-negative era) |
| `/winniegoonx/status/2133978542623105295` | Queuebird live check… | `@bhadgal040` `2133128842336231557` | marked by hand (false-negative era) |
| `/winniegoonx/status/2133982546270843247` | Queuebird live check… | `@ashleyrojaz` `2132939754387673381` | **marked by the fixed flow** |

All three captions were the weight-7 entry; with one or two draws per run the
7:1 pool rarely surfaces the weight-1 caption. Weight-to-slot assignment is
covered by the caption-pool unit tests.

## Bugs found and fixed during this verification

1. **`sleep is not defined`** froze the first run and the saved-accounts walk
   (`ceb89a8`); the walk also had no rejection handlers (`664d895`).
2. **The queue was always empty.** `readLibrary()` returns the worker envelope
   `{ok, value, revision, reason}`, but `onPostNow` passed that envelope to
   `buildLibraryState()` instead of `record.value` — `parseLibrary` failed, so
   `availableIds` was `[]` and every run ended "the Library ran dry" while the
   Library view showed items. Fixed at both call sites (`c9f010c`) with a
   regression test (`tests/library-model.test.js`: "the read worker envelope is
   not a library record").
3. **False negative on Home: `composer-still-open`.** `postImmediate` waited
   for the composer to *close*. X's inline Home composer never closes — it
   *clears*. Posts A and B went out but were reported failed, which also left
   their Library ids unused (a double-post hazard on retry; both were marked
   used by hand once the posts were confirmed on the profile). Verification now
   accepts **composer closed OR draft cleared**, and the result carries a
   best-effort `statusUrl` from X's success toast (`9357a59`).

## Harness hazards encountered (environment, not product)

- The throwaway Chrome redirected `/home` → `/explore` during one run, which
  produced `composer-not-found`. Post Now needs the inline composer, so the X
  tab must really be on `/home`; the failure stopped the run safely.
- Content-script edits do **not** reach an already-loaded extension. Page
  reloads pick up dashboard changes, but `content.js` changes need an
  extension reload (the harness was restarted for run C).
- The driver's background shell timeout tree-killed both the driver and its
  child Chrome; login and extension storage survived in the on-disk profile.
- One probe navigated the Home tab away by matching too broad a URL pattern;
  this was a test-script bug, not a product bug.

## Interim record from 2026-12-17 (superseded, kept for history)

The Post Now feature (commit `2d2bb5d`) was built but could not complete a
full end-to-end run on this machine. What was proven then:

1. **The immediate-post path works.** A direct `POST_NOW` message inserted
   caption + link, clicked Post, and the post appeared on Home
   ("test caption\nx.com/i/status/12345…"). The 6-second verification window
   was raised to 15 seconds (`0f26e36`).
2. **Harvest on the Bookmarks tab collects posts** (10 posts merged from
   `x.com/i/history`).
3. **Refill bug fixed** — the refill harvested the wrong tab;
   `harvestIntoLibrary` now accepts the tab it was given (`0f26e36`).
4. **Relative-href resolution** produces absolute URLs for the merge.

The open items from that note (orchestration reset, `composer-still-open`)
are the bugs fixed above.
