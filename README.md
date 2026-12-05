# Queuebird

A Tampermonkey userscript that collects video links from X bookmarks and Likes,
resolves wrapper posts to the original status, keeps a per-account library, and
drives X's native scheduler.

> **Status: rebuild in progress, not at parity with the original brief.** The
> MV3 extension is the current target. The tested engine lives in `core/` (15
> modules, 673 Node tests) with userscript and extension adapters. The extension
> implements accounts, warm-up previews, a read-only Sources/Library harvest, a
> plan preview, one-at-a-time live publishing through X's scheduler, a cleanup
> preview, diagnostics and backup. It does **not** yet implement most of the
> original workflow: batch/session scheduling, next-N harvest with a resume
> checkpoint, unbookmark-during-harvest, multi-account general queue, captions,
> communities or analytics. The owner's original asks, recovered
> verbatim from the earlier Claude chat, are in
> [the original brief](docs/ORIGINAL-BRIEF.md); the gap sheet is
> [the requirements audit](docs/REQUIREMENTS-AUDIT.md). The single-file userscript
> is still shipped and auto-updates, but it carries the older monolith.

Formerly `x-bulk-scheduler`. The repository was renamed in M0; old GitHub URLs
redirect. The userscript filename is intentionally unchanged so installed copies
keep auto-updating.

## Start here

- [Owner corrections, 2026-12-05](docs/OWNER-CORRECTIONS-2026-12-05.md) — the
  nine decisions that now govern the build, each with what it supersedes.
- [Plain-language glossary](docs/GLOSSARY.md) — what harvest, queue, session,
  slot, plan, caption pool and the rest actually mean.
- [Rebuild plan](docs/REBUILD-PLAN.md) — 15 stages, risks and live-check
  procedures, with a realistic 24–32 week estimate.
- [Original brief, recovered](docs/ORIGINAL-BRIEF.md) — the owner's original
  asks in their own words, beside what exists today.
- [Requirements audit](docs/REQUIREMENTS-AUDIT.md) — the ask → build → verdict
  sheet, including the contradictions.
- [Guided tour](docs/tour/onboarding.html) — 13 screenshots with numbered
  callouts, open it in a browser.
- [Feature guide](docs/FEATURE-GUIDE.md) — every control, what it means and how
  to use it.
- [Project status](docs/PROJECT-STATUS.md) and
  [roadmap](docs/ROADMAP.md) — what is verified versus claimed.

## Safety

- Dry-run is the default. Nothing is posted, liked or removed until you make the
  relevant per-run live decision.
- Live scheduling was verified once on 2026-12-04: one real post, confirmed in
  X's scheduled list. The same run found a false "submitted once" report on a
  short-lead time; verify every live result in X before trusting it.
- The tool only runs while an X tab is open. It is assistive, not a bot farm.
- Account automation carries a real risk of limits or bans. See
  [safety policy](docs/SAFETY-POLICY.md).

## Install

### Chrome extension (primary)

The maintained surface is the MV3 extension in `extension/`. Load it unpacked:
open `chrome://extensions`, enable Developer mode, choose **Load unpacked** and
select the `extension/` folder. A zip is attached to each GitHub release for a
store-style upload.

It reads the open X tab read-only, stores a per-profile Library, and previews
accounts, warm-up, plan, publish, cleanup and diagnostics. Live scheduling is a
separate per-run opt-in in Publish: it inserts once, verifies the selected time
and clicks Schedule once, then locks. It scheduled one real post on 2026-12-04
that X's own scheduled list confirmed; that run also found a false-success case
on a short-lead time, which is still open. It never deletes anything.

### Firefox

A Firefox variant is generated from the same files by
`npm run package:extension` and attached to each release. Firefox MV3 does not
support `background.service_worker`, so the variant uses background scripts and
a gecko id. Load `dist/firefox-extension/` through
`about:debugging#/runtime/this-firefox` → **Load Temporary Add-on**, or run
`web-ext run --source-dir dist/firefox-extension`. It is unsigned, so it stays a
temporary add-on. Firefox 161 install, worker, storage and harvest are verified
by the optional check in `browser-smoke/firefox-runtime.cjs`.

### Userscript (legacy)

The original single-file userscript is still published and auto-updates from
`main`:

