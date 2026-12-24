# Live check — Release hardening (M7)

**Date:** 2026-12-24
**Build:** queuebird `0.18.2` (extension manifest + package + userscript metadata)
**Status:** LOCAL VERIFIED — one manual item live pending (Tampermonkey update prompt)

No live X contact was made for this check; the test account `@winniegoonx` is
suspended. All commands below ran locally on the committed build.

## Verdict table

| Item | Status | Evidence |
|---|---|---|
| Version visible in the dashboard (Settings) | **VERIFIED** in the built unpacked extension | `browser-smoke/extension.cjs` Settings test asserts `[data-settings="version"]` equals `chrome.runtime.getManifest().version` (`0.18.2`); fallback `manifestVersion()` in `extension/dashboard/live.js` reads the manifest when the worker ping has no version |
| Storage migration for the new profile keys | **VERIFIED** local | `core/migrations.js` (new, 34th core module) + `extension/src/router.js` READ migration; `tests/migrations.test.js` (8 tests) + 2 new `tests/extension-router.test.js` cases; full suite 978/978 |
| Auto-update path (userscript) | **VERIFIED static; manual prompt LIVE PENDING** | generated `src/x-bulk-scheduler.user.js` carries `@version 0.18.2`, `@updateURL` and `@downloadURL` = `https://raw.githubusercontent.com/eleven-smg/queuebird/main/src/x-bulk-scheduler.user.js`; `tests/release-hardening.test.js` checks the metadata; `.github/workflows/preview.yml` mirrors `main` to `preview`; `docs/RELEASING.md` documents stable/preview/pinned |
| Extension preview-channel install documented | **VERIFIED** documentation + workflow | `docs/RELEASING.md` §Extension preview channel (unpacked): clone/download `preview`, load `queuebird-preview/extension` unpacked, reload manually; GitHub CI **and** Preview channel runs both succeeded on head `d2378a9` (run 51591754106 / 51591754096, 2026-12-24) |
| Legacy build deprecation notice | **VERIFIED** in the built extension | Settings → About this build carries `data-legacy-notice`; `browser-smoke/extension.cjs` asserts the text in the built dashboard; `tests/release-hardening.test.js` asserts the generated `extension/dashboard/index.html` |
| Accessibility pass (axe critical/serious = 0) | **VERIFIED** local | `browser-smoke/accessibility.cjs`: 5/5 tests pass — axe WCAG A/AA audit over landing + all 10 workspaces at 360 px and 1440 px, no page overflow, keyboard rail reaches all ten workspaces, no native dialog helpers; `.table-wrap` regions made keyboard-focusable (`tabindex="0"`) |
| Clean-clone verification | **VERIFIED** | fresh clone of `origin/main` at `d2378a9` in a temp dir: `npm run verify` = 978 tests, 978 pass, 0 fail, 0 skipped with **zero installed packages** (`npm ci` is not applicable — the repo carries no lockfile by design; see the section below) |
| Real Tampermonkey update prompt | **LIVE PENDING** | needs a browser with a userscript manager; not exercised in this local harness |

## What changed

- `core/migrations.js`: pure `parseKey` + `migrateRecord(key, value)` for six
  profile-scoped families: `captions::<handle>`, `photos:<handle>`,
  `library:<handle>`, `communities:<handle>`, `dm:<handle>`,
  `analytics:<handle>`. Current `version: 1` records are returned unchanged;
  unversioned legacy records are upgraded by adding only missing containers
  and defaults (no item-content validation beyond container checks, and no
  invented `wrapperOf`). Wrong explicit version, non-plain objects and invalid
  required containers fail closed (`ok: false`, value `null`) and write
  nothing; unknown keys pass through untouched.
- `extension/src/router.js`: on a successful READ, runs `migrateRecord`; when
  `migrated: true`, returns the upgraded value and writes it back with
  `{ expectedRevision: result.revision }` (best-effort compare-and-swap). Tests
  cover first read revision `1 -> 2`, second read unchanged, current records
  untouched, and corrupt records left alone.
- `extension/dashboard/live.js`: single `manifestVersion()` helper; Settings
  Version falls back to it when the ping version is `unknown`/`-`. Duplicate
  helper from the earlier interrupted work was removed.
- `docs/prototype/shell.html` → generated `extension/dashboard/index.html`:
  Settings About this build legacy notice wording is plain text (no markdown
  backticks, no unbuilt feature claims); every `.table-wrap` is keyboard
  focusable (`tabindex="0"`), so the 360 px axe audit passes.
- `tests/release-hardening.test.js` (new, 4 tests): userscript stable update
  URLs/version/manifest match, Preview channel workflow mirror rule, generated
  dashboard contains version/channel rows and legacy notice, prototype shell has
  no absolute `http(s)://` text.
- `extension/dashboard/dm-model.js`, `analytics-model.js`,
  `communities-model.js`: readState refuses an explicit version other than 1
  (3 new tests); together with library, caption and photo-pool this makes the
  explicit-wrong-version fail-closed rule real in the dashboard models too.
- `docs/RELEASING.md`: adds extension preview-channel unpacked install and the
  stable zip path; notes the actual Tampermonkey prompt remains live pending.
- `core/README.md`: documents `core/migrations.js`.

## Commands and results

```
npm run verify
# check green; tests 978; pass 978; fail 0; skipped 0; build:check green

node --test browser-smoke/accessibility.cjs
# tests 5; pass 5; fail 0; skipped 0

node --test browser-smoke/extension.cjs
# tests 15; pass 15; fail 0; skipped 0
```

## Clean-clone verification

Ran 2026-12-24 against the pushed head `d2378a9`:

```
git clone --single-branch --branch main https://github.com/eleven-smg/queuebird.git <temp>
# cloned at d2378a9 "Release hardening (M7): read-time storage migrations, ..."

npm run verify
# check green
# tests 978; suites 0; pass 978; fail 0; cancelled 0; skipped 0; todo 0
# build:check green
```

**`npm ci` is not applicable here, and that is by design.** The repository has
no `package-lock.json`: the project has zero runtime dependencies (`.gitignore`
states "Dependencies are installed on demand; the project has no runtime deps"),
and CI itself never installs anything — it runs `npm run check`, `npm test` and
`npm run build:check` directly. The clone above therefore ran `npm run verify`
with an empty `node_modules`, which is a stronger clean-clone proof than
`npm ci && npm run verify` would have been: the whole suite passes from a bare
clone with no installed packages at all.

The optional Playwright browser-smoke suites (`browser-smoke/*.cjs`) are not
part of `npm run verify` and need `npm i --no-save playwright` plus a browser;
they were run in the working tree above (5/5 and 15/15).

## Live checklist (when a userscript manager is available; no X contact needed)

1. In Tampermonkey, install or update from the stable raw URL; verify the
   manager offers `0.18.2` and the script header shows the same version.
2. Install the `preview` branch copy separately and verify the manager sees a
   distinct script/update source; do not point stable users at it.
3. In Chrome, load the extension from `preview` unpacked, open Settings, and
   confirm Version reads `0.18.2` and the legacy build notice is visible under
   About this build.

## Known limits

- A wrong explicit version record is left untouched by the migration layer and
  is refused by the owning model (caption, library, photo pool, DM); this is
  fail-closed, not an automatic downgrade of a newer format.
- Unversioned legacy upgrade checks containers only; invalid items remain for
  the model to refuse.
- The extension is unpacked and does not auto-update; only the userscript has
  `@updateURL`/`@downloadURL`.
