# Queuebird extension adapter

The MV3 desktop shell. This is the **first scaffold slice** of #104: the
manifest and the storage adapter. The dashboard page, content script and
service worker land in later slices.

## What is here

```
extension/
  manifest.json            MV3 manifest
  src/storage-adapter.js   synchronous mirror over chrome.storage.local
```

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

## Running the tests

```sh
node --test tests/extension-storage.test.js
node --test tests/extension-manifest.test.js
```

Both files are part of the default `npm test` run.

## Not verified yet

- Loading the folder unpacked in Chrome or Firefox.
- Any dashboard rendering, content script injection or message passing.
- Any real `chrome.storage` behaviour in a browser.

Those are later #104 slices and need a manual browser check.
