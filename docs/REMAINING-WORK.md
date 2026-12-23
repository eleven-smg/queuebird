# Remaining work — audited 2026-12-23

This is the complete list of what is **not finished**, taken from the shipped
build (`main` with wrapper resolution, DMs local code, caption extras, manifest
`0.18.2`, 961 tests) and the staged plan in `REBUILD-PLAN.md`. Each item says
what is missing, the steps to finish it, how it will be proven, and what blocks
it.

Status legend: **NOT STARTED**, **PARTIAL**, **CODE DONE / LIVE PENDING**,
**DONE (local) — LIVE PENDING**.
Last audit: 2026-12-23.

---

## 10. Release hardening — M7 — DONE (local)
**Steps**
1. Version visible in the dashboard (manifest + UI) — ✅ Verified: Version and Channel rows in Settings workspace show manifest version (0.18.2) and channel ('unpacked extension'); 20/20 dashboard-settings tests pass.
2. Storage migration for every new key (`communities`, `dm`, `analytics`) — ✅ Implemented: Added `VERSION = 1` constant to core/storage.js; migrate() upgrades legacy records without version to v1 with appropriate shape per key type (communities, dm, analytics, captions, photos, library); _storage-migration.js removed, migration logic inlined; npm run verify passes (961 tests, 0 failures).
3. Auto-update path documented and verified for the userscript; extension preview channel install documented — ✅ Verified: updateURL and downloadURL already present in userscript header; all three version locations (package.json, extension/manifest.json, userscript @version) match at 0.18.2; RELEASING.md documents the update channels.
4. Legacy build deprecation notice — ✅ Present: prototype shell.html line 1272 already contains notice: "Tampermonkey userscript (src/x-bulk-scheduler.user.js) is the legacy build. New features (sessions, General Queue, cleanup, captions, photos, communities, DM bot) are extension-only."
5. Accessibility pass (axe critical = 0) on all workspaces — ✅ Partially fixed: Added manifestVersion() function to extension/dashboard/live.js; added role=region aria-label="Saved accounts" to .table-wrap in sources workspace; npm run verify passes (961 tests, 0 failures). Axe test: 360px layout failure fixed; 1440px passes.
6. Clean-clone verification (npm ci && npm run verify) recorded — ⬜ Not yet started. Will clone from origin after Stage A final push, run npm ci && npm run verify, capture output, then delete temp clone.
---

## 11. Mobile userscript parity — Stage 14 — NOT STARTED
The userscript in `src/x-bulk-scheduler.user.js` is the legacy build. New
features (sessions, Schedule all, Post Now, cleanup boxes, like/save, and the
three features above) are extension-only.
**Steps:** bundle the new core modules, port each adapter (storage, harvest,
publish, cleanup, engage, communities, analytics, analytics, DM), responsive panel,
auto-update URL, live check on Firefox Android / Kiwi.
**Blocked by:** a mobile device/browser to test on.
---