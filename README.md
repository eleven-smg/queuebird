# Queuebird

A Tampermonkey userscript that collects video links from X bookmarks and Likes,
resolves wrapper posts to the original status, keeps a per-account library, and
drives X's native scheduler.

> **Status: in restructuring.** `main` still ships a single-file userscript, but
> the tested engine now lives in `core/` (15 modules, 627 Node tests) with
> userscript and MV3 adapters. An unpacked Chrome extension shell previews
> accounts, warm-up, plan, publish, cleanup, diagnostics and a read-only
> Sources/Library harvest; live X behaviour is still unverified. Read
> [project status](docs/PROJECT-STATUS.md) and [roadmap](docs/ROADMAP.md) before
> relying on it.

Formerly `x-bulk-scheduler`. The repository was renamed in M0; old GitHub URLs
redirect. The userscript filename is intentionally unchanged so installed copies
keep auto-updating.

## Safety

- Dry-run is the default. Nothing is posted, liked or removed until you switch
  the relevant mode to live.
- Earlier live tests of this source duplicated composer text and the schedule
  picker's selected instant is unverified. Do not use it for unattended posting.
- The tool only runs while an X tab is open. It is assistive, not a bot farm.
- Account automation carries a real risk of limits or bans. See
  [safety policy](docs/SAFETY-POLICY.md).

## Install / auto-update

Open the raw link in a browser with Tampermonkey installed:

**[Install / update](src/x-bulk-scheduler.user.js)**

Tampermonkey will offer to install it and will auto-update from the same URL.
`main` is the auto-update source, so merging code affects installed users.

### Extension shell (preview)

`extension/` is an unpacked Chrome MV3 dashboard. It is not in the Chrome Web
Store and it does not post anything: live mode stays disabled. To try it, load
`extension/` as an unpacked extension in Chrome and open the dashboard from the
toolbar action.

The shell can preview accounts from the stored profile book, a warm-up plan and
manual check-off, a publish payload, a pasted cleanup scan, a plan schedule and
a value-free diagnostics bundle. Sources can harvest the open X tab read-only
into a per-profile Library, and the Library can send unused, non-dead ids to
Plan. Firefox is not verified.

### Upgrading from X Bulk Scheduler

The script identity is `@name Queuebird` with the original `@namespace
x-bulk-scheduler`, so Tampermonkey updates in place. If it installs alongside the
old entry instead, remove the old entry once; the storage keys are unchanged.

## Development

```sh
npm run check        # syntax-check the userscript and extension scripts
npm test             # unit + contract tests
npm run build        # regenerate dist/ and the extension package
npm run build:check  # fail if the committed bundle or extension files are stale
npm run verify       # all of the above, as CI runs them
```

No install step and no dependencies. CI runs `npm run verify` on every pull
request.

`src/x-bulk-scheduler.user.js` can be required under Node, so tests exercise the
shipped userscript rather than a copy; see
[`docs/TESTING.md`](docs/TESTING.md#userscript-parity).

### Core bundle

`npm run build` writes `dist/queuebird-core.js`, a deterministic,
dependency-free IIFE that exposes the pure `core/` modules as `QueuebirdCore`.
The bundle is committed so the drift check works; do not edit it by hand. It is
the input for the userscript integration step, which still carries its own copy
of the engine until that lands.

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
