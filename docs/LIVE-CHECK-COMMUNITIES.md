# Communities live check — dashboard verified, live posting blocked (2026-12-19)

Feature: **Communities workspace** (Stage 10) — named collections of community
ids/URLs, session → collection mapping, a local plan that spreads unused
Library posts across the collection's communities, and (when a member account
is available) live community posting.

**Verdict**

| Part | Status | Evidence |
| --- | --- | --- |
| Collections, session mapping, plan (local) | **VERIFIED in the built extension dashboard** | Real clicks below on the unpacked `extension/` in the harness Chrome (`dlpckecgcdchmfekohkfmahbmbojfkhe`), profile `@winniegoonx`, 2026-12-19 |
| Unit tests | **PASS** | `tests/communities.test.js` (13) + `tests/communities-model.test.js` (5) inside `npm run verify` = 818 tests, 0 failures |
| Live community posting / scheduling | **BLOCKED — not verified** | X refuses `@winniegoonx` a community join ("Your account state is not valid") and refuses to open the composer for non-members; see `LIVE-CHECK-COMMUNITIES-PROBE.md` |

## What was clicked (evidence)

The unpacked extension dashboard was opened at
`chrome-extension://dlpckecgcdchmfekohkfmahbmbojfkhe/dashboard/index.html` with
active profile `@winniegoonx`, and driven only through its own controls.

| Step | Inputs | Observed result |
| --- | --- | --- |
| Navigation | — | Eight tabs in order: Accounts, Sources, Library, Plan, Publish, **Communities**, Cleanup, Settings. Stats read `0 / 0 / 0`; note: "Create a collection and add communities first." |
| Create collection | New collection name `Tech` → **Create collection** | Stats `collections 1, communities 0, sessions 0`; collection appears in both "Add to collection" and "Sessions → Collection" lists (`Tech`). |
| Add community (bare id) | Community `1840500894334603337` → **Add community** | Row added: `Tech · Community 1840500894334603337 · Open · Remove`. |
| Add community (URL form) | Community `https://x.com/i/communities/1888700081676931372` → **Add community** | Normalised and added: `Community 1888700081676931372`. Stats `communities 2`. |
| Refuse junk | Community `not-a-community` → **Add community** | Note: "That is not a community id or URL. Use the numeric id or x.com/i/communities/<id>." Nothing added. |
| Assign session | Session `1`, Collection `Tech` → **Assign session** | Note: "Session 1 → Tech."; planning card note: "Ready to plan for session 1 → Tech. Click Build community plan."; stats `sessions 1`. |
| Build plan | Plan for session `1`, Posts per community `3` → **Build community plan** | Badge `preview`; **6 rows** — 3 to community `1840500894334603337` starting from the top of the unused Library queue, then 3 to community `1888700081676931372` starting further down the queue (ids `2117162357327536434`, `2133698991674077653`, `2133756101707632930`). Note: "Ready: 6 row(s) across 2 community(s) for @winniegoonx — session 1 (Tech), up to 3 post(s) per community. Local only: nothing was posted or scheduled." |
| Remove community | **Remove** on `1888700081676931372` | Note: "Removed community 1888700081676931372 from Tech."; remaining row `Tech · 1840500894334603337`; stats `collections 1, communities 1, sessions 1`. |

Nothing was sent to X during this dashboard check; the live post buttons are
disabled and labelled "disabled until verified".

## Live X probe (same day)

See `LIVE-CHECK-COMMUNITIES-PROBE.md` for the full record. Summary:

- Community pages exist (`x.com/i/communities/<id>`), with a **Join** button
  and a **Post** link, but clicking **Post** as a non-member shows:
  *"Posting in a Community — To post, you must first become a member."*
- The ordinary composer `/compose/post` has **no community/audience selector**.
- Clicking **Join** on two unrelated public communities returned:
  *"Sorry, you can't join right now. Your account state is not valid."* So the
  block is on the account, not on one community.
- Whether X's native scheduler accepts community posts therefore remains
  **unproven**; the legacy note (scheduler is personal-post only) still stands
  unverified until a member account runs the acceptance steps.

## Not verified / limits

- **Live community post** and **live scheduled community post**: blocked until
  an X account that can join a community is signed into the harness.
- **"Already posted to this community" memory** (`communities-done:<handle>`):
  the planner reads it and skips recorded ids, and `core/communities.js` has
  `markDone`, but the dashboard has no writer yet because live posting never
  runs here. Nothing populates it in real use yet; the unit tests cover the
  pure rules.
