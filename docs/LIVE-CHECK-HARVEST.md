# Live check — scrolling harvest and resume

**Status:** run on live X on 2026-12-06 — see
[`LIVE-CHECK-HARVEST-RESULT.md`](LIVE-CHECK-HARVEST-RESULT.md). Tests 1–4
passed; test 5's premise is obsolete (X now embeds posts in Settings). The
procedure stays for re-runs after selector or harvest changes.

**Why this exists:** the rebuild plan and the feature guide must never call a
harvest change "working" from unit tests alone. This is the check that makes it
real.

**Build:** extension `v0.18.2` + the 2026-12-05 harvest change, loaded unpacked
from `extension/`.

**Read-only:** this check only reads and scrolls X. It does not post, like,
bookmark or delete. The only write is the local Library in the extension.

---

## Before you start

1. `chrome://extensions` → Developer mode on → **Load unpacked** → `extension/`.
2. Open `x.com` and sign in.
3. Open the dashboard, go to **Accounts**, and:
   - select the profile;
   - set the timezone to `Africa/Lagos` in **Profile settings**;
   - type the handle into **Handle shown on the X tab**.
4. Go to **Library** and note the **Collected** number (call it C0).

## Test 1 — scroll actually collects below the fold

1. On X, open your **Bookmarks** page.
2. Dashboard → **Sources**.
3. Set **Posts this run** = `100`.
4. Tick **Scroll for more** and **Continue after saved posts**.
5. Click **Harvest open X tab**.
6. Wait. The note should say `Reading the open X tab...`, then a result with a
   scroll count.

**Pass when:**

- the note reports **Collected N** with N > the number of posts visible without
  scrolling (roughly 8–15), and
- it says `after K scroll(s)` with K ≥ 1, and
- **Library → Collected** rose by the same N.

**Fail when:** N is about one screen, the note never changes, or the X tab
jumps but nothing is saved. Record the exact note text.

## Test 2 — resume skips what is already saved

1. Stay on the same Bookmarks page, **without scrolling back to the top**.
   (If the page reloaded, scroll back to the bottom first; the checkpoint is the
   Library, not the scroll position.)
2. Dashboard → **Sources**.
3. Set **Posts this run** = `50`, keep **Continue after saved posts** ticked.
4. Click **Harvest open X tab**.

**Pass when:**

- the new items are ones not already in the Library, and
- the note's duplicate count is not the whole run, and
- **Collected** rises by the new amount, not by re-adding old posts.

**Fail when:** every item is a duplicate and Collected does not move, or the run
stops at one screen with `Stopped at the run limit`.

## Test 3 — unticking Continue re-reads from the top

1. Same page.
2. Untick **Continue after saved posts**.
3. Set **Posts this run** = `20`.
4. Harvest.

**Pass when:** the note reports a large duplicate count and **Collected** does
not rise (or rises only by genuinely new items).

This proves the tick-box is wired and not decorative.

## Test 4 — the hard stop

1. Tick **Scroll for more**.
2. Set **Posts this run** = `5` on a long page.
3. Harvest.

**Pass when:** it stops at 5 and does **not** keep scrolling.

## Test 5 — a page with no posts

1. Open a page with no post articles, for example `x.com/settings`.
2. Harvest with **Scroll for more** ticked.

**Pass when:** it finishes quickly, reports 0 collected, and does not scroll
forever. The run should stop after at most two stable passes.

---

## What to record

Copy this block into a new file `docs/LIVE-CHECK-HARVEST-RESULT.md` and fill it
in:

```
Date:
Browser + version:
Account handle (optional):
Extension build:

Test 1 scroll:        PASS / FAIL  — collected N, scrolls K
Test 2 resume:        PASS / FAIL  — new N, duplicates D
Test 3 untick:        PASS / FAIL  — duplicates D
Test 4 hard stop:     PASS / FAIL  — stopped at N
Test 5 empty page:    PASS / FAIL  — finished in S seconds

Exact note text from each run:
Screenshots:
Defects found (with the step number):
```

## Known gaps this check does not cover

- **Unbookmark/unlike during harvest** — not built yet (Stage 1 remainder).
- **Wrapper → original resolution** — built locally 2026-12-22 (DOM-only: exactly
  one distinct embedded status link in the article wins; zero or several keep
  the wrapper). The live check on a real quote/repost bookmark is **live
  pending** (test account suspended) — see `LIVE-CHECK-WRAPPER.md`.
- **More than 200 new posts in one run** — capped; run again to continue.
- **The Library cap of 500** — at the cap, a harvest refuses to add more.
