# Queuebird extension adapter

The MV3 desktop shell is the primary maintained target. Phase 1 shipped the
manifest and storage adapter, phase 2 the worker, message bus and dashboard,
phase 3 the content-script launcher, and phase 4 the read-only harvest and
Library. Chrome loads it unpacked and Firefox loads the generated variant as a
temporary add-on; both are exercised by the optional browser checks (#104).

## What is here

```
extension/
  manifest.json            MV3 manifest
  src/storage-adapter.js   synchronous mirror over chrome.storage.local
  src/messages.js          message protocol and validation
  src/router.js            pure request router used by the worker
  src/dashboard-model.js   pure status view model
  src/launcher.js          the single control added to an X page
  src/content.js           content-script mount, re-mount and read-only harvest
  src/worker.js            service worker: chrome APIs only
  dashboard/live.js        hand-written page glue
  dashboard/library-model.js  harvest → library composition and filters
  dashboard/index.html     generated from docs/prototype/shell.html
  dashboard/shell.css      generated from docs/prototype/shell.css
  dashboard/shell.js       generated from docs/prototype/shell.js
  vendor/queuebird-core.js generated from dist/queuebird-core.js
```

The four generated files are committed so the folder loads unpacked without a
build. `npm run build` regenerates them and `npm run build:check` fails when
they are stale.

## Permissions

| Permission | Why it is needed | When it is used |
|---|---|---|
| `storage` | Queue, settings and plan envelopes live in `chrome.storage.local`, namespaced with `qb:` | Now |
| `https://x.com/*`, `https://twitter.com/*` | The dashboard reads the harvest page and drives the native scheduler | Content script, later slice |

Nothing else is requested: no `tabs`, no `scripting`, no `webRequest`, no
`cookies`, no `identity`, no remote code. `alarms` is deliberately absent until
the scheduler worker exists; an unused permission is not worth asking for. The
generated Firefox variant keeps the same permissions and only swaps the
background shape.

## Storage adapter

`core/storage.js` expects a **synchronous** adapter, but `chrome.storage` is
asynchronous. `extension/src/storage-adapter.js` bridges the two:

```js
const adapter = createStorageAdapter({
  storage: chrome.storage.local,
  area: 'local',
  prefix: 'qb:',
  onError: ({ op, key, error }) => console.warn(op, key, error),
});

await adapter.hydrate();   // mirror one area into memory
adapter.startWatching();   // mirror chrome.storage.onChanged
const store = QueuebirdCore.storage.createStore(adapter);
```

- Every persisted key is prefixed (`qb:` by default), so unrelated extension
  storage is never read or rewritten.
- `get` and `set` are synchronous against an in-memory mirror; `set` also
  writes through and `flush()` reports whether persistence succeeded.
- A failed write rolls the mirror back unless a newer write replaced it.
- `chrome.storage.onChanged` updates the mirror and notifies subscribers with
  the prefix stripped. An echo of a local write is not delivered twice.
- Malformed records are mirrored untouched so `core/storage.js` can report
  them; the adapter never repairs or drops data.
- No DOM, no network, no credentials, no clock, no randomness. The storage area
  is injected, so the adapter runs under Node with a fake.

## Message bus

The worker owns `chrome.*`; `router.js` owns every decision, so it is tested
under Node.

| Type | Payload | Response |
|---|---|---|
| `queuebird:ping` | none | `{ ok, type: 'queuebird:pong', version, hydrated }` |
| `queuebird:list` | none | `{ ok, keys }` |
| `queuebird:read` | `key` | `{ ok, value, revision, reason }` |
| `queuebird:write` | `key`, `value`, optional `expectedRevision` | `{ ok, revision, reason }` |
| `queuebird:open` | none | `{ ok, action: 'open-dashboard' }` |
| `queuebird:harvest` | optional bounded `limit` | `{ ok, observations, stats, selectorVersion, reason }` |

- Unknown types, non-object messages, empty keys, `undefined` values and
  non-integer `expectedRevision` are rejected with a reason, never a throw.
- `read`, `write` and `list` return `not-hydrated` until the mirror is loaded.
  A ping always answers and reports `hydrated`. `open` is answered even while
  hydration is running.
- The worker ignores messages from a sender whose extension id is not its own.

## Content script

`content.js` runs on x.com and twitter.com and adds exactly one control: a
fixed "Queuebird" button in the bottom-right corner.

- It is a real `<button>` with an `aria-label`, so Enter and Space work without
  extra handlers. It has no access to the queue, the composer or the account.
- Clicking sends `queuebird:open`; the worker opens the dashboard tab.
- It also answers one `queuebird:harvest` message with `core/harvest.js` over
  the rendered articles, using the `harvest` group from `core/selectors.js`.
  That is read-only: it reads hrefs, text and media presence, and never clicks,
  likes, follows or types.
- X is a single-page app, so a `MutationObserver` re-mounts the button if the
  page replaces it, and `mountLauncher` never stacks a second copy.
- No stylesheet is injected; the button is styled through inline properties, so
  the page CSP is not involved.

## Dashboard

Clicking the toolbar action opens `dashboard/index.html`. The page is generated
from the static prototype so there is one design source:

- Title and brand note are replaced; the seven workspaces, keyboard navigation
  and hash routing are the prototype's.
- `live.js` asks the worker for a status snapshot and writes the queue count,
  next slot and a live status line. An unreachable worker shows "Worker
  unavailable"; nothing is invented. The worker hydrates its storage mirror
  asynchronously, so while connected but not yet hydrated the page retries a
  bounded number of times (20 x 250 ms) instead of sitting on "Loading storage"
  forever.
- Account shows "not connected" and dry-run shows "on" until identity and
  settings exist.

## Packaging

`npm run package:extension` writes two zips, each with `manifest.json` at the
root and only the runtime folders (`dashboard/`, `src/`, `vendor/`):

- `dist/queuebird-extension-<version>.zip` for Chrome.
- `dist/queuebird-extension-firefox-<version>.zip` for Firefox, generated from
  the same files with `background.scripts` instead of a service worker, the
  gecko id and a `strict_min_version` of 128. Firefox MV3 does not support
  `background.service_worker` and requires an explicit extension id.
- `dist/firefox-extension/` holds the unpacked Firefox variant.

The release workflow builds both and attaches them to the GitHub release next to
the userscript.

Chrome loads `extension/` directly with **Load unpacked**; a store upload takes
the Chrome zip. Firefox loads `dist/firefox-extension/` through
`about:debugging#/runtime/this-firefox` → **Load Temporary Add-on**, or through
`web-ext run`. The Firefox build is unsigned, so it is a temporary add-on until
it is signed for distribution. The zips and the unpacked variant are build
artifacts and are not committed.

## Running the tests

```sh
node --test tests/extension-storage.test.js
node --test tests/extension-messages.test.js
node --test tests/extension-router.test.js
node --test tests/extension-launcher.test.js
node --test tests/extension-dashboard-model.test.js
node --test tests/extension-manifest.test.js
node --test tests/extension-build.test.js
```

All seven files are part of the default `npm test` run.

## Not verified yet

- The content-script launcher and harvest on a real X page; the dashboard is
  tested with a seeded library and a DOM fixture, not live X.
- Firefox without WebDriver's privileged-context restriction: the dashboard DOM
  is exercised in Chromium, while Firefox is verified through the worker,
  storage and harvest paths.
- Store submission, a real user profile and anything account-visible.

Firefox was checked against a real temporary add-on in Firefox 161 and its
manifest passes `web-ext lint`; see below. This README does not claim more.

## Browser check (Chromium)

`browser-smoke/extension.cjs` is an optional Playwright suite that loads this
folder unpacked, waits for the service worker, opens the dashboard and asserts
the shell, navigation, worker connection, hydration retry and a clean console.
Run it with:

```sh
npm install --no-save --no-package-lock playwright
npx playwright install chromium
node --test browser-smoke/extension.cjs
```

It passes on Chromium 1255 (Chrome Headless Shell 159) on Windows. The suite
skips rather than fails when the browser cannot load extensions.

## Browser check (Firefox)

`browser-smoke/firefox-runtime.cjs` installs the packaged Firefox variant as a
temporary add-on in real Firefox, opens the local harvest fixture, checks that
the launcher mounts, clicks it to prove the background scripts open the
dashboard, and then asks the worker for a ping, a storage write/read/list and a
harvest. It skips when Firefox, geckodriver or selenium-webdriver is missing.

```sh
npm run package:extension
npm install --no-save --no-package-lock --prefix %TEMP%\qb-ff-test geckodriver selenium-webdriver
node browser-smoke/firefox-runtime.cjs
```

Verified on Firefox 161 with geckodriver 0.36.0 on Windows: the add-on installs,
the launcher mounts once, the worker opens
`moz-extension://<id>/dashboard/index.html`, ping reports hydration and the
package version, storage write/read/list round-trips, and the harvest returns 3
observations with selector version `2026-12-01.1`.

WebDriver cannot script `moz-extension:` pages because Firefox loads them in a
privileged context, so the check uses a test-only content-script bridge in a
temporary copy of the variant. The shipped manifest has no bridge and keeps its
x.com-only matches. The dashboard DOM itself is covered by the Chromium suite.
