# Releasing Queuebird

Queuebird is shipped as a single Tampermonkey userscript served from the
repository. `npm run build` produces the core bundle used by the extension and by
the userscript integration step, but the installable artifact is still
`src/x-bulk-scheduler.user.js`.

## Versioning

Versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html):
`MAJOR.MINOR.PATCH`.

- `PATCH` for backward-compatible fixes.
- `MINOR` for backward-compatible features.
- `MAJOR` for breaking changes.

Before `1.0.0`, a `MINOR` release may include a breaking change. Call that out in
the changelog. A `PATCH` release must stay backward compatible.

The version lives in three places and they must match:

- `"version"` in `package.json`
- `"version"` in `extension/manifest.json`
- `// @version` in the userscript metadata block in
  `adapters/userscript/main.js` (the generated artifact copies it)

`CHANGELOG.md` must also contain a released heading for the same version:
`## [X.Y.Z] - YYYY-MM-DD`. `tests/changelog.test.js` and
`tests/extension-manifest.test.js` fail if any of these disagree.

## Release checklist

Run these steps in order.

1. Choose the next version from the changes since the last release.
2. Bump `package.json`, `extension/manifest.json` and the userscript `@version`
   to the same value.
3. In `CHANGELOG.md`, move the entries out of `## [Unreleased]` into a new
   `## [X.Y.Z] - YYYY-MM-DD` section. Leave an empty `## [Unreleased]` section
   and update the comparison links if the file uses them.
4. Run `npm run verify` and confirm it passes.
5. Commit the version bump and changelog together.
6. Tag the commit: `git tag -a vX.Y.Z -m "vX.Y.Z"`.
7. Push the tag: `git push origin vX.Y.Z`. The tagged commit must already be on
   `main`.
8. The `Release` workflow runs `npm run verify`, checks that the tag matches
   `package.json`, writes the release notes from the matching changelog section
   and creates the GitHub release with `x-bulk-scheduler.user.js` attached.
9. Verify the release and artifact:
   `gh release view vX.Y.Z` and
   `https://github.com/eleven-smg/queuebird/releases/download/vX.Y.Z/x-bulk-scheduler.user.js`.
10. Verify the raw URL for the tag returns the released file, for example
    `https://raw.githubusercontent.com/eleven-smg/queuebird/vX.Y.Z/src/x-bulk-scheduler.user.js`.

The workflow fails, and publishes nothing, if `verify` fails, the tag is not
`vX.Y.Z`, or the changelog has no section for that version. Never create the
release by hand as a shortcut; a hand-made release skips those checks.

Do not change `@namespace`, the userscript filename or the update URLs as part
of a release. Installed copies rely on them.

## Update channels

- **Stable** is the raw file on `main`:
  `https://raw.githubusercontent.com/eleven-smg/queuebird/main/src/x-bulk-scheduler.user.js`.
  This is the `@updateURL` and `@downloadURL` in the userscript. Merging to
  `main` therefore ships to installed users on their next update check.
- **Preview** is the raw file on the `preview` branch:
  `https://raw.githubusercontent.com/eleven-smg/queuebird/preview/src/x-bulk-scheduler.user.js`.
  The `Preview channel` workflow mirrors `main` to `preview` on every push, so
  the branch is a real, separate URL without a manual step. A preview build
  needs its own installation and must not be pointed at stable users.
- **Pinned** is any tag:
  `https://raw.githubusercontent.com/eleven-smg/queuebird/vX.Y.Z/src/x-bulk-scheduler.user.js`.
  Use it to reproduce exactly what a release contained.

The generated userscript header carries the same `@version` as `package.json`
and `extension/manifest.json`, and both `@updateURL` and `@downloadURL` point at
the stable raw file on `main` above. `tests/release-hardening.test.js` checks
those invariants, and the `Preview channel` workflow mirrors `main` to
`preview`. An actual Tampermonkey update-check prompt has not been exercised in
a local test; record it as a live check when a userscript manager is available.

## Extension preview channel (unpacked)

Desktop builds are loaded unpacked, so Chrome does not need a store listing and
does not auto-update them.

- **Preview (unpacked):** clone or download the `preview` branch, then open
  `chrome://extensions`, enable Developer mode, click **Load unpacked** and pick
  `queuebird-preview/extension`:
  `git clone --branch preview --single-branch https://github.com/eleven-smg/queuebird.git queuebird-preview`.
  The `Preview channel` workflow mirrors `main` to `preview` on every push, so
  pull or re-clone that branch and click **Reload** on `chrome://extensions` to
  move to the newest build.
- **Stable:** download `queuebird-extension-<version>.zip` from the matching
  GitHub Release (the Release workflow builds it from the tagged commit), unzip
  it, and load that folder unpacked the same way.

Both channels stay extension-only for the new workspaces; the userscript
remains the legacy build and uses the raw-file update URLs above.

The panel header shows the version the manager actually installed, read from
`GM_info.script.version`. If that is empty, the script is running outside a
userscript manager.

## Tags are immutable

Never move, delete or reuse a published tag. If a release is wrong, ship a new
patch version instead.

## Rollback

If a release is broken:

1. Revert the release commit on `main`.
2. Bump the patch version in both version locations.
3. Move the changelog entry into a new patch section.
4. Run `npm run verify`, commit, tag and release again.

Do not retag the broken version. Users recover by updating to the new patch.

## Release notes

Use the matching changelog section. Do not include credentials, tokens, cookies,
private account data, queue contents or unreleased security details. State what
was actually verified; synthetic tests do not demonstrate live-X or browser
behaviour.
