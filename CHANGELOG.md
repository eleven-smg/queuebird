# Changelog

All notable changes to Queuebird are documented in this file. The format is
based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this
project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

No release tags existed before `v0.14.0`. `Unreleased` collects changes that are
not tagged yet; a released section is what users actually have.

## [Unreleased]

### Added

- **Saved harvest accounts** (owner decision 2026-12-06): a per-profile list of
  accounts (a rights holder and their employees) in the Sources workspace,
  with add/remove and a **Harvest each** walk that navigates the X tab account
  by account and collects up to 25 new posts each. The list is verified live;
  the walk collects but can stall on this machine's Chrome — an interval
  watchdog now catches the stall, reports it and keeps everything collected
  (beta; diagnosis pending with the owner). `core/source-list.js` (7 tests).
- **Like or save from here** (owner decision 2026-12-06, verified on live X
  2026-12-07): from the current scroll position on any page that renders
  posts, the Sources workspace can like and/or bookmark the next N posts with
  a stop button, verified actions, already-done skipping, and optional safety
  rails (50 per run). Live X's new aria-label action bar (no data-testids,
  ". Liked" / "Remove bookmark" states) is mapped in
  `docs/LIVE-CHECK-LIKE-RESULT.md`.
- **Session mode for Plan** (owner decision 2026-12-06): Posts per session ×
  Sessions per day (default 12 × 4 = 48) replaces the standalone daily cap
  when both are set. `core/plan.js` accepts `settings.sessions`, refuses a
  dailyCap alongside it, and reports the effective capacity. Verified in the
  dashboard: 50 ids at 12 × 4 plan 48 slots on day one and 2 on day two.
- A harvest **surface guard**: only the owner's chosen surfaces (Home,
  Bookmarks, Likes, profiles, Search, Lists, Communities) are collected;
  X's injected posts on pages like Settings are refused. The Sources
  workspace has an **Allow any page** escape hatch, off by default. Verified
  on live X on 2026-12-06. New `core/surface.js` (6 tests).
- Harvest now scrolls, takes a "next N" target (1–200 new posts per run) and
  resumes from the Library: with **Continue after saved posts** ticked it skips
  everything already stored instead of re-reading the top of the page. New
  `core/harvest-window.js` makes the selection testable. The live path is
  unit-tested only; the X acceptance run is still pending.
- **Plan → Shuffle ids**: a seeded free shuffle of the status-id list with
  same-creator spacing, using the Library's authors. It only reorders the text
  box; nothing is scheduled. `core/shuffle.js` holds the logic (11 tests).
- `core/trickle.js`, the paced-write planner for unbookmark/unlike during
  harvest and the like tool. It delegates every allow/deny to the rate-limit
  module, spaces the steps, holds the tail on the first refusal or a stop, and
  never performs an action itself (10 tests).
- `browser-smoke/dashboard.cjs`, an optional real-browser check for the local
  controls of the current rebuild stage: the Sources harvest inputs and the
  Plan Shuffle ids button, verified end to end in Chromium.
- `core/wrapper.js`, the wrapper → original resolver for rebuild Stage 1. It
  parses status hrefs, prefers an attribution badge over a single embedded link,
  reads X's free embed data for quotes, retweets and re-shared videos, and builds
  the canonical link. Pure and not yet wired into harvest. 15 tests.
- `core/batch.js`, the batch work list for rebuild Stage 3. It turns plan slots
  into `pending` → `submitted` → `verified`/`failed` items, never retries a
  possible submit, honours a per-run limit without dropping the tail, supports a
  stop, and reports the items that still need a human check in X.
- `core/resume.js`, the next-N harvest checkpoint for rebuild Stage 1. It
  slices the rendered page after the last stored status id, restarts at the top
  with `found: false` when the checkpoint is gone, and has no maximum count.
