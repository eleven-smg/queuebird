# Saved-accounts walk live check — VERIFIED (2026-12-18)

Feature: **Harvest each account** — a saved list (rights holder + employees),
walked one by one: navigate the X tab to each profile and harvest up to 25 new
posts per account. The first-account stall diagnosed in `POSTNOW-DIAGNOSIS.md`
(a missing `sleep()` and no rejection handlers on the walk chain, fixed in
`ceb89a8` + `664d895`) is closed with this run.

## The run (18:28:08–18:28:32 UTC)

Driven through the real dashboard: two accounts added via **Add account**
(`@lunnaverra`, `@ashleyrojaz`), then **Harvest each account** clicked. Note
progression on `#source-list-note`:

| Time (UTC) | Note |
| --- | --- |
| 18:28:08 | Walking 1 of 2: @lunnaverra... |
| 18:28:18 | @lunnaverra: Collected 25, skipped 0 duplicate(s), 0 unresolved after 3 scroll(s). Stopped at the run limit. (1/2) |
| 18:28:21 | Walking 2 of 2: @ashleyrojaz... |
| 18:28:29 | @ashleyrojaz: Collected 4, skipped 0 duplicate(s), 0 unresolved after 2 scroll(s). (2/2) |
| 18:28:32 | **Walk finished. 2 of 2 account(s), 29 post(s) collected in total.** |

## Audit trail (`qb:log`)

- seq 12 `source-walk-account` — "Walked @lunnaverra" `{added: 25, timedOut: false}`
- seq 13 `source-walk-account` — "Walked @ashleyrojaz" `{added: 4, timedOut: false}`
- seq 14 `source-walk` — "Harvest walk finished" `{accounts: 2, collected: 29, stopped: false}`

## Result

- The walk **reached account 2** — the stall is fixed.
- Library grew 15 → 44 items; the 25-post limit per account engaged (stops at
  the run limit and says so).
- The walk button re-enabled at the end; no watchdog needed, no tab reload.
- Read-only, as designed: no likes, saves or posts during the walk.
