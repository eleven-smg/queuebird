# Queuebird roadmap

## Product thesis

A **control room for posting on X**: collect source material, keep a trustworthy
library, plan a rhythm that respects account limits, publish with human
confirmation, and clean up safely.

It is not a bulk blaster. Volume without account safety is how accounts die.

---

## Architecture: one core, thin adapters

```
core/                     pure JavaScript, no DOM, no GM_*, no chrome.*
  storage/                key scoping, migrations, revision-safe writes
  queue/                  pool model, dedupe, ordering
  plan/                   timing, caps, spacing, timezone, preview ledger
  resolve/                wrapper -> original status
  availability/           available | unavailable | unknown
  ratelimit/              caps, cooldowns, circuit breaker
  selectors/              every X DOM selector, versioned
  log/                    structured, bounded audit log

adapters/
  userscript/             Tampermonkey shell (mobile / zero-install)
  extension/              MV3 shell + dashboard (primary desktop product)
  runner/                 optional, later: unattended Node + Playwright
```

The core is the product. Adapters are replaceable.

## Why not split into separate tools

Every workspace shares account identity, the library, availability state, rate
limits and the audit log. Separate tools would duplicate all of it and drift.
We split the **code** into modules and the **UI** into workspaces, not the
**product** into apps.

## Dashboard: ten workspaces

| Workspace | Primary action | Advanced (collapsed) |
|---|---|---|
| Accounts | Switch / inspect profile | Warm-up plan, limits, export |
| Sources | Run a harvest | Source filters, photo mode, depth |
| Library | Review, add to the shared General Queue, pull for this profile | Availability, captions, parked photos, queue transfer |
| Plan | Build a preview | Presets, caps, spacing, shuffle, calendar |
| Publish | Start a dry run | Live mode, community posting, stop conditions |
| Communities | Build community plan | Collections, session map, live posting (blocked) |
| DM Bot | Save a reply rule | Limits, dry run, replied log, live inbox (disabled until verified) |
| Analytics | Build report | Profile fetch (disabled until verified), best posts, heatmap, CSV |
| Cleanup | Scan tab | Rules, live confirmation, saved run, paste preview |
| Settings | Toggle dry-run | Timezone, import/export, diagnostics, logs |

One primary action per screen. Destructive actions always behind a confirmation
panel, never a native `prompt()`.

---

## Phases

Each phase ends with a tagged release candidate and a green CI run.

### Status board (audited 2026-12-25)

Evidence is the only mark. `npm run verify` (check + 1036 tests + build:check)
is green on `main` with Cleanup workspace execution (2026-12-24) and the shared
General Queue (2026-12-25) built locally.
The detailed remaining list is in [`REMAINING-WORK.md`](REMAINING-WORK.md);
progress notes are in [`PROGRESS-2026-12-20.md`](PROGRESS-2026-12-20.md).

| # | Phase | Status | Evidence / gap |
|---|---|---|---|
| M0 | Foundation | **DONE** | CI required on `main`; `npm test` green; backlog mapped |
| M1 | Core engine | **DONE** | 37 pure `core/` modules, unit-tested, zero DOM globals |
| M2 | Accounts & warm-up | **DONE** | identity guard + `core/ratelimit` caps tested |
| M3 | Dashboard | **DONE** | ten workspaces, no `prompt()` |
| M4 | Sources & Library | **PARTIAL** | harvest + resume + saved-account walk + harvest cleanup boxes verified live (`LIVE-CHECK-HARVEST-RESULT.md`, `LIVE-CHECK-WALK.md`, `LIVE-CHECK-HARVEST-CLEANUP.md`); **parked photo pool + Mix Pics built locally and smoke-verified 2026-12-21** (`LIVE-CHECK-PHOTO-POOL.md`, live pending); **wrapper→original resolution built locally 2026-12-22** (`LIVE-CHECK-WRAPPER.md`, live pending); **shared General Queue built locally and smoke-verified 2026-12-25** (`LIVE-CHECK-GENERAL-QUEUE.md`, live pending) |
| M5 | Plan & Publish | **MOSTLY DONE** | Schedule live proven on X 2026-12-04; **Post Now verified live 2026-12-18** (`LIVE-CHECK-POSTNOW-RESULT.md`); **Schedule all batch handoff built + verified live 2026-12-18** (`LIVE-CHECK-SCHEDULE-ALL.md`) |
| M6 | Cleanup & Insights | **PARTIAL** | unlike/unbookmark **during harvest** built + verified live 2026-12-18; like/save from the open page verified live 2026-12-07; **Cleanup workspace execution built + verified locally 2026-12-24** (`LIVE-CHECK-CLEANUP.md`: read-only open Likes/Bookmarks scan, 5 retention rules, save-proof, paced ≤25 unlike/unbookmark batches via the harvest rail, Stop, saved run + resume/clear; delete not built — `delete-not-verified`; real-X scan/execution live pending); Analytics local workspace built + verified 2026-12-20 (pasted scan, best posts, heatmap, CSV), profile fetch live pending |
| M7 | Release hardening | **DONE (local)** | version readout + manifest fallback, read-time storage migration for six profile-key families, a11y 5/5 across all workspaces at 360/1440, legacy build notice, stable/preview docs + checks, clean-clone verify recorded (`LIVE-CHECK-RELEASE-HARDENING.md`); actual Tampermonkey update prompt live pending |