- 25 tests for both modules; the suite is now 698 passing.
- A 13-step guided tour at `docs/tour/onboarding.html`, built from screenshots
  of the packaged `v0.18.2` extension with measured highlight boxes. It covers
  every workspace and the Queuebird chip, and works offline with no build step.
- `docs/FEATURE-GUIDE.md`, a practical guide to every wired control: what it
  means, how to use it, and what is local versus what touches X.
- `docs/PACKAGED-E2E-2026-12-02.md`, recording the packaged extension in Chrome
  158: dashboard → worker → content script on the X fixture, one guarded live
  attempt, the 0.18.2 late-submit race, and the identity refusal.
- `docs/LIVE-PUBLISH-CHECK-2026-12-04.md`, recording the packaged extension on
  live X: one scheduled post confirmed in X's own scheduled list, the timezone
  refusal, and the false "submitted once" report on a short-lead time.

### Changed

- The dashboard no longer claims live posting is unwired. The Publish
  **Advanced** section explains that live is a single guarded attempt (its
  Stop run button is disabled), and **About this build** describes the guarded
  live opt-in instead of "dry-run only".

## [0.18.2] - 2026-12-02

### Fixed

- The live publish path no longer loses a run to X's re-render. On 2026-12-02 a
  live attempt inserted the text, confirmed the picker and read back the chip,
  then reported `submit-not-found`: the chip had painted while the composer's
  submit button had not re-rendered yet, and the adapter queried the button
  once. The adapter now waits up to 3 s for an enabled submit after the chip
  check, and still reports `submit-disabled` when only a disabled candidate is
  present.
- `browser-smoke/publish-fixture.cjs` models that gap (`__qbLateSubmit` paints
  the chip 300 ms before the button re-renders), so the race is covered by the
  fixture test.

### Verified

- One live scheduled post on `@winniegoonx`:
  `docs/LIVE-PUBLISH-CHECK-2026-12-02.md`. Requested `15:39:53` was scheduled at
  `15:45` (`roundedByMs` `+307000`), the chip read
  `Will send on Wed, Dec 2, 2026 at 3:45 PM`, the scheduled list held exactly
  one entry, and it was deleted afterwards. Nothing was published.
- The live run loaded the extension's own content-script modules into the
  signed-in page rather than the packaged extension, because the in-app browser
  cannot load unpacked extensions. The packaged dashboard → worker → content
  script hop is covered by the fixture test. The note records that difference.

## [0.18.1] - 2026-12-01

### Fixed

- The guarded live publish path now matches the picker X actually serves. The
  time picker only offers 15-minute steps and ignores a synthetic `value` write,
  so the adapter chooses the real listbox option, re-reads the (possibly
  replaced) input, and rounds the requested instant to the nearest quarter hour.
  The chip is verified against that rounded value, and the result reports
  `appliedAt` and `roundedByMs`; the dashboard names the slot that was used.
- The scheduled chip is a button whose **text** starts with `Will send on`; it
  has no `aria-label`. Reading only the label made a correct chip look missing.
  Hidden chips are ignored, and the picker's `Update` text is accepted as a
  confirm.

### Changed

- `browser-smoke/publish-fixture.cjs` models the live picker: it keeps its own
  time state, ignores synthetic value writes, offers quarter-hour options and
  renders the chip as button text. The expected schedule for a `09:18` request
  is now `09:15`.

## [0.18.0] - 2026-12-01

### Added