**[Install / update](src/x-bulk-scheduler.user.js)**

Tampermonkey will offer to install it and will auto-update from the same URL.
`main` is the auto-update source, so merging code affects installed users. New
work targets the extension; the userscript still carries the older monolith.

### Upgrading from X Bulk Scheduler

The script identity is `@name Queuebird` with the original `@namespace
x-bulk-scheduler`, so Tampermonkey updates in place. If it installs alongside the
old entry instead, remove the old entry once; the storage keys are unchanged.

## Development

```sh
npm run check        # syntax-check the userscript and extension scripts
npm test             # unit + contract tests
npm run build        # regenerate dist/, the extension package and the userscript
npm run build:check  # fail if the committed bundles, extension or userscript are stale
npm run package:extension  # write dist/queuebird-extension-<version>.zip
npm run verify       # all of the above, as CI runs them
```

No install step and no dependencies. CI runs `npm run verify` on every pull
request.

`src/x-bulk-scheduler.user.js` can be required under Node, so tests exercise the
shipped userscript rather than a copy; see
[`docs/TESTING.md`](docs/TESTING.md#userscript-parity).

### Core bundle and userscript artifact

`npm run build` writes two committed artifacts:

- `dist/queuebird-core.js`, a deterministic, dependency-free IIFE that exposes
  the pure `core/` modules as `QueuebirdCore`.
- `src/x-bulk-scheduler.user.js`, generated from
  `adapters/userscript/main.js` with the core bundle and the userscript adapter
  modules injected after the UserScript header. The path and update URL do not
  change, so installed copies keep auto-updating. Do not edit the artifact by
  hand; edit `adapters/userscript/main.js` and rebuild. `npm run build:check`
  fails when either artifact is stale.

### What is in `core/` today

`availability`, `storage`, `queue`, `plan`, `spread`, `url`, `sync`, `profiles`,
`warmup`, `ratelimit`, `log`, `selectors`, `cleanup` and `composer`. Each module
is self-contained, has no DOM, network, storage or clock access, and is
documented in [`core/README.md`](core/README.md) with its contract and reasons.
The adapters in `adapters/userscript/` and `extension/` are the only code that
touches the browser.

## Project

- [Feature inventory](docs/FEATURE-INVENTORY.md) - every shipped, experimental and planned capability
- [Project status](docs/PROJECT-STATUS.md) - what works, what is claimed, top risks
- [Roadmap](docs/ROADMAP.md) - phases M0-M7 and the module map
- [Dashboard IA](docs/DASHBOARD-IA.md) - workspaces and navigation
- [Safety policy](docs/SAFETY-POLICY.md) - automation boundaries
- [Legacy disposition map](docs/LEGACY-MAP.md) - where each pre-rewrite issue went
- [Legacy issue queue](docs/ISSUE-QUEUE.md) - historical record, frozen and not updated
- [Functionality test matrix](docs/FUNCTIONALITY-TESTS.md) - historical tests

Work is tracked on the **Queuebird** project board. New issues use
`type:` / `area:` / `prio:` / `status:` / `size:` labels and an M0-M7 milestone.

## Contributing

Queuebird is open to anyone. You do **not** need an application, an invitation
or an assignment. Pick an issue labelled `status: ready` or `good first issue`,
comment `/claim`, fork the repository and open a pull request. A maintainer
reviews every PR; `verify` must be green.

- [Contributing guide](CONTRIBUTING.md) - setup, branch names, tests, review rules
- [Parallel work lanes](docs/WORK-LANES.md) - who is working on what, and the handoff format
- [Core module contracts](core/README.md) - the pure modules we need next
- [Code of conduct](CODE_OF_CONDUCT.md)

New to the project? Start from the
[contributor hub](https://github.com/eleven-smg/queuebird/issues/109) or a
`status: ready` issue. The most self-contained open work is the dashboard shell
(**#93**) and the safe cleanup flows (**#97**); the extension (**#104**) needs a
manual browser check. #106 is paused until the `0.13.1-test.10` source is
available.

## License

Queuebird is released under the [MIT License](LICENSE). You may use, modify and
distribute it, including commercially, as long as the copyright notice and
permission notice are kept. The software is provided without warranty.
