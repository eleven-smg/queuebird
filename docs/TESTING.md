# Testing Queuebird

Queuebird's test suite is plain Node.js. There is no install step and no
dependency: Node.js 20 or newer is all you need.

```sh
node --version   # v20 or newer
npm test         # runs node --test
npm run verify   # syntax check plus the full test suite
```

`npm test` runs the Node test runner over the repository. `npm run verify` also
runs `npm run check` against `src/x-bulk-scheduler.user.js`.

Run a single test file directly:

```sh
node --test tests/fixtures.test.js
node --test tests/availability.test.js
```

On Node 24, prefer `node --test` or `npm test`; passing a directory such as
`node --test tests/` is broken there.

## Fixtures

Fixtures live in `tests/fixtures/`. They are synthetic: no real posts, accounts,
cookies or tokens.

- `availability.json` is an array of
  `{ "name": string, "observation": object | null, "expected": string }` cases
  for `core/availability.js`. `expected` is `available`, `unavailable` or
  `unknown`.
- `queue.json` is `{ "dedupe": [...], "merge": [...] }` for `core/queue.js`.
  - Dedupe cases are `{ "name", "items", "expected" }`, where `expected` is a
    list of status IDs.
  - Merge cases are `{ "name", "local", "remote", "expected" }`, where
    `expected` is `{ "items": [...], "conflicts": [...] }`. Items are compared
    by `item.statusId ?? null` and conflicts by `conflict.reason`.
- `harvest.html` is a static profile-timeline page for checking status-link
  harvesting. It contains duplicate links, a quoted link and decoy links, but no
  scripts or external assets.

`tests/helpers/fixtures.js` exposes `fixturesDir`, `fixturePath(name)`,
`readFixture(name)` and `loadJsonFixture(name)`.

## Adding a case

1. Add an object to the relevant JSON array in `tests/fixtures/`.
2. Give it a short, unique `name`.
3. Set the input and the expected result from the module contract in
   `core/README.md`.
4. Run `npm test` (or the one fixture file) and confirm the new case passes.

If a fixture disagrees with a merged module, stop and decide which one is wrong.
The fixture encodes the contract in `core/README.md`, so a disagreement usually
means either the fixture is wrong or the module has a bug. Fix the correct side
and report the decision in the pull request; never weaken a test to make it pass.

## Build artifact

`npm run build` writes `dist/queuebird-core.js`; `npm run build:check` fails if
the committed bundle is stale. `tests/build.test.js` verifies determinism, that
every core module is included, and that the bundle loads in a VM.

The same build copies the dashboard from `docs/prototype/` into
`extension/dashboard/` and the core bundle into `extension/vendor/`.
`tests/extension-build.test.js` fails when those copies drift, when a script the
page loads is missing, or when the page gains remote code.

## Userscript parity

`src/x-bulk-scheduler.user.js` is requireable under Node. It installs an
in-memory `GM_getValue`/`GM_setValue` fallback only when those globals are
missing, and it skips the DOM bootstrap when `document` is absent, so a test can
load the shipped code and call its exported internals.

```sh
node --test tests/userscript-parity.test.js
```

That file checks the in-panel self-test (51/51), the export surface, status-URL
parsing and author extraction against `core/url.js`, the Mix Pics rule, and the
shuffle passes against `core/spread.js`. Two of the cases run in a fresh Node
process to confirm the fallback is installed when `GM_*` is absent and that an
existing global is never replaced. The shufflers use different random sources,
so parity means the same contract (a permutation, the same grouping rule), not
the same order.

In a browser the fallback branch never runs: Tampermonkey provides the granted
functions, and the DOM bootstrap runs as before. Requiring the file with no
manager and no DOM gives in-memory storage only, which is what the tests want.

## Userscript storage adapter

`adapters/userscript/storage.js` connects `core/storage.js` to
`GM_getValue`/`GM_setValue`. It is tested with a `Map` standing in for GM:

