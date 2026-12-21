# Queuebird feature inventory

**Snapshot:** 2026-11-29 · `main` @ `a66a683` · userscript `0.13.1`
**Scope:** every capability that exists in code, every capability that exists only
in the experimental `0.13.1-test.*` packages, and every capability that is planned.
This is the baseline for the next feature list. It is a map, not a promise.

> For the shipped extension's controls and how to use them, see
> [`FEATURE-GUIDE.md`](FEATURE-GUIDE.md). This file is the wider, historical
> capability map across the userscript, the extension and planned work.
>
> **Update 2026-12-21:** the extension now ships a parked photo pool + Mix Pics
> (Stage 7), built and verified locally (unit tests + browser smoke, live X
> pending) — see `FEATURE-GUIDE.md` §5.7–§5.11 and
> `LIVE-CHECK-PHOTO-POOL.md`. The capability rows below describe the earlier
> userscript baseline as of 2026-11-29 and are kept as history.

## How to read this

| Status | Meaning |
|---|---|
| **Shipped** | Code is in `main` and reachable from the panel. The pure parts have automated tests. Live X behaviour may still be unverified. |
| **Shipped, unverified** | Code is in `main`, but the only evidence is source, mock or synthetic data. A live check is an open issue. |
| **Experimental** | Code exists in the `0.13.1-test.4`–`.10` packages, **not in `main`**. Design input, not shipped. |
| **Planned** | An issue or milestone exists; no product code. |
| **Module ready** | A pure `core/` module is merged with tests, but it is not yet wired into the userscript. |
| **Partial** | Some of the capability is merged; the remainder is tracked in the linked issue. |
| **Blocked** | Cannot be completed without the owner's X account, device, or a decision. |
| **Out of scope** | Explicitly excluded by `docs/SAFETY-POLICY.md`. |

The rule from `docs/PROJECT-STATUS.md` still applies: a feature is done only with a
reproducible command or a recorded manual check linked from its issue.
Documentation alone never closes a behaviour issue.

---

## 1. Product shape