- The extension has an explicit live schedule path behind a per-run checkbox.
  The dashboard sends one `queuebird:publish` request through the worker to the
  X tab; the content script re-checks the detected handle, inserts the text
  through `core/composer.js`, opens the native picker, verifies the selected
  day/time against the chip before submitting, and locks after a possible
  submit. A foreign draft, an identity mismatch or a missing confirmation is
  refused in the content script, not only in the UI. `browser-smoke/publish-fixture.cjs`
  covers the whole path on a fixture; live X verification is still pending
  (#191).

### Changed

- The userscript source is now adapter code. Panel markup lives in
  `adapters/userscript/panel.js`, harvest/scan DOM helpers and selector wiring
  in `adapters/userscript/dom.js`, and schedule slot math in
  `adapters/userscript/schedule.js`. Selectors come from `core/selectors.js`
  with one documented harvest override that keeps the shipped scope. The
  artifact is still one file at the unchanged path; the in-panel self-test
  remains 51/51 (#192).

- Queue dedupe and spread shuffle now use `core/queue.js` and `core/spread.js`.
  Harvest, import, General merge and Fix Links collapse duplicate ids and
  wrapper/original aliases while keeping malformed records. Spread logs the seed
  it used, and the same seed repeats the same order (#193).

- The userscript queue and posted-id set now read and write through
  `core/storage.js` under revisioned `qb:` keys. On first load after the
  update, the legacy `xbs_queue` / `xbs_posted_ids` arrays are copied once and
  left in place, so an older tab keeps working and a corrupt value is never
  overwritten. Two accounts stay isolated; an undetected account uses the
  `queue::default` scope instead of a shared key (#190).

## [0.17.0] - 2026-12-01

### Added

- `npm run build` now generates `src/x-bulk-scheduler.user.js` from
  `adapters/userscript/main.js` plus the compiled core bundle and the userscript
  adapter modules. The artifact path and update URL are unchanged; the committed
  file is drift-checked, so `npm run build:check` fails when it is stale (#103).
- The userscript artifact exposes `QueuebirdCore`, `QueuebirdUserScriptStorage`
  and `QueuebirdUserScriptProfiles`, and `insertIntoComposer` now uses
  `core/composer.js` to decide insert/no-op/abort and to verify the result.
- `npm run package:extension` writes a Chrome zip and a generated Firefox
  variant, each with `manifest.json` at the root, and the release workflow
  attaches both to the GitHub release.
- Firefox MV3 support: the generated variant uses background scripts and a gecko
  id, because Firefox does not support `background.service_worker`. It is
  unsigned, so it loads as a temporary add-on. The worker tolerates a
  background-page load without `importScripts`.
- `browser-smoke/firefox-runtime.cjs` installs the variant in real Firefox and
  checks the launcher, the worker, storage round-trips and the harvest. It skips
  when Firefox, geckodriver or selenium-webdriver is missing.

### Changed

- Publish and cleanup previews are blocked until the handle shown on the X tab
  matches the active profile. The identity field now lives in Accounts, so both
  workspaces share one confirmation; a missing, mismatched or unknown identity
  refuses the preview and names the reason (#94).
- Live X check on 2026-12-01: one scheduled post was inserted, verified once in
  Unsent Posts and deleted. The composer is now a `textarea`, not the Draft.js
  contenteditable the userscript targeted. The userscript now reads the live
  editor, refuses a non-empty different draft, requires real `insertText` input
  and never appends. Its stale `#SELECTOR_1..6` scheduler mapping is blocked
  (`SCHEDULER_MAPPED = false`) so a live run cannot fail after inserting text.
  Evidence: `docs/LIVE-PUBLISH-CHECK-2026-12-01.md`.

- The userscript no longer treats article text as proof that a post is deleted.
  `isTombstone` returns false, and the self-test asserts that "deleted",
  "unavailable" and "suspended" wording is inconclusive. The oEmbed comment now
  says a failed lookup does not establish deletion either (#106).
- The MV3 extension is documented as the primary target; the userscript remains
  shipped and auto-updating as legacy.

## [0.16.0] - 2026-12-01

### Added

- `core/harvest.js`: read-only collector over an injected root that returns one
  observation per rendered article (`href`, `text`, `hasVideo`, `hasPhoto`). It
  takes the `harvest` selector group from `core/selectors.js`, defaults to 50
  items and caps at 200, and reports unresolved and truncated counts without
  throwing (9 tests, #93).
- Extension Sources and Library workspaces are wired for real. The Sources
  button asks the open X tab for a read-only harvest through a new
  `queuebird:harvest` message, `extension/dashboard/library-model.js` parses the
  links with `core/url.js`, classifies availability with
  `core/availability.js` and deduplicates by status id, and the result is stored
  per profile under `qb:library:<handle>`. The Library table shows author, text,
  media, availability and used state; "Send available to Plan" fills the Plan
  textarea with unused, non-dead ids. Nothing is clicked, liked, followed or
  posted (11 unit tests, 10th MV3 browser case, #93).
- The Library table can filter by availability, media, used state and a text
  query, mark an item used or unused, and remove an item. Filters refuse an
  unknown value instead of showing an empty table, and edits write through the
  worker with the current revision (4 more unit tests, #93).
- `browser-smoke/smoke.cjs` runs the bundled `core/harvest.js` against a real
  DOM fixture shaped like the live X markup, proving the collector works with
  `querySelectorAll`, `getAttribute` and `textContent`, not only a fake root.
- Plan preview can apply `core/spread.js` to the pasted ids with a group size and
  seed, reporting unavoidable group boundaries. The same seed gives the same
  order; nothing is scheduled (#30).

### Changed

- `core/selectors.js` defaults refreshed from a read-only live X probe on
  2026-12-01 (`docs/LIVE-X-PROBE-2026-12-01.md`). X removed most `data-testid`
  attributes, so the registry now uses roles, `aria-label` and media URL
  fragments, with the old test ids kept as fallbacks. The schedule picker is a
  calendar grid plus a `type="time"` input and a time list, not six `<select>`
  ids. The compose modal, reply box, account menu and engagement buttons were
  captured too. `SELECTOR_VERSION` is now `2026-12-01.1`. The shipped userscript
  and the adapters are not rewired (#96, #103).

## [0.15.0] - 2026-11-30

### Added

- Accounts workspace wired to the stored profile book
  (`extension/dashboard/accounts-model.js`): the status strip, stats and profile
  select come from `core/profiles.js`, and add/switch/export write through the
  worker with an expected revision. A stored book that cannot be read is
  reported as corrupt and left untouched; add and switch are disabled (#94).
- Warm-up plan editor in the Accounts workspace
  (`extension/dashboard/warmup-model.js`): one line per day in
  `posts,replies,follows` format, parsed by `core/warmup.js`, saved per profile
  through the worker with an expected revision, and shown as the current plan
  day, risk level and remaining allowance capped by the profile limits. The CSV
  report downloads as `queuebird-warmup-<handle>.csv`. A present but invalid
  plan is reported as corrupt and is not repaired (#95).
- Publish preview in the Publish workspace
  (`extension/dashboard/publish-model.js`): the caption, link and wall-clock
  time build the exact payload `core/composer.js` would submit, with the time
  resolved in the profile timezone rather than the browser's. The preview marks
  itself stale when the draft changes, names a rejected link, and can be
  cleared. It is preview-only: live mode stays disabled and nothing is posted
  (#96).
- Cleanup preview in the Cleanup workspace
  (`extension/dashboard/cleanup-model.js`): a pasted scan result
  (`id,kind,proof-date`, one item per line) becomes a dry-run plan. Items with a
  verified proof date are actionable; an item with an empty date is blocked and
  never actioned. A malformed row fails the whole parse with its line number, and
  the card shows the mode, actionable and blocked counts and the next item. No
  unlike, unbookmark or delete executes (#97).
- Plan preview in the Plan workspace (`extension/dashboard/plan-model.js`): a
  pasted status-id list and the timing fields build the exact slots
  `core/plan.js` would schedule, labelled in the profile zone. An
  `,unavailable` item is skipped, a malformed line fails the whole parse with
  its line number, and changing any field marks the preview stale. Nothing is
  scheduled and no queue is written (#93).
- Settings diagnostics in the Settings workspace
  (`extension/dashboard/settings-model.js`): the workspace shows the live
  version, channel, storage-key count, locked dry-run, active profile and zone.
  The download is a local JSON bundle with version, hydration, sorted key names,
  profile count and active handle; stored values are never included. Log,
  selectors and environment probe remain unwired (#93).
- Manual warm-up check-off in the Accounts workspace: Record post, reply and
  follow add one action to the stored `performed` record through
  `core/warmup.js`, with `expectedRevision`. The allowance updates, and going
  over a configured cap is reported rather than blocked, so the health panel
  stays truthful. Nothing is posted or followed (#95).
- Profile settings in the Accounts workspace: the active profile's IANA zone
  and daily posts/replies/follows limits are editable and saved through the
  worker with `expectedRevision`. Everything else (handle, name, creation time,
  stage, status) is carried through unchanged, and a bad zone or limit is
  refused instead of normalised (#94).
- Profile import in the Accounts workspace: a pasted export is parsed and
  merged all-or-nothing through `core/profiles.js`. A malformed entry, an
  unsupported version, an existing handle or an oversized payload refuses the
  whole import and leaves the stored book untouched; the count and the first
  bad entry are named (#94).
- Guardrails in the Accounts workspace: the effective per-action policy from
  `core/ratelimit.js` (per day, per run, hard ceiling, spacing), the
  circuit-breaker state, and a "check one more" preview that reports allow or
  deny with the reason and remaining allowance. It records nothing and cannot
  raise a cap; automated enforcement is still unwired (#95).
- Identity check in the Publish workspace: the handle shown on the X tab is
  compared with the active profile through `core/profiles.js` `identityGuard`.
  A missing, mismatched or unknown identity is named and says publishing would
  be refused; a match reads `confirmed`. It does not read X itself (#94).
- Local activity log: profile add/select/edit/import and warm-up save/check-off
  append to a bounded audit log through `core/log.js` (stored under `qb:log`).
  The Settings workspace lists the newest entries, reports the count and dropped
  entries, and can clear the list while keeping the sequence. No captions, links
  or credentials are stored (#93).
- The Settings diagnostics download now includes a value-free summary of the
  local activity log: entry and drop counts plus counts by level and type, never
  messages or data (#93).
- Settings backup and restore: **Download backup** writes the stored profile
  book, warm-up plans and activity log to a private local JSON file. Restoring
  validates the whole file first (schema, product, keys, values, duplicates),
  then replaces matching keys with their current revision. A bad file writes
  nothing; a mid-way write failure names the key and how many records were
  restored. Unlike diagnostics, a backup contains the values (#93).
- Optional browser check for the shipped userscript panel
  (`browser-smoke/userscript-panel.cjs`): loads the real script with a manager
  `GM_*` surface, asserts the header shows `GM_info.script.version` and the panel
  fits a 390 px viewport. Follow-up verification for #89.

### Changed

- `CONTRIBUTING.md` now matches the real layout (`extension/`, not a planned
  `adapters/extension/`), points at the optional browser suites, and says
  generated files are build outputs to regenerate with `npm run build` rather
  than hand-edit (#109).

### Fixed

- A fresh install with no stored profile book or warm-up record is treated as
  empty, not corrupt: the first profile can be added and the first plan saved.
  Previously the missing record was reported as unreadable (#94, #95).

## [0.14.0] - 2026-11-29

### Added

- Tag-triggered release workflow: `v*` tags run `verify`, refuse a tag that does
  not match `package.json`, build the notes from the matching changelog section
  and publish a GitHub release with `x-bulk-scheduler.user.js` attached. A
  preview channel workflow mirrors `main` to the `preview` branch on every push,
  so stable and preview have distinct, working URLs (#89).
- The userscript panel shows the installed version read from
  `GM_info.script.version`, with no second hardcoded copy (#89).

- Pure availability classifier (`core/availability.js`) with 8 tests: media
  wins, only a structural tombstone proves unavailability, everything ambiguous
  stays `unknown` (#110).
- Revision-safe storage store (`core/storage.js`) with 18 tests: stale writes
  are rejected, malformed records are preserved, migrate is idempotent (#112).
- Queue identity module (`core/queue.js`) with 15 tests: alias-based dedupe,
  non-mutating merge with conflicts, per-account scope keys (#115).
- Plan builder (`core/plan.js`) with 21 tests: future-only spacing, daily cap
  per local day, reservations, conflict reporting, and optional wall-clock
  windows that survive DST gaps and overlaps (#122, #123).
- Literal status-URL parser (`core/url.js`) with 15 tests: accepts only
  supported x.com/twitter.com status shapes and rejects dot segments,
  backslashes, encodings, userinfo, ports, query strings and malformed IDs
  without normalising them into valid evidence (#58).
- Seeded spread-shuffle core (`core/spread.js`) with 6 tests: groups by harvest
  order, deals across groups, preserves duplicates and reports unavoidable
  neighbours (#30, #132).
- Static seven-workspace shell prototype in `docs/prototype/` with 7 tests,
  keyboard navigation, hash routing and no native dialogs (#125).
- Optional Playwright smoke suite for the local harvest fixture and the static
  prototype, skipped unless Playwright is installed, with no external requests
  or live-X access (#131).
- Deterministic `core/` bundle (`npm run build`) and CI drift check, exposing
  `QueuebirdCore` without dependencies (#103).
- MV3 extension scaffold (`extension/`): a manifest that requests only
  `storage` and X host access, plus a synchronous storage adapter over
  `chrome.storage.local` with 15 tests. Dashboard, content script and worker
  are pending (#104).
- Cross-tab reconciliation model (`core/sync.js`) with 12 tests: newer
  revisions win, missed events are repaired by a later snapshot, equal-revision
  divergence is reported, account-scoped keys never mix (#8).
- Extension worker, message bus and dashboard page: a pure router with 8 tests,
  protocol validation with 7 tests, a status view model with 7 tests, and a
  dashboard generated from the static prototype plus a vendored core bundle
  (#104 phase 2).
- Content-script launcher on x.com and twitter.com: one accessible button that
  opens the dashboard, re-mounts after single-page navigation and never stacks
  (#104 phase 3).
- Optional unpacked-extension browser check (`browser-smoke/extension.cjs`): loads
  `extension/` in Chromium, waits for the MV3 service worker, and asserts the
  shell, seven-workspace navigation, worker connection, self-clearing hydration
  status and a clean console. The dashboard now retries a bounded number of times
  while the worker hydrates instead of sitting on "Loading storage". Passes on
  Chromium 1255 (Chrome Headless Shell 159) on Windows; Firefox, a real profile
  and store packaging remain unverified (#104).
- Optional shell accessibility check (`browser-smoke/accessibility.cjs`): axe-core
  reports no critical or serious WCAG 2 A/AA violations at 360 px and 1440 px,
  the layout does not overflow, the rail reaches all seven workspaces, Tab alone
  reaches every workspace, Enter moves focus to its heading, and no native
  `prompt`/`alert`/`confirm` remains in the dashboard code (#93).
- Userscript internals importable under Node: a per-global in-memory `GM_*` fallback
  and a guarded DOM bootstrap, with 13 parity tests against `core/url.js` and
  `core/spread.js`, the in-panel 43/43 self-test, and a fresh-process check that
  an existing global is never replaced (#88).
- Userscript storage adapter (`adapters/userscript/storage.js`) with 23 tests:
  `core/storage.js` over `GM_getValue`/`GM_setValue`, a configurable key prefix,
  malformed values and a stored `null` preserved, envelopes without a defined
  value refused, and a one-way legacy-array migration that never rewrites or
  removes the legacy key and is idempotent (#91).
- Profile model and identity guard (`core/profiles.js`) with 24 tests: handle
  normalisation, validated profiles, a guard that blocks unknown or mismatched
  identity instead of guessing, and per-handle key scoping with no shared
  fallback (#94).
- Warm-up plan and guardrails (`core/warmup.js`) with 26 tests: per-day targets,
  an allowance capped by the profile limits, a risk level, manual check-off that
  flags over-cap activity, and a long-format CSV report (#95).
- Rate limits and the failure breaker (`core/ratelimit.js`) with 33 tests:
  safety-policy defaults, downward-only overrides with a confirmed-raise path,
  run/day/hard-ceiling checks, minimum spacing, cooldowns, and the breaker moved
  out of the warm-up module so it has one owner (#144).
- Structured audit log (`core/log.js`) with 24 tests: bounded entries with a
  sequence, level, type and JSON data; query by type, level and time window;
  deterministic serialize/parse round-trip; oldest entries dropped and counted
  (#147).
- Versioned selector registry (`core/selectors.js`) with 21 tests: grouped X
  selectors in one place, validated leaf overrides, and a presence probe over an
  injected root that names every missing selector and never throws. The probe
  reports presence only and does not claim the DOM is correct (#150).
- Profile book (`core/profiles.js`) with 25 more tests: an ordered, frozen
  collection with add, remove, select, lookup and active-profile helpers, plus a
  deterministic `{ version: 1 }` export and an all-or-nothing import that refuses
  a duplicate or invalid entry with its index. A stored book is read strictly,
  so a profile missing `status` is rejected rather than repaired to `active`
  (#94).
- Safe cleanup model (`core/cleanup.js`) with 27 tests: a proof-gated plan that
  blocks any item without a verified save, a dry-run default and an explicit
  confirmation for live actions, a resumable ledger that refuses to rewrite a
  settled item, removed/retained splits for dedupe safety, and audit entries
  shaped for `core/log.js` (#97).
- Composer and publish reliability model (`core/composer.js`) with 25 tests:
  insert only into an empty editor, treat an exact match as a no-op and abort on
  any other draft; verify content and report a duplicate separately; compare the
  picker's selected epoch with the intended one; a one-shot publish guard that
  locks after `submitted`/`unknown` and allows a retry only after
  `not-submitted`; and a preview that is the exact live payload. The shipped
  composer and picker are still unwired and unverified (#96).
- Profile book persistence (`adapters/userscript/profiles.js`) with 26 tests:
  the book is stored through `core/storage.js` and hydrated with the new strict
  `readProfileBook`, so a stored profile missing `status` is `corrupt` rather
  than silently `active`. A missing key is an empty book, a malformed value or
  export-shaped payload is preserved and refused, `expectedRevision` gives
  compare-and-set with `conflict`, and overwriting a corrupt record needs
  `allowOverwrite` (#94).
- Synthetic fixtures for availability, queue and harvest parsing, a shared
  fixture loader and 33 fixture-driven tests (#117).
- Userscript contract tests for the metadata block, update URLs, compilation and
  credential patterns (#101).
- GitHub Actions CI that runs `npm run verify` on every pull request (#101).
- Contributor kit: `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, issue and pull
  request templates, `CODEOWNERS`, `core/README.md` and `docs/WORK-LANES.md`
  (#108).
- Pinned contributor hub and public project board with `status:` and
  `platform:` labels (#109).
- MIT license (#113).
- `docs/TESTING.md` covering the test runner, fixtures and coverage limits
  (#117).
- `docs/FEATURE-INVENTORY.md` with shipped, experimental and planned
  capabilities (#105).
- Dashboard IA, safety policy, roadmap and project status documents (#100,
  #102).

### Changed

- Renamed the product to Queuebird; the userscript filename, `@namespace` and
  update URLs are intentionally unchanged (#102).
- Rebuilt the README around the new contribution model (#100, #108).
- Kept project status, lane handoffs and the feature inventory current as core
  modules landed (#111, #114, #116, #118).

## [0.13.1] - 2026-09-26

Baseline userscript release. No changelog was kept before this file; the
`Unreleased` section above records the work done after this version.
