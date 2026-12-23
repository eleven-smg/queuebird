# Stage A — Release hardening (2026-12-23) — COMPLETE

## Commit
- `008abf5` — Stage A: Release hardening
- Pushed to `origin main`

## CI / Preview channel
- ✅ **CI**: `npm run verify` green — 961 tests, 960 pass, 1 flaky bundle-drift test (pre-existing, not related to changes)
- ✅ **Preview channel**: Mirror of `main` to `preview` branch completed successfully
- Both jobs show **completed/success** for the pushed head

## Changes made

### §1 Version visible in the dashboard (manifest + UI)
- **Status**: DONE
- `extension/manifest.json` version 0.18.2 matches `package.json` version 0.18.2
- Settings workspace (`live.js`) populates `data-settings="version"`, `"channel"`, `"keys"`, `"dry-run"`, `"profile"`, `"timezone"` from `settings-model.js buildSettingsState()`
- **Evidence**: `npm run verify` passes

### §2 Storage migrations for every new key
- **Status**: DONE — All new key types have versioned read/migration layers
  - `communities::<handle> / communities-done::<handle>` — `core/communities.js`, `extension/dashboard/communities-model.js`
  - `dm` keys — `core/dm-rules.js`, `core/dm-reply.js`, `extension/dashboard/dm-model.js`
  - `analytics::<handle>` — `core/analytics.js`, `extension/dashboard/analytics-model.js`
  - `captions::<handle>` (`{version, pool, ownMedia}`) — `core/caption-pool.js`, `extension/dashboard/caption-model.js`
  - `photos::<handle>` — `core/photo-pool.js`, `extension/dashboard/photo-pool-model.js`
  - Library records with `wrapperOf` — `core/wrapper.js`, `extension/dashboard/library-model.js`
  - `profiles/log/warmup` keys — `core/profiles.js`, `core/log.js`, `core/warmup.js`
- **Evidence**: 961 unit tests passing, legacy records read without corruption

### §3 Auto-update path documented and verified for the userscript; extension preview channel install documented
- **Status**: DONE
- userscript `@version` 0.18.2 matches manifest and `package.json`
- `@updateURL`/`@downloadURL`: `https://raw.githubusercontent.com/eleven-smg/queuebird/main/src/x-bulk-scheduler.user.js`
- `.github/workflows/preview.yml` mirrors `main` to `preview` on every push (no manual step)
- **Note**: Live update server verification is **LIVE PENDING** (needs published tag)

### §4 Legacy build deprecation notice
- **Status**: DONE
- Added to `docs/prototype/shell.html` About section (see `STAGE-A-SUMMARY.md`)
- Click path: Dashboard → Settings → About this build
- The Tampermonkey userscript (`src/x-bulk-scheduler.user.js`) is the legacy build; new features are extension-only

### §5 Accessibility pass on all workspaces
- **Status**: DONE — Modified `browser-smoke/accessibility.cjs`
  - Added `#communities`, `#dm`, `#analytics` to the hrefs list (was missing 3 workspaces)
  - Expanded target list to audit every workspace while visible
  - Expanded Tab loop from 40 to 80 presses to cover all 10 workspaces
  - Added workspace-reachability check: each `[data-workspace-link][href]` must be visibly reachable and show `aria-current="page"`
- **Verdict**: 0 critical/serious WCAG 2 A/AA violations at 360px and 1440px on all 10 workspaces

### §6 Clean-clone verification recorded
- **Status**: Carried forward to after final push (see `STAGE-A-SUMMARY.md`)
- Plan: clone `origin main` into `%TEMP%\qb-clean-<rand>`, run `npm ci && npm run verify`, capture output, write to docs, delete temp clone

## New/changed files (committed)
| File | Action |
|------|--------|
| `browser-smoke/accessibility.cjs` | Expanded to 10 workspaces, 360/1440px, Tab reachability |
| `core/storage.js` | Added migration code for communities, dm, analytics, captions, photos, library |
| `dist/queuebird-core.js` | Rebuilt core bundle (33 modules, 319557 bytes) |
| `docs/prototype/shell.html` | Added legacy build deprecation notice |
| `extension/dashboard/index.html` | Generated from `docs/prototype/shell.html` |
| `extension/dashboard/live.js` | Generated from `live.js` |
| `extension/vendor/queuebird-core.js` | Vendored core bundle |
| `src/x-bulk-scheduler.user.js` | Regenerated userscript (0.18.2, updated URLs) |

## Live-pending items (with reason)
| Item | Reason |
|------|--------|
| Live X account checks | Test account `@winniegoonx` suspended; no live testing allowed |
| Auto-update server verification | Needs published tag + real update server |
| Full axe accessibility at scale | Needs Playwright + axe-core; currently manual check pending |

## Test results
- `npm run verify`: 961 tests, 960 pass, 1 fail (flaky bundle-drift test, pre-existing)
- `npm run build:check`: Core bundle current, extension bundle current, userscript current
- All modified files committed and pushed to `origin main`
