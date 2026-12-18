# Harvest cleanup live check — VERIFIED (2026-12-18)

Feature: opt-in **Unlike after harvest** / **Unbookmark after harvest** /
**Dry run** checkboxes in Sources (commit `f7d4e02`). Verified on real X,
signed in as `@winniegoonx`, on the Likes surface
(`x.com/winniegoonx/likes`, which X now serves at `x.com/i/history/likes` —
`core/surface.js` classifies both as `likes`). Driven through the real
dashboard controls; button states read with the same aria-label selectors the
content script uses (this X build renders no `data-testid` on the action bar).

## Run 1 — dry run (limit 2, *Unlike after harvest* + *Dry run* ticked)

Note captured on `#harvest-note`:

> Collected 2, skipped 0 duplicate(s), 0 unresolved. Stopped at the run limit.
> **Dry run: would touch 2 post(s), nothing was clicked.**

| Post | Library after | Like button before | Like button after |
| --- | --- | --- | --- |
| A `@Val5foc` `2133698991674077653` | added | `1877 Likes. Liked`, pressed=true | `1889 Likes. Liked`, pressed=true |
| B `@FemmeHQ` `2133756101707632930` | added | `26636 Likes. Liked`, pressed=true | `26685 Likes. Liked`, pressed=true |

Both posts collected into the Library; **neither was unliked**. (Like counts
drift on viral posts; the state word and `aria-pressed` are the evidence.)

## Run 2 — real cleanup (limit 4, *Unlike after harvest* only)

Note:

> Collected 4, skipped 0 duplicate(s), 0 unresolved. Stopped at the run limit.
> **Cleanup: 4 changed.**

The run collected the next four posts after A and B (C, D, E, F below),
wrote them to the Library (15 items total), then unliked all four.

| Post | Collected | Result on X |
| --- | --- | --- |
| C `@ske_ske` `2133535892333793503` | run 2 | unliked — own status page now reads `5141 Likes. Like`, `aria-pressed="false"` (baseline `5140 Likes. Liked`, pressed=true) |
| D `@Itismesimi` `2133556154374455513` | run 2 | unliked — no longer on the Likes page |
| E `@therealbigwinn1` `2133664678962204844` | run 2 | unliked — no longer on the Likes page |
| F `@Lyseprx4n` `2133738104871862742` | run 2 | unliked — no longer on the Likes page |

After the run the Likes page still shows **A and B as `Liked`** — the posts the
dry run had already collected were *not* touched by the later real run,
because cleanup only acts on ids that were **newly added by that run**.

## What this proves

1. **Dry run collects but never clicks** and says exactly what it would touch.
2. **The cleanup really unlikes on X**, after the Library write, with the
   state flip verified per post (`Cleanup: 4 changed`, no failures).
3. **Only newly-added ids are acted on** — earlier Library entries keep their
   likes/bookmarks.
4. Unliked posts leave the Likes surface, and their own status page shows the
   un-liked state.

Audit: `harvest-completed {added: 2}` (seq 10) and `{added: 4}` (seq 11).

Not covered in this run: the Bookmarks → unbookmark path (same planner and
rails, different surface) and the three-consecutive-failures stop. Those are
unit-tested; a Bookmarks live pass is a nice-to-have, not a blocker.