| Layer | What exists | Status |
|---|---|---|
| Runtime | Tampermonkey userscript on `x.com` / `twitter.com`; desktop and Firefox Android | Shipped |
| Extension adapter | MV3 manifest, storage adapter, worker, message bus, generated dashboard and content-script launcher; unpacked load verified in headless Chromium; Firefox 161 temporary add-on, worker, storage and harvest verified; zips packaged | Shipped (#104) |
| Headless runner | None; unattended posting is out of scope | Out of scope |
| Build | Deterministic core bundle in `dist/`; the userscript artifact is generated from `adapters/userscript/main.js` + core + adapters, with a drift check | Shipped | `scripts/build-userscript.js` + `npm run build:check` (#103); panel markup, harvest/scan DOM helpers and slot math are adapter modules (#192) |
| Storage | Tampermonkey `GM_setValue` / `GM_getValue`, per browser profile | Shipped |
| Test suite | 673 Node tests (`npm test`) + 51 in-panel self-tests | Shipped |
| CI | GitHub Actions `verify` on every PR; branch protection on `main` | Shipped |
| Release | Changelog, MIT license, release procedure, tag-triggered release workflow and a version readout in the panel | Partial (#89) | #113, #119; tags `v0.14.0` through `v0.18.1` |

The userscript filename and `@namespace` are intentionally unchanged so installed
copies keep auto-updating.

---

## 2. Accounts

| Capability | What it does | Status | Evidence / issue |
|---|---|---|---|
| Handle detection | Reads the profile link or account-switcher link and lowercases the handle | Shipped | `detectAccount()` |
| Per-account pool | Namespaces queue, posted IDs and last-harvest by `::handle` | Shipped, unverified | Real switching untested (#5, #94) |
| Legacy pool migration | One-time move of the old shared pool into the first detected account | Shipped | `migrateLegacyPool()` |
| Unknown identity fallback | The extension blocks publish and cleanup until the detected handle matches the active profile; the userscript pool scopes an undetected account to `queue::default` instead of a shared key | Shipped | `identityGate` + `browser-smoke/extension.cjs` (#94); `adapters/userscript/pool.js` (#190); the userscript is dry-run only and live scheduling is blocked |
| Profile model and identity guard | Validated profiles; blocks unknown or mismatched identity; scoped keys with no shared fallback; ordered profile book with selection and export/import | Shipped | `core/profiles.js`, 51 tests (#94); book persists through `adapters/userscript/profiles.js` (26 tests); the dashboard switcher, profile editor, profile import and the publish/cleanup identity gate are wired |
| Visible-account guard | Stops actions when the visible account cannot be confirmed; detects A→B→A | Experimental | `0.13.1-test.4+` |
| Profile list / switch UI | Dashboard Accounts workspace lists stored profiles, shows the active one in the status strip, and adds/switches through the worker with an expected revision | Partial | `extension/dashboard/accounts-model.js` (22 tests) + `browser-smoke/extension.cjs`; creation, switching, editing the zone/limits, importing a pasted export and the identity check verified in headless Chromium (#94) |
| Warm-up plan and guardrails | Per-day targets, allowance capped by profile limits, risk level, CSV report | Partial | `core/warmup.js`, 26 tests; `extension/dashboard/warmup-model.js` (17 tests); the Accounts plan editor saves/exports and the manual Record post/reply/follow check-off writes locally in `browser-smoke/extension.cjs` (#95); the Guardrails panel previews `core/ratelimit.js` decisions, but automated enforcement of caps is not wired |
| Account health | Risk level, remaining allowance, rate-limit policy, circuit breaker | Partial | `core/warmup.js`; `extension/dashboard/guardrails-model.js` (8 tests); the dashboard shows risk level, remaining allowance, the effective per-action policy, breaker state and a deny/allow preview (#95); recent failures are not stored |

**Gap:** settings, captions, the log and community collections are shared across
accounts. That is intentional for settings and captions, but community done-state
is currently shared too, which can suppress a legitimate post on a second account.

---

## 3. Sources

| Capability | What it does | Status | Evidence / issue |
|---|---|---|---|
| Bookmark harvest | Scrolls `x.com/i/history` (legacy `/i/bookmarks`), collects video links | Shipped, unverified | Live run collected 11 links (#25) |
| Likes harvest | Scrolls `x.com/i/history/likes` or `/<user>/likes` | Shipped, unverified | Earlier live run collected links (#26) |
| New-only mode | Blank target: stops after two all-known screens | Shipped | `harvest()` |
| Next-N mode | Number target: fast-forwards past known posts, collects N older ones | Shipped | `harvest()` |
| Dedupe | Dedupes against queued and posted IDs, including resolved originals | Shipped | #27 |
| Tombstone skip | Never treats article text as proof of deletion; wording alone stays unknown | Changed | `isTombstone` returns false; self-test asserts it (#106) |
| Video detection | Detects video player / `<video>` / preview interstitial | Shipped | `mediaKind()` |
| Photo opt-in | Collects `/photo/1` links only when Photos is on | Shipped | #31 |
| Parked-photo harvest | **Collect photos (parked pool)** opt-in in Sources: off skips photo-only posts and counts them once per run (`photosSkipped`); on parks them in the Library with a cosmetic https thumbnail (max 500 chars, `MAX_THUMB`) | Extension only | `core/harvest.js` `photoSrcOf` / `MAX_THUMB 500`; unit tests (`tests/harvest.test.js`, `tests/extension-messages.test.js`) + built-dashboard smoke 2026-12-21; live pending (`docs/LIVE-CHECK-PHOTO-POOL.md`) |
| Wrapper→original (DOM) | Uses the “From creator” attribution or a single embedded status | Shipped, unverified | #2, #57 |
| Wrapper→original (syndication) | Bulk “Fix Links” via `cdn.syndication.twimg.com/tweet-result` | Shipped, unverified | One public example (#57) |
| Malformed URL rejection | Rejects non-numeric / malformed normalized video-source URLs | Module ready | `core/url.js`, 15 tests (#58, #127); userscript integration pending |
| Undo last harvest | Removes only still-queued items from the last batch | Shipped | `undoLastHarvest()` |
| Remove by link | Removes an item by status URL, ID, wrapper ID or URL fragment | Shipped | `removeItem()` |
| Inspect | Dumps the first 5 posts’ IDs, links, media and attribution to JSON | Shipped | `inspectView()` |
| Search builder | Opens Latest search with `filter:native_video`, `-filter:replies`, `min_faves`, `lang` | Shipped | `buildSearchUrl()` |
| Like bot | Likes visible posts, capped and paced, separate dry/live switch | Shipped, unverified | #10 risk; live check open |
| List source | Harvest from an X List | Planned | Not in current IA beyond “List” card |
| Confirmed-dead skip | Skip only confirmed-dead originals during collection | Planned | #60 |
| Source filters / depth UI | Per-source filters, depth and time estimate | Planned | #93 |
| Read-only DOM collector | Extracts status href, text and media presence from rendered articles | Module ready | `core/harvest.js`, 9 tests (#93); extension content script wired, userscript pending |
| Extension harvest | Sources button reads the open X tab and stores items in the Library | Extension only | `extension/src/content.js`, `extension/dashboard/library-model.js` (#93); no clicks, likes or follows |

**Harvest limits:** X virtualises the feed, so “next 100” still loads the earlier
posts. Fast-forward makes that cheap; unbookmark-after-post is the permanent fix.

---

## 4. Library

| Capability | What it does | Status | Evidence / issue |
|---|---|---|---|
| Per-account pool | Stores collected items per handle | Shipped, unverified | #5 |
| Item schema | `id`, `url`, `kind`, `text`, `media`, `wrapperId`, `source`, `state`, `day/session/slot`, `scheduledAt`, `harvestedAt`, `errors`, `communities` | Shipped | `store` |
| Parked photo pool | Photos are saved but not scheduled while Mix Pics is off; extension pool `photos:<handle>` (max 500, corrupt refused, rotation cursor) | Shipped | #32, #33; `core/photo-pool.js` (17 tests) + `extension/dashboard/photo-pool-model.js` (10 tests), verified in the built dashboard 2026-12-21, live pending (`docs/LIVE-CHECK-PHOTO-POOL.md`) |
| Mix Pics | Folds parked photos into Build/Shuffle; extension: Send to Plan / Post Now / Schedule all fold one photo after every N links (ratio 1–10), the cursor advances after a mixed send and a ratio change resets it | Shipped | #32; `core/photo-pool.js` `fold`, built-dashboard smoke 2026-12-21, live pending (`docs/LIVE-CHECK-PHOTO-POOL.md`) |
| Parked photos panel | Library panel: badge (Mix Pics on/off / no profile / unreadable), stats (count / Pool limit 500 / Updated / Mix Pics), Mix Pics checkbox, ratio 1–10, two-step **Clear parked photos** (clears the pool, keeps Mix Pics/ratio, marks those photos used in the Library), table (thumb / author / post / availability / used / actions, first 100 rows) with used sync both ways, corrupt pool refused | Extension only | `extension/dashboard/photo-pool-model.js` (10 tests); built-dashboard smoke 2026-12-21, no X contact; live pending |
| Caption pool | Local text pool with non-repeating draw and reshuffle when exhausted | Shipped | `captions` |
| Caption-only posts | Queues N text-only posts and stamps times | Shipped | `buildCaptionSchedule()` |
| General queue | Browser-wide push/pull pool with source tags, for moving links between accounts | Shipped | `generalAdd()` / `generalPull()` |
| Export | JSON download of queue, posted IDs, general queue and captions | Shipped | `exportQueue()` |
| Import | Merges a JSON file, skips already-posted/queued IDs, resets scheduling | Shipped | `importQueue()` |
| Status readout | Counts videos, parked pictures, built items, dead/rejected, posted IDs, next time | Shipped | `statusSummary()` |
| Clear queue | Drops only `queued` items; keeps scheduled/posted | Shipped | `clearQueued()` |
| Full reset | Wipes queue and the harvested-ID checkpoint after confirmation | Shipped | `resetHarvest()` |
| Tags and filters | Tag, filter by availability/media/source/used state | Planned | #92, #93 |
| Availability state | `available` / `unavailable` / `unknown` per item | Extension only | `core/availability.js` (#92, #110) read by `library-model.js`; userscript UI pending |
| Provenance / thumbnails | Show where each item came from and its preview media | Planned | #92, #93 |
| Post history / retention | Delivered history, retention window, analytics | Planned | #97 |
| Library table | Collected items per profile with availability and used state | Extension only | `extension/dashboard/library-model.js`, `qb:library:<handle>` (#93); userscript pending |
| Send to Plan | Fills the Plan textarea with unused, non-dead ids | Extension only | `library-model.availableIds` (#93); dry-run, nothing scheduled |

**Gap:** the extension has a real Library table backed by `core/harvest.js` and
`core/availability.js`, but the shipped userscript still keeps a JSON pool with
no availability field or per-item edit UI. Tagging and filtering are not built.

---

## 5. Plan

| Capability | What it does | Status | Evidence / issue |
|---|---|---|---|
| Presets | `12x4` and `10x5` (posts per session × sessions) | Shipped | `CONFIG.presets` |
| Start time | Daily start in `HH:MM`, treated as WAT | Shipped | #36 |
| Drip spacing | `gapMinutes > 0` makes every post N minutes apart; sessions ignored | Shipped | #36 |
| Days ahead | Builds N days per run | Shipped | #37 |
| Daily cap | Hard ceiling, default 48/day | Shipped | #37 |
| Rate limits | Safety-policy defaults, downward-only overrides, run/day caps, spacing, cooldown and breaker | Module ready | `core/ratelimit.js`, 33 tests (#144); not wired into the UI |
| Build | Stamps `scheduledAt`, day, session and slot; idempotent | Shipped | `buildSchedule()` |
| Photo parking | Photos excluded unless Mix Pics is on | Shipped | #33 |
| Free shuffle | Fully random reorder of un-posted items | Shipped | #29 |
| Spread shuffle | Groups by N and deals one from a different group at a time; seeded and edge-case covered | Shipped | `core/spread.js` (#30); the userscript and the Plan preview use it; the userscript logs its seed (#193) |
| Timing form | In-page prompts for preset, start, gap, days, cap | Shipped | Native prompts (#51) |
| Future-only times | Rolls to the next WAT day if the start time has passed | Experimental | `0.13.1-test.4+` |
| Invalid-time rejection | Blocks `24:00`, malformed reservations instead of normalizing | Experimental | `0.13.1-test.6+` |
| Multi-day cap enforcement | Checks caps across days, not just per day | Experimental | `0.13.1-test.6+` |
| Legacy reservations | Reserves known old scheduled minutes without calling them delivered | Experimental | `0.13.1-test.5+` |
| Whole-plan revalidation | Pauses when queue/settings/bindings disagree; preserves old plan | Experimental | `0.13.1-test.8` |
| Stale-settings detection | Pauses when timing settings changed elsewhere; cancels stale jobs | Experimental | `0.13.1-test.7` |
| Preview calendar | The Plan workspace previews the exact slots `core/plan.js` would build from pasted status ids and timing, labels them in the profile zone and marks the card stale when settings change | Partial | `extension/dashboard/plan-model.js` (14 tests) + `browser-smoke/extension.cjs` (#93); calendar view, manual editing and link/status columns pending |
| Manual slot editing | Move/remove a slot before publishing | Planned | #93; preview only today |
| Timezone selector | Choose a zone instead of assuming WAT | Partial | The Plan preview defaults to the profile zone and accepts an IANA zone (#93); the new schedule dialog uses a calendar grid plus a `type="time"` input and a timezone label, captured in `docs/LIVE-X-PROBE-2026-12-01.md`; the adapter still needs live verification (#96) |

**Gap:** `main` builds times from the browser clock and assumes WAT. The
experimental guards are not in `main`.

---

## 6. Publish

| Capability | What it does | Status | Evidence / issue |
|---|---|---|---|
| Run loop | Sorts built items by time and processes them one at a time | Shipped | `runSchedule()` |
| Dry run | Marks items locally without touching X; default on. The dashboard builds the exact preview payload from caption, link and a profile-timezone wall clock, marks it stale on edit and refuses a bad link | Shipped, live-unverified | `buildPublishPreview`; `extension/dashboard/publish-model.js` (9 tests) + `browser-smoke/extension.cjs` (#96); live is now a separate per-run opt-in (#191); the Publish workspace checks the detected handle against the active profile (#94) |
| Composer insert | Reads the live `textarea`, refuses a non-empty different draft, uses `execCommand('insertText')` and verifies the value | Shipped, live-checked once + fixture | One scheduled post on 2026-12-01 held the text once; the old Draft.js selector produced false negatives and could append. `core/composer.js` decides insert/no-op/abort. The extension adapter repeats the check on a fixture (`browser-smoke/publish-fixture.cjs`, #191). See `docs/LIVE-PUBLISH-CHECK-2026-12-01.md` (#96) |
| Schedule picker | Opens the native picker, chooses the day in the grid, sets `input[type=time]`, confirms and reads the chip | Shipped, fixture-tested | `extension/src/content.js` + `publish-adapter.js`; `verifyScheduledInstant` compares the chip's wall clock with the requested one (#191); the live extension run is still pending |
| Submit check | Clicks the unlabelled Post/Schedule button once and locks the guard | Shipped, fixture-tested | `browser-smoke/publish-fixture.cjs` clicks once, then refuses a second request with `locked`; live X is still pending (#191) |
| Photo link posting | Post Now posts a parked photo as caption + `https://x.com/<author>/status/<id>/photo/1` (fallback `i`); Schedule all schedules it as `https://x.com/i/status/<id>/photo/1`; plain links unchanged; success marks the Library item and the pool photo used; native image-file attachment to the composer is not built | Extension only | Unit-tested composition; the Plan fold + used sync are covered by the built-dashboard smoke 2026-12-21; live X pending (`docs/LIVE-CHECK-PHOTO-POOL.md`) |
| Stop / panic | Clears running flags; in-flight item is left as-is | Shipped, unverified | #10, #47 |
| Dead-link precheck | Optional oEmbed 404 check before scheduling | Shipped, disabled | oEmbed returns 402; false positives (#59) |
| Unbookmark after post | Intended to remove a scheduled bookmark | Stub | Control not mapped; `BOOKMARK_REMOVE_MAPPED = false` (#20) |
| Community collections | Named collections of communities | Shipped | `getCollections()` |
| Community plan | Allocates up to N queued links per community, skips already-done | Shipped | `planCommunityPosts()` |
| Community post | One tap = one real post now; own dry/live switch; confirm once | Shipped, unverified | Community posts cannot be scheduled |
| Idempotency key | One attempt per post, no duplicate on retry | Shipped, fixture-tested | `core/composer.js` `createPublishGuard`, held for the page session by `extension/src/content.js`; the fixture proves a second request is `locked` (#191) |
| Delivery confirmation | Verify the post appears in Unsent Posts / scheduled list | Planned | #191 follow-up |
| Run observability | Per-post outcome list with reason and elapsed time | Planned | #93, #191 |
| Live composer/picker acceptance | Confirm one copy, draft preservation and the selected instant on X | Verified once; adapter fixture-tested, live pending | 2026-12-01: one scheduled post, chip `Will send on Wed, Dec 2, 2026 at 9:18 AM`, one Unsent Posts entry, deleted. Picker is a dialog with a day grid, `input[type=time]` and a Time listbox; `#SELECTOR_1..6` is stale (#96). The extension now drives that contract behind an explicit opt-in and a fixture test; a live extension run is the remaining acceptance step (#191) |

**Critical:** the extension live path is fixture-tested, not accepted end to end
on X. Earlier evidence showed duplicated composer text. Do not treat
“scheduled” in dry run as delivery.

---

## 7. Cleanup

| Capability | What it does | Status | Evidence / issue |
|---|---|---|---|
| Delete scan | Dry-run scan of your own profile with 5 rules: `all`, `firstN`, `pastWeek`, `linkDeadEmbed`, `liveMedia` | Shipped | `deleteScan()` |
| Candidate storage | Saves matching IDs, rule, handle and timestamp | Shipped | `xbs_delete_candidates` |
| Candidate preview | The dashboard previews a pasted scan result, splits actionable items from blocked unverified saves, names the line on a malformed row and never actions anything | Partial | `deleteScan()`; `extension/dashboard/cleanup-model.js` (12 tests) + `browser-smoke/extension.cjs` (#97); scan-to-storage wiring pending |
| Like cleanup | Remove selected Likes after collection | Planned | #19, #21 |
| Bookmark cleanup | Remove selected bookmarks after collection | Planned | #20, #22 |
| Durable-save proof | Prove links are saved before removing the source | Partial | `core/cleanup.js`, 27 tests; the dashboard blocks an item without a proof date (#97); adapter wiring pending |
| Dedupe after cleanup | Re-collect without losing saved items or duplicating | Module ready | `core/cleanup.js` `cleanupSummary` splits removed/retained (#97); the preview creates a fresh ledger |
| Confirmed-dead cleanup | Remove only confirmed-dead items, never unknowns | Planned | #59, #62 |
| Retention window | Age-based cleanup policy | Planned | #97 |
| Actual delete | Execute a delete after confirmation | Not planned | Safety policy keeps this a scan |

**Gap:** the shipped panel is still scan-only. The model that requires a verified
save, defaults to dry-run and records audit entries is ready in
`core/cleanup.js`, but no unlike, unbookmark or delete executes yet.

---

## 8. Settings and operations

| Capability | What it does | Status | Evidence / issue |
|---|---|---|---|
| Persisted settings | Whitelisted fields survive reload; unknown fields preserved | Shipped | `SETTABLE`, `loadSettings()` |
| Dry-run code gate | `CONFIG.dryRun` is not settable from the UI on purpose | Shipped | Deliberate safety choice |
| Bounded log | 300 lines kept, last 40 shown, mirrored to console | Shipped | `log()` |
| Structured audit log | Bounded entries with sequence, level, type and JSON data; query and export | Module ready | `core/log.js`, 24 tests (#147); adapter wiring pending |
| Export / import | Manual JSON bridge between browsers and accounts | Shipped | `exportQueue()` / `importQueue()` |
| Self-test | 51 pure checks for schedule math, shuffle, photos, URLs, parsing | Shipped | In-panel “Self-Test” |
| Probe | Read-only checks for composer insert, schedule button/dialog and oEmbed | Shipped | Downloads `xbs-probe.json` |
| Inspect | Read-only DOM dump for selector repair | Shipped | Downloads `xbs-inspect.json` |
| Version | `@version` in the header and a panel readout from `GM_info.script.version` | Shipped | Channel still not shown in the panel |
| Settings workspace | The workspace shows the live version, channel, storage-key count, locked dry-run, active profile and zone, plus a local activity log that can be cleared | Partial | `extension/dashboard/settings-model.js` (20 tests), `extension/dashboard/audit-model.js` (7 tests) + `browser-smoke/extension.cjs` (#93); backup export/restore is wired, selectors and probe are not |
| Diagnostics bundle | One download with log, version, selectors and probe | Partial | The Settings download carries version, hydration, key names, profile count, active handle and a value-free log summary (counts by level and type), never stored values or messages (#93); a separate user-initiated backup carries the stored values, and selectors/probe are pending |
| Release channel | Stable (`main`) and auto-mirrored `preview` branch, changelog, tagged releases | Partial | Workflows in `.github/workflows/`; first tag pending (#89) |
| License | No `LICENSE` file | Blocked | Owner decision |

**Gap:** the UI is 30 equal-weight buttons and native `prompt()` / `confirm()`
dialogs. The panel now shows the installed version, but there is still no
settings screen, no channel indicator and no accessible confirmation panel.

---

## 9. Platform and architecture

| Capability | What it does | Status | Evidence / issue |
|---|---|---|---|
| Single-file userscript | One generated file at the unchanged path; source split across `main.js`, adapter modules and `core/` | Shipped | `src/x-bulk-scheduler.user.js`; `scripts/build-userscript.js` (#103, #192) |
| GM storage | Per-profile key/value storage | Shipped | `GM_getValue` / `GM_setValue` |
| Auto-update | Tampermonkey pulls `main` raw URL | Shipped | `@updateURL` |
| CI | Syntax check + `node:test` suite on every PR | Shipped | `.github/workflows/ci.yml` |
| Contract tests | 5 tests for header, storage keys, panel wiring, dry-run default | Shipped | `tests/userscript-contract.test.js` |
| Model tests | 2 tests for the legacy review model | Shipped | Not wired into the product |
| Core extraction | Pure `core/` modules with no DOM or GM globals | Shipped | 15 modules (#90, #91); `main.js` is panel wiring, DOM actions and network harvest (#192) |
| Storage v2 | Revision-safe, multi-tab, multi-account writes | Module ready | `core/storage.js` (#112); multi-tab and multi-account pending |
| Userscript storage adapter | `core/storage.js` over `GM_getValue`/`GM_setValue`, one-way legacy migration | Shipped | `adapters/userscript/storage.js`, 20 tests (#91); wired through `pool.js` (#190) |
| Reconciliation | Missed, delayed, duplicated and reordered events; equal-revision conflicts | Module ready | `core/sync.js`, 12 tests (#8); storage-adapter integration pending |
| Queue identity | Alias-based dedupe, merge with conflicts, per-account keys | Module ready | `core/queue.js`, 15 tests (#115) |
| Plan builder | Spacing, daily cap, reservations, local-day boundary, wall-clock windows with DST | Module ready | `core/plan.js`, 21 tests (#122, #123) |
| Spread shuffle | Seeded group dealing with duplicate preservation | Module ready | `core/spread.js`, 6 tests (#132) |
| Availability module | Pure state machine with provider evidence | Module ready | `core/availability.js`, 8 tests (#110) |
| Selector registry | Versioned X selectors, validated overrides and a presence probe | Shipped | `core/selectors.js`, 22 tests (#150); defaults refreshed from the 2026-12-01 live X probe (`docs/LIVE-X-PROBE-2026-12-01.md`); the extension and userscript adapters derive their selectors from it (#191, #192) |
| Build step | Bundle `core/` and the userscript adapters into the committed artifact at an unchanged path | Shipped | `scripts/build-userscript.js`; deterministic output and `--check` drift in `npm run build:check` (#103) |
| MV3 extension | Desktop shell with dashboard | Shipped | Manifest, storage adapter, worker, message bus, generated dashboard and launcher (#104); unpacked load verified in headless Chromium and as a Firefox temporary add-on, with Chrome and Firefox zips on each release |
| Dashboard shell | Seven-workspace prototype; axe-core, 360/1440 px, rail and keyboard-only checks automated; Accounts, Sources and Library wired in the extension | Partial | `docs/prototype/` (#125); `browser-smoke/accessibility.cjs` (#93); `browser-smoke/extension.cjs` (#93, #94, #95, #96, #97); Sources and Library real in the extension, synthetic in the shipped userscript |
| Real test harness | Fixtures and browser smoke suite | Partial | Fixtures + `docs/TESTING.md` (#117); optional Playwright smoke (#131); userscript internals importable with parity tests (#88) |
| Release hardening | Versioning, changelog, tags, migration | Planned | #89 |
| Board and labels | Queuebird project, 29 labels, M0–M7 milestones | Shipped | Project #1 |

**Gap:** the experimental packages contain 28 functions that are not in `main`,
including account visibility, job cancellation, plan guards, stale-context
detection, strict timestamps and picker context checks. They are design input
until ported and tested.

---

## 10. Safety boundaries

These are product boundaries, not missing features.

| Allowed | Not allowed |
|---|---|
| Read bookmarks, Likes and search results | Create accounts |
| Collect, dedupe, tag and order links | Mass follow, like or reply |
| Build a preview plan with caps | Stealth, fingerprint evasion or proxy rotation |
| Post or schedule with a human decision in the loop | Store credentials |
| Dry-run cleanup scans | Delete at scale without confirmation |
| Community posts one tap at a time | Post with the browser closed |

Every run needs an open X tab. Account automation can still cause limits or
bans; the caps reduce risk, they do not remove it.

---

## 11. Known verification debt

| # | Item | Why it is open |
|---|---|---|
| 1 | Composer duplicates text | Observed live; later fixes are synthetic only (#11, #49) |
| 2 | Picker timezone / selected instant | Browser-local vs WAT not confirmed on X (#12, #50) |
| 3 | Dead-link false positives | Text matching only; oEmbed is paywalled (#59) |
| 4 | Wrapper→original accuracy | One public example; owner’s saved examples unverified (#2, #57) |
| 5 | Multi-account isolation | Key scoping exists; real A→B→A untested (#5, #94) |
| 6 | Cross-tab storage race | Revision checks are not atomic (#1, #8, #91) |
| 7 | Stop responsiveness | No measured limit; late callbacks untested (#10, #47) |
| 8 | Accessibility | Automated axe (no critical/serious WCAG A/AA), keyboard and 360/1440 px checks pass on the shell; no manual audit, and the shipped panel is still unlabelled in places (#16, #53, #93) |
| 9 | Installation paths | Tampermonkey, extension and phone untested (#17, #18, #54, #55) |
| 10 | Unbookmark control | Menu not mapped; only previews (#20) |
| 11 | Legacy scheduled markers | Cannot prove past delivery; preserved, not relabelled (#9 closed as review-only) |
| 12 | License | No license file; owner decision |

---

## 12. Planned work by milestone

| Milestone | Scope | Key issues |
|---|---|---|
| M0 Foundation | Triage, CI, harness, naming, license | #88, #99, license decision |
| M1 Core engine | Pure modules, storage v2, availability, build | #90, #91, #92, #103 |
| M2 Accounts | Profiles, identity guard, warm-up, health, rate limits | #94, #95, #144 |
| M3 Dashboard | Shell, workspaces, accessibility, extension scaffold | #93, #104 |
| M4 Sources & Library | Harvest reliability, provenance, tags, availability | #92, #57, #59, #60 |
| M5 Plan & Publish | Calendar, composer, picker, idempotency, observability | #96, #191, #11, #12, #49, #50 |
| M6 Cleanup & Insights | Safe unlike/unbookmark, retention, history | #97, #19–#23, #62 |
| M7 Release hardening | Versioning, changelog, tags, migration | #89 |

---

## 13. Work lanes and assignment guide

These lanes are **coordination, not permission**. Anyone can claim any
`status: ready` issue by commenting `/claim`; you do not need an assignment or an
application. See [`CONTRIBUTING.md`](../CONTRIBUTING.md) and
[`docs/WORK-LANES.md`](WORK-LANES.md).

Work is split by what can be verified without the owner’s live X account.

### Lane A — pure code, no X access (best first assignment for another AI)

1. **#88** real test harness and fixtures.
2. **#91** queue/storage v2 with revision-safe writes and tests.
3. **#92** availability state machine with `available` / `unavailable` / `unknown`.
4. **#89** versioning, changelog and release checklist.

These are testable in Node, have no DOM dependency, and do not need credentials.

### Lane B — shell and packaging

1. **#103** build step that bundles `core/` + adapters.
2. **#104** MV3 extension scaffold (manifest, storage adapter, message bus).
3. **#93** dashboard shell with mock data and accessibility checks.

Depends on #90 for clean module boundaries; can start with the shell and adapters.

### Maintainer lane

1. **#90** userscript migration umbrella; the remaining code work is #192.
2. **#191** live publish acceptance against X, with the owner’s live checks.
3. Review, merge, board and release.

### Owner-only

1. Live X verification of composer, picker, wrapper examples and account switching.
2. Target devices for Tampermonkey and the extension.
3. License choice.
4. The next feature list.

### Rules for contributors

- One concern per PR; link the issue; copy the acceptance criteria.
- Add a test for pure logic. For DOM behaviour, record the manual check.
- Never claim live acceptance from synthetic data.
- Do not change `CONFIG.dryRun` defaults or the `@namespace` / filename.
- Run `npm run verify` before opening a PR.
