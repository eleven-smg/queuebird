# Schedule all live check — VERIFIED (2026-12-18)

Feature: **Schedule all** (Plan workspace) — hands every slot of the built
preview to X's native scheduler, one scheduled post per page load, each with a
caption from the weighted pool plus the post's link. Built in `9ffaaea`, with
three live-run fixes (`f901630`, `ab64cb3`, `bef7b0a`) and one cosmetic fix
(`2c45b09`). Verified on real X as `@winniegoonx`, driven through the real
dashboard UI.

## The verified run (20:57:18–20:57:35 UTC)

Preview: 1 slot — Fri 18 Dec 23:00 (Africa/Lagos) for id `2133045370116509787`.
Dashboard note progression on `#plan-note`:

| Time (UTC) | Note |
| --- | --- |
| 20:57:18 | Scheduling 1 slot(s) for @winniegoonx... |
| 20:57:24 | Scheduling 1 of 1: Fri 18 Dec 23:00 for @winniegoonx... |
| 20:57:32 | **Scheduled 1 of 1. Next in ~3s...** |
| 20:57:35 | **1 of 1 scheduled.** |

- The preview row flipped to `scheduled (Will send on Fri, Dec 18, 2026 at
  11:00 PM)` — X's own chip, read back by the content script.
- Audit: `plan-batch-start {slots: 1}` → `plan-batch-slot {chip: "Will send on
  Fri, Dec 18, 2026 at 11:00 PM"}` → **`plan-batch-finished {scheduled: 1,
  failed: 0, uncertain: 0, total: 1}`**.
- The Library id flipped to `used` automatically.
- X's Scheduled tab (`/compose/post/unsent/scheduled`) listed the post.

## The full lifecycle closed the loop

An earlier slot (id `2133048055385502179`, scheduled during the debugging runs
for 22:00 Lagos / chip "Will send on Fri, Dec 18, 2026 at 10:00 PM") **fired on
time by itself**: at 21:05 UTC the profile showed it as a normal post,
`/winniegoonx/status/2134030945623629962`, caption from the weighted pool plus
the reposted link — published by X's scheduler, not by the extension. Schedule
all → X scheduler → on-time publish is proven end to end.

## What the live runs found and fixed

1. **`x-tab-unreachable`** — the batch reloaded the X tab wherever the operator
   had left it. Fixed (`ab64cb3`): the batch navigates to `x.com/home` first,
   like Post Now does.
2. **`instant-mismatch`** — the profile timezone said `UTC` while the browser
   runs `Africa/Lagos`; X's picker renders the browser zone, so the chip never
   matched. Harness configuration: the profile timezone must match the browser
   (set to `Africa/Lagos`). The guard itself (below) was also corrected
   (`f901630`).
3. **Too-soon check on raw slot times** — the plan builder emits non-quarter
   times (e.g. 19:56) that X's picker rounds to the nearest quarter. The check
   now tests the rounded instant: a slot is schedulable exactly when its
   rounded time is still in the future (`f901630`). It correctly refused two
   runs whose first slot had drifted under a minute away.
4. **Same slot scheduled repeatedly** — the first successful run never called
   `core.batch.attempt()` before sending, so `verify()` was invalid and
   `next()` returned the same slot forever: one slot was handed to X three
   times (audit seq 20–22) before a picker error stopped it. X replaced rather
   than duplicated, so exactly one scheduled post existed — but the bug was
   real and is fixed (`bef7b0a`): the attempt is recorded before anything
   touches X, a submitted-but-unverified slot is never retried, and a lost
   response stops the batch with "need a hand-check in X's Scheduled tab".
5. Finish-note cosmetic: the summary was overwritten a second later by a
   storage refresh; the note now stays until the next preview is built
   (`2c45b09`).

## Test posts on @winniegoonx from this feature

| Post | Where | Deletable |
| --- | --- | --- |
| `/winniegoonx/status/2134030945623629962` — published 22:00 Lagos | timeline | yes |
| scheduled for 23:00 Lagos (id `2133045370116509787`) | X's Scheduled tab (`/compose/post/unsent/scheduled`) | yes |

## Limits and notes

- One scheduled post per page load: the batch reloads the X tab between slots
  (the content script's one-shot publish guard locks after a submit). Budget
  roughly 20–40 s per slot.
- A failing or unclear slot stops the batch — remaining slots stay `pending`
  and nothing is silently skipped.
- The window must have start before end (the plan builder refuses
  `start == end`), and the first slot lands about a minute after you click
  **Build preview** — set the window start far enough out or rebuild.
- Two dashboards can accumulate in the harness if the launcher is opened
  twice; harmless, close one.
