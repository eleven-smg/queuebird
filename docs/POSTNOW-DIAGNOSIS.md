# Post Now live diagnosis — 2026-12-18

Diagnosed on live X with the unpacked extension (`dlpckecgcdchmfekohkfmahbmbojfkhe`,
commit `e6ef65d`, clean tree), Chrome started by the throwaway harness
(`%TEMP%\opencode\xsched-live\driver.cjs`, profile `%TEMP%\opencode\qb-live-profile`,
CDP 9333). The dashboard was driven through Playwright-over-CDP with
runtime-only instrumentation (a wrapped `chrome.tabs.sendMessage`/`update` and a
note `MutationObserver` injected into the dashboard page). No repo code was
modified for this diagnosis.

## Observed note sequence (all times UTC, 2026-12-18)

| Time | Event |
| --- | --- |
| 05:23:56.390Z | Dashboard loaded; note: `Tick the confirmation to enable Post Now.`; profile status `active` (`winniegoonx`), Library `0` |
| 05:23:56.404Z | Identity input filled; dashboard shows `Identity: confirmed @winniegoonx.` |
| 05:23:57.916Z | Post Now clicked (count = 1, confirmation ticked) |
| 05:23:57.922Z | Note: `Preparing 1 post(s) for @winniegoonx...` |
| 05:23:57.923Z | `chrome.tabs.update` → tab `1670656109` navigated to `https://x.com/i/history` |
| 05:23:57.925Z | Note: `The Library is short — harvesting Bookmarks to top up...` |
| 05:23:57.936Z | **`ReferenceError: sleep is not defined` at `dashboard/live.js:2036:15` (in `refillIfNeeded`, called from `live.js:2055:13`)** |
| 05:24:02–03Z | X tab finishes loading `https://x.com/i/history` (5 articles) |
| 05:23:57→05:25:33Z | Note never changes again; Library stays `0`; no `HARVEST` message is ever sent; no `POST_NOW` message is ever sent; Start stays disabled, Stop stays enabled; dashboard instrumentation marker unchanged (no page reload, no `pagehide`) |

## Exact error

```
ReferenceError: sleep is not defined
    at refillIfNeeded (chrome-extension://dlpckecgcdchmfekohkfmahbmbojfkhe/dashboard/live.js:2036:15)
    at chrome-extension://dlpckecgcdchmfekohkfmahbmbojfkhe/dashboard/live.js:2055:13
```

`sleep(...)` is called 5 times in `live.js` (lines 1800, 1806, 1828, 2036, 2129)
but is defined in none of the 15 scripts `dashboard/index.html` loads. The first
call throws synchronously inside `refillIfNeeded`, the promise chain dies as an
unhandled rejection, and `step()` is never reached — so there is **no
`result.reason` and no `chrome.runtime.lastError` to capture: no message is
ever sent**. `recordAudit('post-now-failed')` never fires either, which is why
the earlier session saw nothing in the audit trail.

## X tab URL and composer state at POST_NOW time

POST_NOW was **never sent**. At the moment the run died, the X tab was on
`https://x.com/i/history`.

Composer measurement with the exact shipped selector
(`queuebird-core.js` `composer.composerBox`):

- `https://x.com/home`: `composerCount = 1` (inline composer present)
- `https://x.com/i/history`: `composerCount = 0` (sampled repeatedly; also at run end)

## Leading hypothesis: refuted as the live blocker, confirmed as the next failure

- **Refuted:** the run does not fail with `composer-not-found`, because the
  orchestration dies *before* any `POST_NOW` is sent (the `sleep` ReferenceError
  above). The refill's `askHarvest` is never reached either, so the Library
  refill did **not** run.
- **Confirmed (latent):** the refill leaves the X tab on `x.com/i/history`,
  where the inline composer is measurably absent (`composerCount = 0`). Once the
  `sleep` bug is fixed, `postImmediate` will run on that tab and return
  `composer-not-found` exactly as hypothesized. Both bugs must be fixed for an
  end-to-end run.

## Is the note reset a dashboard reload? Does the run continue?

- **No reload occurred** in this run: the injected instrumentation marker
  survived the whole window, no `pagehide`/`beforeunload` fired, and the note
  never flipped back to the initial text — it froze on
  `The Library is short — harvesting Bookmarks to top up...`.
- **The run does not continue.** `postNowRunning` stays `true`, Start stays
  disabled, Stop stays enabled, and the note is frozen until the dashboard is
  reloaded. The earlier session's "note flips back to the initial text"
  observation matches a dashboard page reload (the known driver/Chrome
  instability), not product behaviour; the deterministic product behaviour is a
  silent freeze with an unhandled promise rejection.

## Root cause

`dashboard/live.js` calls a `sleep(ms)` helper that was never defined (and is
not defined by any other loaded script). Every code path that uses it throws
`ReferenceError` on first use:

- `refillIfNeeded` (line 2036) — Post Now with a short Library: **the observed
  live failure** (run dies right after navigating the X tab to
  `x.com/i/history`).
- The post-success continuation `sleep(3000).then(step)` (line 2129) — even with
  a full Library, the run would die silently after the first successful post.
- The source-walk loop (lines 1800, 1806, 1828) — same failure class.

## Minimal fix recommendation

1. **Define the missing helper once** near the top of the `live.js` IIFE:

   ```js
   function sleep(ms) {
     return new Promise(function (resolve) { setTimeout(resolve, ms); });
   }
   ```

   This alone fixes the observed stall and the two latent call sites (post loop
   continuation and source walk).

2. **Return the X tab to a composer surface after the refill**, before
   `step()` runs — e.g. after `refillIfNeeded()` resolves, `chrome.tabs.update(tab.id, { url: 'https://x.com/home' })`
   and wait for load, mirroring the existing 8 s navigation wait. Otherwise the
   very next failure will be `composer-not-found` (composer measured absent on
   `x.com/i/history`, present on `https://x.com/home`).

3. *(Hardening, optional)* attach a `.catch` to the `refillIfNeeded().then(...`
   chain that writes the error into the Post Now note and re-enables Start, so
   a dead run can never freeze the UI silently again.

## Fixes implemented (2026-12-18)

Both root causes are fixed in `extension/dashboard/live.js`:

1. **`sleep` helper defined** near the top of the IIFE (line 56).
2. **Refill returns the tab to Home** (`https://x.com/home`) and waits 4 s
   before the next `step()`, so the composer exists for `POST_NOW`.
3. **Hardening:** the `refillIfNeeded().then(...)` chain now has a `.catch`
   that writes the error to the Post Now note and re-enables Start/Stop, so a
   dead run can never freeze the UI silently again.

Verification before commit:
- `node --check extension/dashboard/live.js` — passed
- `npm run check` — passed
- `npm test` — 789 passing, 0 failing
- `npm run build:check` — passed

Live two-post verification is still pending because the throwaway Chrome
profile is logged out and no password is available in this session.

## Evidence files

- Console + exceptions (dashboard and X tab): `%TEMP%\opencode\xsched-live\diag\console.jsonl`
- Timestamped dashboard/X samples: `%TEMP%\opencode\xsched-live\diag\timeline.jsonl`
- Instrumented `chrome.tabs` event log: `%TEMP%\opencode\xsched-live\diag\dashboard-events.json`
- Screenshots: `%TEMP%\opencode\xsched-live\diag\dash-final.png`, `%TEMP%\opencode\xsched-live\diag\x-final.png`

No credentials, cookies, tokens, or keys were captured or logged by this probe.
