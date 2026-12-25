# Project status

**Snapshot:** 2026-12-25 · `main` after the shared General Queue local (Stage 5) · repository `eleven-smg/queuebird` (renamed from `x-bulk-scheduler`)

This document is the maintainer view. It is deliberately short. The test matrix
and the legacy issue queue remain as history, not as the current plan.

---

## 1. Health at a glance

| Area | State | Evidence |
|---|---|---|
| Product shape | Pure `core/` (37 modules) + userscript adapter + MV3 extension; the extension is the primary target, the shipped userscript still runs the legacy panel | `core/`, `adapters/`, `extension/`, `src/x-bulk-scheduler.user.js` |
| Build | Deterministic `dist/queuebird-core.js` and extension bundle; CI fails on drift | `npm run build`, `npm run build:check` |
| Unit tests | 1036 Node tests passing + 51 in-panel self-tests | `npm test` |
| Test command | Works on Node 20+; `node --test tests/` is broken on Node 24, use bare `node --test` | `npm run verify` |
| CI | `verify` required on `main`, about 10 s | `.github/workflows/ci.yml` |
| Release | Tag-triggered release workflow, changelog and a panel version readout; `v0.14.0` through `v0.18.2` published | #89 |
| Live publish | One live scheduled post created and deleted on `@winniegoonx`; the submit re-render race found there is fixed in 0.18.2. The packaged extension also completed dashboard → worker → content script on the X fixture | #191, `docs/LIVE-PUBLISH-CHECK-2026-12-02.md`, `docs/PACKAGED-E2E-2026-12-02.md` |
| License | MIT | `LICENSE` (#113) |
| Backlog | 13 trackers + #30; 59 legacy issues closed as superseded (#99) | `docs/LEGACY-MAP.md` |
| Board | *Queuebird* (project #1) with milestones M0–M7 | GitHub Projects |
| Labels | type / area / priority / status / size / platform | GitHub |

## 2. What the legacy userscript actually does today

Grouped by capability, not by button:

- **Harvest** — bookmarks, likes, search pages; dedupe; photo suffix option.
- **Resolve** — wrapper/quoted post → original status via syndication and oEmbed.
- **Availability** — unknown unless media proves otherwise; article text is not evidence and oEmbed is disabled (402 paywall).
- **Library** — per-account pool, parked photo pool, captions, general cross-account queue.
- **Plan** — presets, WAT start time, daily cap, free shuffle, spread shuffle.
- **Publish** — native composer insertion and native schedule picker automation, dry-run default.
- **Community** — collections and a per-session community posting plan.
- **Cleanup** — dry-run delete scan; like-bot (gated); unbookmark-after-post (flag off).
- **Ops** — export/import, self-test, probe, bounded log.

That is a real product. It is not a "bulk scheduler" any more.

The rewrite keeps that behaviour but moves it out of the one file. `core/` now
holds 37 tested modules; the userscript
and MV3 extension are adapters over it. The shipped
`src/x-bulk-scheduler.user.js` is now generated with the core bundle and the
userscript adapter modules at the same path, and its composer insert uses
`core/composer.js`; queue and posted ids read and write through
`core/storage.js` with a one-time legacy import (#190), and dedupe/spread use
`core/queue.js` and `core/spread.js` (#193). It still runs the legacy panel and
DOM/network code (#192), so the list above is what users see, not what `core/`
already replaces.

## 3. What is verified vs. claimed

This distinction caused most of the existing backlog.

| Claim | Reality |
|---|---|
| "Live posting works" | One scheduled post was inserted, scheduled, verified once in Unsent Posts and deleted on 2026-12-01. Nothing was published. The extension now has a guarded live path behind an explicit per-run opt-in; it is fixture-tested and the packaged extension completed the dashboard → worker → content script path on the X fixture (`docs/PACKAGED-E2E-2026-12-02.md`), but it is not yet accepted on live X (#191). The userscript blocks live scheduling (#96). |
| "Dead links are pruned" | No confirmed-dead classifier. Article text is no longer treated as evidence, and a failed lookup does not establish deletion. |
| "Timezone is WAT" | Planning converts in the profile IANA zone. The live picker showed `GMT+1` and the selected instant read back correctly once (2026-12-01). |
| "Multi-account safe" | Key scoping exists in source; the dashboard adds and switches stored profiles, and publish and cleanup previews are blocked until the detected handle matches the active profile. The shared General Queue (Stage 5 local, 2026-12-25) adds/pulls across stored profiles with compare-and-swap writes and skips ids the pulling account's Library already holds. Real X account switching is untested. |
| "Accessible" | No manual audit. The generated shell passes automated axe (no critical/serious WCAG A/AA), keyboard-only and 360/1440 px checks; the shipped panel is still not keyboard-complete. |
| "Tested" | The legacy panel has two unit tests against an unintegrated model. The extracted `core/` has 1036 Node tests; only `core/selectors.js` and the composer/picker contract have been checked against live X (read-only probes and one deleted scheduled post on 2026-12-01). The unpacked extension shell has been loaded in headless Chromium (optional Playwright suites), which prove it mounts, reaches its worker, renders a seeded profile book, saves/exports a warm-up plan, builds a publish preview, previews a pasted cleanup scan, scans a local fixture Likes tab and gates Execute, builds a plan preview, previews rate-limit decisions, blocks publish and cleanup on unconfirmed identity, shows and clears a local activity log, downloads value-free diagnostics, exports and restores a private backup, renders a seeded library and sends its ids to Plan, adds to the shared General Queue and pulls across two seeded profiles (skipping ids the account holds), exports/clears/imports the queue, and proves a Cleanup save from the General Queue alone on a local fixture. `browser-smoke/publish-fixture.cjs` drives the guarded live path dashboard -> worker -> content script on a DOM fixture: one insertion, picker day/time/chip verification, one submit, a second-attempt lock, draft preservation, identity refusal and a dry run that leaves the composer alone. The Firefox variant is loaded as a temporary add-on in Firefox 161 by `browser-smoke/firefox-runtime.cjs`, which proves the launcher, worker, storage round-trips and a harvest on a DOM fixture. Neither proves a harvest or publish against live X. The extension harvest now scrolls and resumes from the Library, but that path is unit-tested only; its live check is still pending. |
| "Parked photos / Mix Pics work" | Built and verified locally 2026-12-21 (`docs/LIVE-CHECK-PHOTO-POOL.md`): `core/photo-pool.js` (32nd core module, 17 tests) + `extension/dashboard/photo-pool-model.js` (10 tests) + the Sources **Collect photos (parked pool)** opt-in + the Library **Parked photos** panel, with Mix Pics folding photos into Send to Plan / Post Now / Schedule all; 918 unit tests, 0 failures (`npm run verify` green) and the new parked-pool smoke test passing in the built dashboard. Not verified on live X — live checks wait for a replacement account — and native image-file attachment is not built (photos post as `/photo/1` text links). |
| "Wrapper → original resolution works" | Built and verified locally 2026-12-22 (`docs/LIVE-CHECK-WRAPPER.md`): `core/wrapper.js` `resolveWrapper()` + `core/harvest.js` `wrappers: true` (`embedHrefs`, `socialContext`) + `extension/src/content.js` forwarding + `extension/dashboard/library-model.js` storing the original post with `wrapperOf` provenance and deduping by the original; the Library row shows `via wrapper @handle` and search finds the wrapper. 945 unit tests, 0 failures; browser smoke 14/14 including the new wrapper test. Not verified on live X (DOM-only rule — no syndication fetch wired) — live checks wait for a replacement account. |
| "Caption extras work" | Built and verified locally 2026-12-23 (`docs/LIVE-CHECK-CAPTION-EXTRAS.md`): `core/caption-pool.js` media groups + clip pins + `items`-aware plan (non-repeating draws, reshuffle, caption-only → `link: false`) + `rotateOwnMedia`; new `extension/dashboard/caption-model.js`; Plan workspace caption-only input, own-media checkbox and Own media rotation panel; Post Now and Schedule all draw media-aware captions. 961 unit tests at that stage, 0 failures; browser smoke 15/15. Not verified on live X — and **no upload**: own media schedules the saved link, and Schedule all has no caption-only slots. |
| "Release hardening works (M7 local)" | Built and verified locally 2026-12-24 (`docs/LIVE-CHECK-RELEASE-HARDENING.md`): `core/migrations.js` read-time upgrade for six profile-key families wired into router READ (with compare-and-swap write-back); Settings version readout reads the manifest (`0.18.2`) and falls back to `chrome.runtime.getManifest().version`; legacy build notice in Settings About; userscript `@updateURL`/`@downloadURL` stable raw main URL and Preview workflow mirror documented in `RELEASING.md`; accessibility smoke 5/5 across all ten workspaces at 360/1440 (axe critical/serious 0, `.table-wrap` focusable). 978 unit tests, 0 failures; built-extension smoke 15/15; clean-clone verify recorded in the live-check doc. Actual Tampermonkey update prompt is **live pending**. |
| "Cleanup workspace execution works (Stage 8 local)" | Built and verified locally 2026-12-24 (`docs/LIVE-CHECK-CLEANUP.md`): `core/cleanup-rules.js` (5 rules: `all`, `firstN`, `pastWeek`, `linkDeadEmbed`, `liveMedia`) + `core/save-proof.js` (Library → General Queue → parked photo pool) + `core/harvest.js` opt-in `timestamps: true`; extension `CLEANUP_SCAN` read-only open-tab scan (Likes or Bookmarks only) + `HARVEST_CLEANUP` optional `paceMs` and per-id `results`; Cleanup workspace **Scan tab**, rules panel, candidate table, live tick + typed `cleanup @handle` gate, **Execute next batch** (≤25, 1800 ms pace, rail 3-strike stop, **Stop**), saved run at `cleanup:<handle>` with **Resume next batch** / **Clear saved run**; unchanged paste preview path. 1011 unit tests at that stage (1036 now), 0 failures; browser smoke 16/16 at that stage (17/17 now, the new smoke never clicks Execute). The General Queue save-proof pool was an empty array at Stage 8 and is now fed from `general::shared` (Stage 5). **Real-X scan, unlike/unbookmark execution, Stop and resume are live pending** (test account suspended); **delete is not built** (`prepareDeleteRun` gate only, returns `delete-not-verified`); profile-page scan is not built. |
| "Shared General Queue works (Stage 5 local)" | Built and verified locally 2026-12-25 (`docs/LIVE-CHECK-GENERAL-QUEUE.md`): `core/general-queue.js` (37th core module: browser-wide `general::shared` record `{version:1, items:[{statusId, tag, addedAt, source}], savedAt}`, tags `all`/`niche`/`longform`, cap 2000, strict parse, add dedupe/overflow, pull with `any` filter + exclusions, export deep copy, import merge with local wins, stagger offsets) + `extension/dashboard/general-queue-model.js` (1 MB import cap, JSON refusal) + Library **General queue** panel (**Add available to General Queue**, **Pull from General Queue** into Plan skipping ids the account's Library already holds, **Export queue** JSON, two-step **Clear queue**, collapsed **Import and merge**, read-only stagger line) + status strip **Queued** reads the shared record (**Next slot** stays `not planned`) + Cleanup save-proof pool now fed from it. 1036 unit tests, 0 failures; browser smoke 17/17, a11y 5/5. **Real-X cross-account scheduling is live pending** (test account suspended); reuse is tracked per profile's Library only (no separate posted ledger); stagger is guidance only. |

**Rule going forward:** an item is only "done" with a reproducible command or a
recorded manual check, linked from the issue. Documentation alone never closes
a behaviour issue.

## 4. Backlog audit

The legacy backlog was not wrong, it was **mis-shaped**: 60 issues, most of them
"verify X manually" against a build that was about to be restructured, plus 16
open draft PRs that each patched the same 2,000-line file.

**Done (#99):** the legacy queue is frozen. 59 issues were closed as
`status: superseded` with a link to their new home; #30's engine work is covered
by `core/spread.js` and its tests, and its userscript queue wiring is rolled into
the adapter migration (#90). The 16 draft PRs
were already closed before triage. Every row is recorded in `docs/LEGACY-MAP.md`,
and `docs/ISSUE-QUEUE.md` is kept as history only.

The live backlog is #90 (userscript migration umbrella) and #191 (extension
live-publish acceptance on X). #190, #192 and #193 are closed with fixture and
unit tests. Everything else in the M0-M7 tracker is closed with evidence on the
issue.

## 5. Top risks

1. **Account risk.** Automating likes, follows or posting on X can get accounts
   limited or banned. Mitigation: assistive design, dry-run default, hard caps,
   no account creation, no mass follow. See `#98`.
2. **Brittle DOM automation.** X changes selectors without notice. Mitigation:
   one selector module, versioned, with a probe that reports breakage.
3. **Unattended execution is not solved by any current option.** A userscript and
   an extension both need a browser tab. Only a headless runner posts with the
   browser closed — and that raises account risk. Must be an explicit decision.
4. **Double-posting.** Retries around an unverified composer are dangerous.
   Mitigation: verify editor content, one attempt per post, idempotency key.
5. **Process debt.** A backlog with no CI and no release discipline becomes
   noise. Mitigation: milestones, a board, a definition of done, and closing
   superseded work aggressively. The legacy triage (#99) and the required
   `verify` check are the first cuts at this.

## 6. Decisions

Decided on 2026-11-25:

| Decision | Outcome | Record |
|---|---|---|
| Runtime target | Hybrid: pure `core/` + userscript adapter + extension adapter | #84 |
| Product name | **Queuebird**; repository renamed, old URLs redirect | #85 |
| Dashboard IA | Seven workspaces, one product, one shared state | #86, `docs/DASHBOARD-IA.md` |
| Automation boundaries | Assistive only; browser tab must be open; no account creation | #98, `docs/SAFETY-POLICY.md` |

Consequences:

- No headless runner is planned. Unattended posting is out of scope.
- The userscript stays as the mobile adapter; the extension becomes the primary
  desktop shell.
- The source filename stays `src/x-bulk-scheduler.user.js` until a release can
  migrate the update URL without breaking installed copies.

## 7. Where we are (M0 → M1)

1. ~~Answer the four decisions~~ Done (#84, #85, #86, #98).
2. ~~Land CI and a working `npm test`~~ Done (#87); the Node harness runs the
   userscript under stubbed globals (#88, #140).
3. ~~Triage the legacy backlog and close the draft PRs~~ Done (#99,
   `docs/LEGACY-MAP.md`).
4. Extract `core/` behind tests - done (#90, #91): 19 modules and 722 tests.
   The userscript build (#103), storage (#190), dedupe/spread (#193) and the
   panel/DOM/slot split (#192) are wired; the userscript source is now adapter
   code plus the generated core bundle.
5. Done: the dashboard shell and Accounts workspace (#93, #94), the warm-up
   plan editor (#95), the publish preview (#96) and the guarded live path
   (#191, fixture and packaged E2E), the cleanup preview (#97) — now extended
   with the Stage 8 open-tab scan, rules, save-proof, paced batches and saved
   run (local, 2026-12-24) — the Plan
   workspace preview with optional spread, Settings diagnostics,
   backup/restore and the local activity log (#93), the read-only Sources
   harvest and Library table in the extension (#93) and the release workflow
   with tags through `v0.18.2` (#89). The guided tour
   (`docs/tour/onboarding.html`) and the feature guide (`docs/FEATURE-GUIDE.md`)
   document every wired control. Live X acceptance through the packaged
   extension ran on 2026-12-04 (`docs/LIVE-PUBLISH-CHECK-2026-12-04.md`). Next:
   the false live-success report that run found, rate-limit wiring (#95) and scan
   persistence and execution (#97).

`core/selectors.js` and the live composer/picker were checked against a
signed-in X session on 2026-12-01 (`docs/LIVE-X-PROBE-2026-12-01.md`,
`docs/LIVE-PUBLISH-CHECK-2026-12-02.md`). Composer insertion and submit
detection worked once. The packaged extension then completed the same
dashboard → worker → content script path on the X fixture
(`docs/PACKAGED-E2E-2026-12-02.md`), including the 0.18.2 late-submit race and
the identity refusal. On 2026-12-04 the packaged extension ran that same path on
live X and scheduled a real post that X's own scheduled list confirmed
(`docs/LIVE-PUBLISH-CHECK-2026-12-04.md`). That run also caught a false success:
a short-lead attempt reported "submitted once" while X held nothing. Multi-account
switching stays unverified.

## 8. How we work

- **Branches:** `feat/…`, `fix/…`, `docs/…`, `chore/…`.
- **PRs:** one concern per PR, linked issue, acceptance criteria copied into the
  description, CI green, one review.
- **Roles:** maintainer actions (triage, review, merge, release) as `eleven-smg`;
  implementation branches and PRs as `dhillic`.
- **Definition of done:** acceptance criteria met + test or recorded manual check
  + docs updated + issue closed by the PR.
- **No silent scope:** a new idea becomes an issue with a label and a milestone
  before it becomes code.