```sh
node --test tests/userscript-adapter.test.js
```

The suite covers key namespacing, JSON encoding, malformed values preserved for
the core store to report, a throwing GM read surfacing as `adapter-error`, and
the legacy-array migration: it writes revision 1 once, never rewrites or removes
the legacy key, refuses unreadable values, and does nothing on a second call.
It is wired into the shipped script through `pool.js`; see
`adapters/userscript/README.md`.

## Userscript DOM and schedule helpers

`tests/userscript-dom.test.js` covers the harvest/scan helpers in
`adapters/userscript/dom.js` with a fake root: selector derivation from
`core/selectors.js`, the documented harvest override, status ids, media, wrapper
resolution, account detection and the dry-run delete classifier.
`tests/userscript-schedule.test.js` pins the day/session/slot arithmetic,
including the steady-drip mode and the day/daily caps. Both are part of the
default `npm test`.

## Optional browser smoke tests

Five optional suites run against a real Chromium. None contacts X. The default
`npm test` and `npm run verify` do not require Playwright or a browser; every
suite skips when its tools are missing.

`browser-smoke/smoke.cjs` exercises the local harvest fixture with `core/url.js`
and checks navigation in the static dashboard prototype.

`browser-smoke/extension.cjs` loads `extension/` unpacked with
`--load-extension`, waits for the MV3 service worker, opens the generated
dashboard and checks that:

- the shell renders, all seven workspaces exist and hash navigation works;
- the page reaches the worker (`data-queuebird-connected="yes"`);
- the status line leaves "Loading storage" on its own once the storage mirror
  hydrates, without a reload or a storage change;
- the Accounts workspace renders a seeded profile book, switches the active
  profile, adds a profile and keeps the selection, edits the active profile's
  timezone and daily limits, refuses a bad zone without touching the stored
  record, and leaves other profiles alone, with no console errors;
- the Accounts workspace imports a pasted profile export, selects the imported
  profile and refuses a duplicate handle without writing;
- the Guardrails panel lists the effective policy, denies a day-cap and a
  spacing violation, allows an action with remaining allowance, and opens the
  breaker at the failure threshold;
- the Warm-up plan editor renders the stored plan, saves a replacement through
  the worker while keeping recorded usage, exports a CSV named after the
  active profile, and records one post and one follow by hand, updating the
  remaining allowance;
- a fresh install can add its first profile and save its first plan, with the
  missing records treated as empty rather than unreadable;
- the Publish workspace builds a preview from the form, resolves the wall clock
  in the profile timezone, marks an edited preview stale, names a bad link,
  clears the card, and checks the detected handle against the active profile;
- the Cleanup workspace previews a pasted scan, counts actionable and blocked
  items, names an unverified save, rejects a malformed line with its number and
  clears the card;
- the Plan workspace builds a schedule from pasted status ids and timing, skips
  an unavailable post, follows the profile zone, applies a seeded spread order
  when asked, marks an edited preview stale and rejects a malformed line with
  its number;
- the Library renders a seeded collection with real availability badges, filters
  it without changing stored data, marks an item used and removes one through
  the worker, offers only unused non-dead ids to Plan, and clears after a
  two-step confirmation;
- the Settings workspace shows the manifest version, locked dry-run, active
  profile and key count, then downloads a diagnostics bundle whose key list has
  no stored values and whose log summary carries counts but no messages;
- the Settings workspace shows a seeded activity entry, clears it, and the
  stored log keeps its sequence with no entries;
- the Settings workspace downloads a backup with the stored values, restores it,
  and refuses an empty backup without writing;
- the console and page report no errors.

`browser-smoke/accessibility.cjs` is the recorded check for the #93 shell
criteria that can be automated. It loads the generated dashboard from `file://`
at 360 px and 1440 px and checks that:

- axe-core reports no critical or serious WCAG 2 A/AA violations;
- there is no horizontal overflow at either width;
- the rail fits on screen and reaches all seven workspaces;
- every workspace is reachable with Tab only and Enter moves focus to the
  workspace heading;
