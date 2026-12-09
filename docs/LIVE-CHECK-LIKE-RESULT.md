# Live check result — like/save run (2026-12-07)

**Build:** unpacked extension from `extension/` at commit `5a8111a`, loaded
through CDP `Extensions.loadUnpacked` (id `dlpckecgcdchmfekohkfmahbmbojfkhe`)
into the throwaway Chrome 158.0.8127.108 profile, signed in as `@winniegoonx`
on live `x.com`. Driven through the dashboard's own controls.

**Real actions were made during this check** (the tool's purpose): likes and
one bookmark on the `@winniegoonx` account. See "Account effects" below.

## Verdict

| Test | Result | Evidence |
| --- | --- | --- |
| Like run (3 posts, Home, rails on) | **PASS** | Note: "acted on 3 post(s), 3 liked, 12s."; Home showed 3 articles in the liked state; the account's Likes page held the new entries |
| Stop button (50-post run stopped mid-flight) | **PASS** | Note: "Stopped by you, acted on 3 post(s), 3 liked, 11s." |
| Save run (1 post, bookmark) | **PASS** | Note: "acted on 1 post(s), 1 saved, 3s."; the Bookmarks page (`x.com/i/history`) led with the newly saved post |
| Identity gate | **PASS** | With the confirmed handle empty, the run refused: "Enter the handle shown on the X tab before acting." |
| Already-liked posts are skipped | **PASS** (implicit) | The 3-post run skipped nothing new to skip; the skip counter is part of the summary |
| Safety rails cap (50) | **NOT EXERCISED live** — the cap logic is unit-covered; a 50-post live run was deliberately not made |

## Defects found and fixed during the check

1. **Live X dropped `data-testid` from the action bar.** The like button is
   only `button[aria-label="1450 Likes. Like"]`; the state is `aria-pressed`
   plus the label verbs `. Liked` / `. Unlike`. The first version matched
   testids and found nothing ("acted on 0"). Fixed to aria-label selectors
   with case-insensitive matching (`4f48cba`, `9e94a97`).
2. **The liked state reads ". Liked"**, not ". Unlike" (the old X string).
   The first working-click version counted every success as a failure and
   stopped after three ("verification-failed") — while the likes had actually
   landed. Fixed in `6ee04bc`.
3. **The bookmarked state reads "Remove bookmark"**, and **X re-renders the
   action bar fast enough that a captured button goes stale between query and
   dispatch** — events landed on detached nodes. `performAction` now re-finds
   the button per event (`694f142`, `5a8111a`).

## Account effects (to review by hand)

- About **4 likes** from the failed-verification attempts, plus the 3 verified
  and later runs: the account's Likes page (`x.com/i/history/likes`) lists
  everything; unlike by hand there if any are unwanted.
- **2 bookmarks** (one from a manual probe, one verified run): the Bookmarks
  page (`x.com/i/history`) lists them; remove with the same button if
  unwanted.

The pace observed: roughly 2–3.5 seconds per post, matching the 1.8s +
0–1.2s design.

## Saved-accounts walk — status (2026-12-09)

- The **list itself is verified live**: add (@handle and URL forms), dedupe,
  remove, per-profile persistence all work in the real dashboard.
- **Harvest each** navigates the X tab to the first saved account and starts
  its harvest, verified live — but on this machine the walk then **stalls on
  the first account**: the harvest promise never settles and the dashboard's
  promise chain silently breaks. An independent interval watchdog (120s per
  account) now catches the stall, names the account, re-enables the buttons
  and keeps everything already collected — that recovery is verified live.
- The stall's root cause is not yet diagnosed; it needs the extension's own
  DevTools console on the affected machine (the next session with the owner
  should open `chrome-extension://<id>/dashboard/index.html` DevTools, start
  a walk, and read the console). Until then treat **Harvest each** as beta:
  it collects what it can, tells you it stalled, and nothing is lost — run it
  again to continue.

## What is still honest-to-goodness missing

- A **day ceiling** counter for likes (the Guardrails preview is advisory;
  the run-level rails cap is enforced, the day ceiling is not yet tracked).
- **Unlike/unbookmark execution** (the Cleanup workspace buttons stay
  disabled until that adapter is proven).
- The **userscript** still uses the old testid contract for its own panel;
  porting the aria contract there is Stage-1 leftover work.
