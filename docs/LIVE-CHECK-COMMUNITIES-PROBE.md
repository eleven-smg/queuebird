# Communities live probe — 2026-12-19

Feature: **Community posting and scheduling** (Stage 10). Probed live on X as
`@winniegoonx` in the harness Chrome (throwaway profile), before writing any
community click automation.

## What was observed (all read-only except the two Join clicks)

| Step | Observation |
| --- | --- |
| Open `https://x.com/winniegoonx/communities` | Redirects to `/winniegoonx/communities/explore` — the Communities discovery page. **The account is a member of no community.** |
| Community list | Discover page lists communities (e.g. *Saplings* `1840500894334603337`, *moodboards ✶* `1888700081676931372`) with a **Join** button. Links use `/i/communities/<id>`. |
| Open a community page | `https://x.com/i/communities/1840500894334603337` → title "Saplings Community / X", a **Join** button, and a normal **Post** link (`href="/compose/post"`). |
| Click **Post** inside a community | Dialog: **"Posting in a Community — To post, you must first become a member. Join this community to participate!"** No composer opens. |
| Open `https://x.com/compose/post` directly | The composer has **no audience / community selector** (no "Everyone / Community" control) — it only offers "Who can reply: Everyone", Add media, Schedule post, etc. |
| Click **Join** on *Saplings* | Dialog: **"Sorry, you can't join right now — Your account state is not valid."** Not joined. |
| Click **Join** on *moodboards ✶* (second community) | Same refusal. Account-wide, not community-specific. |

## What this means

1. **X requires community membership to post in a community.** There is no
   post-without-joining path, and the ordinary composer has no community
   target.
2. **`@winniegoonx` cannot join communities right now** — X answers "Your
   account state is not valid." This is an account-level state (the same
   refusal on two unrelated public communities), not a Queuebird bug.
   Likely causes are account age / trust / verification state on X's side;
   Queuebird must not try to work around it.
3. **Whether X's native scheduler accepts community posts is still
   UNPROVEN.** It can only be probed from an account that is a member of a
   community. The legacy userscript recorded (2026) that the scheduler only
   handled personal posts; that note stands as unverified until a member
   account can test it.

## What was built anyway (pure, testable, no live claim)

- `core/communities.js` — collections (max 5, 50 communities each), id/URL
  normalization for `/i/communities/<id>`, session→collection mapping
  (sessions 1–12), and a deterministic plan that spreads the queue across the
  collection's communities, capped per community, skipping links already
  posted to that community.
- `extension/dashboard/communities-model.js` — view model over stored
  records and the Library queue (live + unused posts with links).
- Unit tests: `tests/communities.test.js`, `tests/communities-model.test.js`.

## What stays blocked (and why)

- **Live community post / schedule automation** — blocked until an account
  that X allows to join a community can be used for the acceptance run.
  Community posting buttons stay disabled in the workspace with this reason
  shown; nothing here claims a live community post works.
- **Scheduler capability for community posts** — same blocker.

## To unblock

Use an X account that can join a public community (Join succeeds), then run
the acceptance steps in `docs/REMAINING-WORK.md` §1 (open community composer,
look for Schedule post, try it, record the chip or refusal).