- the dashboard code contains no `prompt`, `alert` or `confirm` call.

`browser-smoke/userscript-panel.cjs` loads the shipped
`src/x-bulk-scheduler.user.js` into Chromium with the `GM_*` surface a manager
provides and checks that the panel builds, the header shows the version the
manager reports (`GM_info.script.version`) rather than a hardcoded copy, and the
panel stays inside a 390 px viewport. It is a host-page harness, not
Tampermonkey, and it performs no X request or account action.

`browser-smoke/publish-fixture.cjs` loads the unpacked extension, serves a
minimal `x.com` page through Playwright routing, and drives the guarded live
publish path dashboard -> worker -> content script. It checks one insertion and
one submit, the picker day/time/chip verification, the second-attempt lock, a
foreign-draft abort, a content-script identity refusal, a missing confirmation
and a dry run that leaves the composer alone. The fixture follows the 2026-12-01
DOM contract but is not live X; the live acceptance run is #191.

`browser-smoke/dashboard.cjs` loads the generated dashboard from `file://`
without an extension context and checks the local, no-network controls of the
current rebuild stage: the Sources harvest inputs (`Posts this run` default 50,
`Scroll for more` and `Continue after saved posts` ticked), and the Plan
**Shuffle ids** button — it reorders the ids exactly as
`plan-model.shuffleLines` computes for the seed in the Timing panel, reports the
seed in the note, refuses a malformed list with its line number without
changing the text box, and asks for at least two ids.

Install Playwright and axe-core locally without changing the project manifest or
lockfile, then install Chromium and run the suites explicitly:

```sh
npm install --no-save --no-package-lock playwright axe-core
npx playwright install chromium
node --test browser-smoke/smoke.cjs
node --test browser-smoke/extension.cjs
node --test browser-smoke/publish-fixture.cjs
node --test browser-smoke/accessibility.cjs
node --test browser-smoke/userscript-panel.cjs
node --test browser-smoke/dashboard.cjs
```

Alternatively, point `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` at a compatible local
Chromium executable instead of installing Playwright's browser. The tests block
non-file requests, use synthetic data and perform no account actions. A passing
smoke test is not evidence of live X, Tampermonkey or deployed behaviour.

The extension suite needs a Chromium build that can load extensions and run the
MV3 service worker in headless mode. If the browser cannot, the test skips with
the reason instead of failing. It has been run successfully against Chromium
1255 (Chrome Headless Shell 159) on Windows; that is the only configuration
verified. Firefox and store packaging are not covered.

An automated axe pass is not an accessibility audit: it cannot judge reading
order, wording or whether a flow makes sense. It only proves the rules axe can
evaluate did not fire.

## Test content rules (live posts and DMs)

Live checks run on the owner's real accounts, so anything the scheduler
publishes is public and permanent. Owner instruction, 2026-12-20, after a test
post read as suspicious:

- **Write a normal post.** Plain, boring, plausible content that fits the
  account. No "test", "check", "bot", "scheduler", "automation", "ban", jokes
  about detection, or anything that looks odd to a person scrolling past.
- **Never invent a strange caption for convenience.** If the check needs
  unusual text, **ask the owner first** and wait for the wording.
- Prefer a neutral one-liner or an existing Library item whose text is already
  ordinary.
- Record the exact text used in the live-check doc, so the public trail is
  auditable.
- The same rule applies to DM replies: short, polite, normal, and identified as
  automated where the feature requires it.

## What these tests do not cover

- Live X behaviour, rate limits or account-visible content.
- The userscript runtime under Tampermonkey. The parity suite imports the
  shipped source, but no manager, DOM or live page is involved.
- The installed MV3 extension; the extension tests use a fake `chrome.storage`.
- Credentials, cookies, tokens or any real account data.

Passing tests never prove live-X behaviour. They only prove that the pure
modules match their documented contracts for synthetic inputs.
