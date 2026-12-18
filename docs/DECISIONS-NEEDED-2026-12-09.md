# Decisions needed — 2026-12-09

The like/save tool and the saved-accounts list are built and (mostly) verified
on live X. Before Post Now and the queue are wired, two decisions are needed.
Each has the option I recommend and why.

## 1. What Post Now actually posts

Your definition: the queue is harvested + shuffled + selected, and Post Now
draws from the top. A queue item needs a **caption** — what goes in the post?

**Recommend: the post's own link as the caption, with an optional caption
typed per run** (a small caption box next to Post Now; empty = link only).
Reason: your X posts are link reposts, the Library stores the link, and a
typed caption covers the cases where you want words on top; the userscript's
separate caption pool can be wired later if you want automatic rotating
captions.

## 2. Post Now timing

**Recommend: Post Now schedules the top queue item 10 minutes ahead** (X's
composer minimum safety margin) rather than posting literally now, with the
time shown in the confirmation before you click.
Reason: it uses the same verified scheduling path as Publish (the composer's
native scheduler), keeps the false-success check, and 10 minutes is still
"now" for your purposes; literal instant posting would need the composer's
Post button path verified separately.

## 3. Walk stall diagnosis — ROOT CAUSE FOUND (2026-12-18), fix pushed

The saved-accounts walk (Harvest each) stalled on the first account because
`sleep()` **did not exist** in `extension/dashboard/live.js` — the walk called
`sleep(6000)` right after navigating the tab, which threw
`ReferenceError: sleep is not defined` inside a promise chain with **no
rejection handler**, so the walk died silently and only the 120 s watchdog
reported it. The same missing helper froze Post Now (see
`POSTNOW-DIAGNOSIS.md`).

**Fixed:** `sleep()` is defined, and every hop of the walk now has a rejection
handler — one bad account reports `@handle failed (reason); the walk moved on`
and the walk continues instead of freezing. Commits `ceb89a8` and `664d895`;
`npm run verify` green (799 tests); CI green on both.

**Still needed from you (5 minutes):** ~~open the dashboard, start a walk over
your saved list, and confirm it reaches account 2 of 2.~~ **DONE — verified
live 2026-12-18:** a 2-account walk reached account 2 of 2 and collected 29
posts (`LIVE-CHECK-WALK.md`).

## Already decided and shipped (no action needed)

- Harvest surface guard with an "Allow any page" escape hatch (live-verified).
- Session mode 12 × 4 = 48/day replacing the daily cap (verified in UI).
- Like/save tool with stop, pace and rails (live-verified).
- Day counter for likes (80/day default, gates runs with rails on).
- Saved accounts list with the walk + stall watchdog (list verified; walk beta).
- X limits recorded: ~50 posts/day unverified; ~1,000 stored scheduled ceiling.
