# Queuebird extension adapter

The MV3 desktop shell. Phase 1 shipped the manifest and storage adapter; phase 2
adds the worker, the message bus and the dashboard page. The content script and
the packaging/install check are still open on #104.

## What is here

```
extension/
  manifest.json            MV3 manifest
  src/storage-adapter.js   synchronous mirror over chrome.storage.local
  src/messages.js          message protocol and validation
  src/router.js            pure request router used by the worker
  src/dashboard-model.js   pure status view model
  src/worker.js            service worker: chrome APIs only
  dashboard/live.js        hand-written page glue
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
the scheduler worker exists; an unused permission is not worth asking for.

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

- Unknown types, non-object messages, empty keys, `undefined` values and
  non-integer `expectedRevision` are rejected with a reason, never a throw.
- `read`, `write` and `list` return `not-hydrated` until the mirror is loaded.
  A ping always answers and reports `hydrated`.
- The worker ignores messages from a sender whose extension id is not its own.

## Dashboard

Clicking the toolbar action opens `dashboard/index.html`. The page is generated
from the static prototype so there is one design source:

- Title and brand note are replaced; the seven workspaces, keyboard navigation
  and hash routing are the prototype's.
- `live.js` asks the worker for a status snapshot and writes the queue count,
  next slot and a live status line. An unreachable worker shows "Worker
  unavailable"; nothing is invented.
- Account shows "not connected" and dry-run shows "on" until identity and
  settings exist.

## Running the tests

```sh
node --test tests/extension-storage.test.js
node --test tests/extension-messages.test.js
node --test tests/extension-router.test.js
node --test tests/extension-dashboard-model.test.js
node --test tests/extension-manifest.test.js
node --test tests/extension-build.test.js
```

All six files are part of the default `npm test` run.

## Not verified yet

- Loading the folder unpacked in Chrome or Firefox.
- Any real `chrome.storage`, message passing or dashboard rendering in a
  browser.
- The content script on X and the packaging step.

Those are later #104 slices and need a manual browser check. This README does
not claim them.
