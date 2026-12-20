# Analytics live check — local workspace VERIFIED (2026-12-20)

Feature: **Own-account analytics** (Stage 11) — best posts above a likes
threshold, day×hour best-times heatmap in the profile's timezone, CSV export.
Read-only: nothing in this workspace touches X.

## Verdict

| Part | Result | Evidence |
| --- | --- | --- |
| Post parser, engagement, summary with honest views, threshold/sort, heatmap (incl. DST), best times, CSV | **VERIFIED (unit)** | `tests/analytics.test.js` 11/11 |
| Stored record, corrupt refusal, paste parser, IANA timezone resolver (unknown → UTC), report assembly | **VERIFIED (unit)** | `tests/analytics-model.test.js` 8/8 |
| **Analytics** workspace in the built unpacked extension | **VERIFIED** in local headless Chromium (no X contact) | browser smoke test below |
| Live scan of the own profile's `/posts` and Fetch/Stop buttons | **LIVE PENDING — buttons disabled** | Live testing paused while the account is suspended; no selector shipped untested |

Full suite: **888 tests, 0 failures** (`npm run verify` green, manifest
`0.18.2`, core bundle 31 modules).

## Built extension check (local Chromium, unpacked `extension/`)

Command:

```
node --test --test-name-pattern="Analytics workspace" browser-smoke/extension.cjs
```

Result: `✔ the Analytics workspace builds a report from a pasted scan, applies
a threshold and exports CSV (6206 ms)` — 1 test, 1 pass, 0 fail.

What the test does, only through the dashboard's own controls (profile
`alice`, timezone `UTC`):

1. Opens the dashboard and navigates to **Analytics**; both live buttons
   (Fetch analytics, Stop) are disabled.
2. Pastes a three-post scan (two posts at Tuesday 10:00 UTC with 6,000 likes
   each, one with 10 likes; one post without a views count) and clicks
   **Build report**.
3. Stats read Posts `3`, Engagement `12047`, Avg / post `4015.7`, Views
   `90100`; the record badge reads `saved`; Best posts badge `2 of 3` and the
   table lists `#1001` and `#1002` but not `#1003`; the zone badge reads `UTC`;
   the Tuesday 10:00 heatmap cell has `data-count="2"` and `data-avg="6017.5"`;
   the top time slots list Tuesday 10:00; the note starts `Saved 3 posts`.
4. Lowers the threshold to `10`, clicks **Apply threshold**: badge becomes
   `3 of 3`, note `Threshold set to 10 likes.`
5. Pastes `not json` and clicks **Build report**: refused with `not valid
   JSON`, still 3 posts saved.
6. Clicks **Export CSV**: a real download named
   `queuebird-analytics-alice.csv` arrives with the exact header row and 4
   lines (header + 3 posts).
7. Reads `qb:analytics:alice` in the worker: 3 posts, threshold 10, numeric
   `savedAt`.
8. Reloads the dashboard: after opening Analytics, Posts `3`, threshold input
   `10`, Best posts badge `3 of 3` — the saved report survives a reload.

Shell navigation with ten workspaces (`node --test --test-name-pattern=
"generated dashboard shell renders" browser-smoke/extension.cjs`): pass. The
DM Bot browser test was re-run after the nav change: pass.

## Why the live part is not wired

Scrolling the own profile's `/posts` and reading each post's time and
engagement labels needs selectors verified on a live profile, including
formats like `1.2K` / `1M` and localized labels. Live testing is paused while
the test account is suspended, so the Fetch and Stop buttons stay disabled
rather than shipping untested selectors. The content-script scan only has to
feed `parsePosts` in `core/analytics.js` — the exact parser proven above.

## Safety properties already enforced by the tested code

- Read-only: there is no write path to X in the workspace. The only stored
  record is local (`qb:analytics:<handle>`); a corrupt record is refused and
  never overwritten.
- A malformed post refuses the whole scan (`invalid-post` / `invalid-posts`)
  instead of mixing real counts with guessed zeros.
- Views are totalled only when a post supplied a count; otherwise Views reads
  `not in scan` or the table shows `-`, never `0`.
- Times are shifted by the profile timezone (DST-aware via `Intl`) before
  day/hour bucketing; an unknown zone falls back to UTC and the badge says
  `(unknown zone)`.
- Max 5000 posts per scan; hostile getters fail closed.

## Limits

- Live profile fetch: not built (disabled).
- The threshold filter is on likes only (default 5000), as requested; the
  Engagement column is likes + reposts + replies.
- A slot with one viral post can top the best-times list; the Posts column in
  the top-slots table shows the sample size.