Remaining staged features (from `REMAINING-WORK.md`):

| Stage | Feature | Status | Evidence / gap |
| --- | --- | --- | --- |
| 5 | General Queue + multi-account (cross-account reuse) | **PARTIAL — local done, live pending** | `core/general-queue.js` (37th core module): one shared browser-wide record `general::shared` (`{version:1, items:[{statusId, tag, addedAt, source}], savedAt}`), tags `all`/`niche`/`longform`, hard cap 2000, strict parse (corrupt refused whole, duplicate ids corrupt), `addItems` dedupe + overflow counts, `pullItems` with `any` filter and `excludeIds`, `exportQueue` deep copy, `importMerge` (local wins), `staggerOffsets` (7-day steps, guidance only); `extension/dashboard/general-queue-model.js` (1 MB import guard, JSON refusal); Library **General queue** panel: Add available to General Queue, Pull from General Queue into Plan (skips ids the active profile's Library holds; copies only; copies excluded/filtered counts into the note), Export `queuebird-general-queue.json`, two-step Clear, collapsed Import and merge, read-only stagger line; every write `expectedRevision` compare-and-swap; status strip **Queued** reads `general::shared` (Next slot stays `not planned`); Cleanup save-proof pool now reads `general::shared`; 1036 unit tests green, browser smoke 17/17; real-X cross-account scheduling live pending (test account suspended) — `docs/LIVE-CHECK-GENERAL-QUEUE.md` |
| 6 | Caption extras (per-media captions, caption-only, own-media rotation) | **PARTIAL — local done, live pending** | `core/caption-pool.js`: `media` groups + `mediaKey` pins + `items`-aware `buildPlan` (non-repeating draws, reshuffle, `captionOnly` → `link: false`) + `rotateOwnMedia`; new `extension/dashboard/caption-model.js` (text parsing, storage record, slot builders); Plan workspace: **Caption-only posts**, **Take links from own media rotation**, **Own media rotation** panel (save/reset/`N of M used`); Post Now + Schedule all draw media-aware captions; 961 unit tests green, browser smoke 15/15; live check pending (test account suspended) — `docs/LIVE-CHECK-CAPTION-EXTRAS.md`; **no upload** (own media schedules the saved link) |
| 7 | Photo pool + Mix Pics | **PARTIAL — local done, live pending** | `core/photo-pool.js` (pure) + `extension/dashboard/photo-pool-model.js` + Library **Parked photos** panel (Mix Pics toggle, ratio 1–10, Clear, Mark used/unused, Remove) + Send to Plan / Post Now / Schedule all integration; 918 unit tests green + parked-photo browser smoke test passes (2026-12-21, `docs/LIVE-CHECK-PHOTO-POOL.md`); live checklist in that file: real harvest with Collect photos ON, real scheduled photo post, real Post Now photo post; native photo-file attachment not built (posts the status link with `/photo/1`) |
| 8 | Cleanup workspace execution | **PARTIAL — local done, live pending; delete not built** | `core/cleanup-rules.js` (5 rules: `all`, `firstN`, `pastWeek`, `linkDeadEmbed`, `liveMedia`) + `core/save-proof.js` (Library → General Queue → parked photo pool; the General Queue pool is fed from `general::shared` since Stage 5) + `core/harvest.js` opt-in `timestamps: true`; extension `CLEANUP_SCAN` read-only open-tab scan (Likes `/i/history/likes` or Bookmarks `/i/history` only; profile scan not built) + `HARVEST_CLEANUP` optional `paceMs` (workspace 1800) and per-id `results`; Cleanup workspace **Scan tab**, rules panel, candidate table, live box + typed `cleanup @handle`, **Execute next batch** (≤25, 3-strike rail stop, Stop), saved run at `cleanup:<handle>` with **Resume next batch** / **Clear saved run**; paste preview path unchanged; delete stays closed (`delete-not-verified`); 1011 unit tests green at Stage 8 (1036 now), browser smoke 16/16 at Stage 8 (17/17 now, incl. the General Queue save-proof pool); real-X scan/execution live pending (test account suspended) — `docs/LIVE-CHECK-CLEANUP.md` |
| 9 | Wrapper → original resolution | **PARTIAL — local done, live pending** | `core/wrapper.js` `resolveWrapper()` (pure, exactly one distinct non-own embedded status id wins; zero/several keep the wrapper) + `core/harvest.js` `wrappers: true` (`embedHrefs`, `socialContext`) + `extension/src/content.js` forwards them + `extension/dashboard/library-model.js` stores the original post (`statusId`, `author`, `url`) with `wrapperOf: { id, author }` provenance and dedupes by the resolved original + Library row shows `via wrapper @handle` and searches by wrapper; 945 unit tests green, browser smoke 14/14 including a new wrapper test; live check on a real quote/repost post pending (test account suspended) — `docs/LIVE-CHECK-WRAPPER.md` |
| 10 | Communities scheduling | **PARTIAL — live blocked** | collections, session map, spread planner built and verified in the built dashboard 2026-12-19 (`LIVE-CHECK-COMMUNITIES.md`); live probe 2026-12-19: X refuses Join for the test account ("account state is not valid"), composer refused to non-members, `/compose/post` has no community selector (`LIVE-CHECK-COMMUNITIES-PROBE.md`); live posting buttons disabled until a member account is available |
| 11 | Analytics | **PARTIAL — local done, live fetch pending** | `core/analytics.js` + `extension/dashboard/analytics-model.js` + **Analytics** workspace (pasted scan, best posts with threshold, day×hour heatmap in the profile timezone, CSV export) built and verified in the built dashboard 2026-12-20 (`docs/LIVE-CHECK-ANALYTICS.md`); fetching from the profile is disabled until verified live |
| 12 | Per-brand proxy | **DONE (guard verified live 2026-12-20)** | optional `{type,host,port}` on each profile; `core/proxy.js` decision table; live guard reads `chrome.proxy.settings` and refuses `proxy-mismatch` / `proxy-unverified` / `proxy-unknown` / `proxy-unsupported` before every live action; Post Now + harvest refused live with a proxy configured, then one real post went through on `direct`; `scripts/brand-launcher.js` prints the per-brand `--user-data-dir` + `--proxy-server` command (`docs/LIVE-CHECK-PROXY.md`). Not verified live: a provably matching fixed rule (needs a real proxy instance); credentials deliberately unsupported |
| 13 | DM reply bot | **PARTIAL — local done, live pending** | `core/dm-rules.js` + `core/dm-reply.js` + dashboard **DM Bot** workspace (rules, limits, dry run, replied log) built and verified in the built dashboard 2026-12-20 (`docs/LIVE-CHECK-DM-BOT.md`); live scan/reply buttons disabled until a second account can DM in |
| 14 | Mobile userscript parity | **NOT STARTED** | legacy userscript only |

Open defects are tracked in `PROGRESS-2026-12-19.md`. Nothing above is marked
DONE without a real command output or a recorded live check.

### M0 — Foundation
Triage, decisions, CI, real test harness, repo hygiene, naming.
**Exit:** CI required on `main`; `npm test` works; backlog mapped; name and
runtime decided.

### M1 — Core engine
Extract `core/` behind tests. Behaviour-preserving.
**Exit:** `core/` has zero DOM globals; queue, plan, resolve and availability are
unit-tested; the userscript adapter consumes `core/`.

### M2 — Accounts & warm-up
Profiles, identity guard, isolation, warm-up planner, health guardrails.
**Exit:** unknown identity blocks publishing; accounts cannot leak into each
other; caps enforced in `core/ratelimit`.

### M3 — Dashboard
Workspace shell, navigation, in-page forms, accessibility.
**Exit:** no `prompt()` remains; keyboard-only preview run works; axe critical
violations = 0.

### M4 — Sources & Library
Harvest reliability, original resolution, availability states, tags, captions.
**Exit:** every library item has a provenance and an availability state; dead
items are only excluded when confirmed.

### M5 — Plan & Publish
Preview calendar, composer and picker reliability, live observability.
**Exit:** dry-run output matches a live submission; a failed run cannot double-post.

### M6 — Cleanup & Insights
Safe unlike/unbookmark/delete, retention, post history, account analytics.
**Exit:** cleanup refuses unsaved items; interrupted cleanup resumes; every
destructive action is audited. *(Local: refuses unproven saves, resume works
from the saved run ledger, per-post audit in `cleanup:<handle>`; delete not
built; real-X cleanup live pending.)*

### M7 — Release hardening
Accessibility, packaging, versioned releases, auto-update, migration.
**Exit:** stable and preview channels; installed version visible; legacy build
deprecation notice published.

---

## What we will not build

- Automated account creation.
- Automated mass following, liking or replying.
- Stealth or fingerprint evasion.
- Credential storage.
- Anything that posts without an explicit human decision in the loop.

These are product boundaries, not implementation details. See `#98`.
