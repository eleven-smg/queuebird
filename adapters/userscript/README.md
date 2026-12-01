# Userscript adapter

The Tampermonkey shell. `storage.js` is the first adapter module: it connects
`core/storage.js` to `GM_getValue` / `GM_setValue` without touching the shipped
script.

```js
const adapter = QueuebirdUserScriptStorage.createGMAdapter({
  getValue: GM_getValue,
  setValue: GM_setValue,
  prefix: 'qb:',
  onError: ({ op, key, error }) => console.warn(op, key, error),
});

const store = QueuebirdCore.storage.createStore(adapter);
```

## Contract

- `get(key)` reads `prefix + key`, JSON-decodes a string and returns the value.
  A missing key is `undefined`; a string that does not parse, and a stored
  `null`, are returned unchanged so `core/storage.js` reports them as malformed
  instead of losing them.
- `set(key, envelope)` writes `prefix + key` as JSON. An invalid key, an
  envelope without a defined `value`, or an unencodable envelope throws;
  `core/storage.js` turns that into `adapter-error`. The `value` check matters
  because `JSON.stringify` silently drops an `undefined` property and would
  leave a malformed record on disk.
- `readLegacy(legacyKey)` reads an **unprefixed** key. This is how a value
  written by the shipped script is found.
- `migrate({ key, legacyKey })` copies a legacy value to the v2 key exactly
  once.

## Migration rules

- The legacy value may be a JSON array (the shipped format), an envelope, or a
  JSON string of either. Anything else is refused with a reason.
- The legacy key is **never written or removed**. An older tab that is still
  running keeps reading the format it understands, and a failed migration
  leaves the original untouched.
- A second call sees the v2 key and writes nothing, so startup migration is
  idempotent.
- Two tabs migrating at the same time write the same revision 1 envelope from
  the same legacy value. The first real edit is a compare-and-swap on revision
  1, so the loser is rejected rather than overwriting.
- A value already at the v2 key is never replaced by a legacy one.

## Build

`npm run build` generates the shipped artifact
`src/x-bulk-scheduler.user.js` from `main.js` plus the compiled core bundle and
these adapter modules. The artifact path and update URL are unchanged, and the
generated file is committed so `npm run build:check` can fail on drift. Edit
`main.js`, not the artifact.

## Pool wiring (#190)

`pool.js` maps the queue and the posted-id set onto `core/storage.js` with
`core/queue.js` scope keys and imports the legacy arrays once:

```js
const pool = QueuebirdUserScriptPool.createPool({
  store: QueuebirdCore.storage.createStore(adapter),
  adapter,
  scopeKey: QueuebirdCore.queue.scopeKey,
  account: () => currentHandle,
  legacyKeyFor: (base) => scopedLegacyKey(base),
});
pool.migrate();          // copies xbs_queue / xbs_posted_ids once
pool.getQueue();         // reads qb:queue::<handle>
pool.setQueue(items);    // writes a revisioned envelope
```

The legacy keys are read but never rewritten or deleted. A corrupt value is
skipped and preserved. `tests/userscript-pool.test.js` covers the adapter in
isolation and `tests/userscript-storage.test.js` seeds an installed copy's
legacy values and requires the real artifact.

## Panel, DOM and schedule helpers (#192)

Three small modules keep `main.js` to wiring:

- `panel.js` exports the static panel markup and its container style. `main.js`
  still owns the element ids and the action map, so behaviour is unchanged.
- `dom.js` holds the harvest/scan helpers (`articleOwnId`, `mediaKind`,
  `resolveEmbeddedStatus`, `classifyForDelete`, account detection) and derives
  its selectors from `core/selectors.js`. The one adapter override keeps the
  shipped harvest scope (`article[data-testid="tweet"]`) so existing pools and
  counts do not change. Every helper takes an injected root, so it runs under
  Node with a fake.
- `schedule.js` owns the day/session/slot arithmetic and returns stamped slots;
  `main.js` only filters the queue and persists the result.

`tests/userscript-dom.test.js` and `tests/userscript-schedule.test.js` pin the
extracted behaviour, and the in-panel self-test remains the end-to-end net.

## Source layout

Storage (#190), queue dedupe and spread ordering (#193), the panel markup, the
harvest/scan DOM helpers and the schedule slot math (#192) all live outside
`main.js`. What remains in `main.js` is panel wiring, the content-script-style
DOM actions, network harvest and the disabled legacy schedule picker.

## Profile book persistence

`profiles.js` stores the `core/profiles.js` book through that same store:

```js
const profiles = QueuebirdUserScriptProfiles.createProfileStore({
  store: QueuebirdCore.storage.createStore(adapter),
  key: 'profiles',
});

const loaded = profiles.load();          // { ok, book, revision, reason }
profiles.save(book, { expectedRevision: loaded.revision });
```

- The stored value is the book's internal shape
  `{ profiles: { handle: profile }, order, selected }`, with exactly the seven
  documented profile fields. It is hydrated with `readProfileBook`, which is
  strict: a stored profile missing a field is `corrupt`, never defaulted. A
  missing `status` must not silently become `active`.
- A missing key is a fresh install: `load()` returns an empty book with reason
  `empty` and writes nothing.
- A malformed value, an export-shaped payload or a selection pointing at an
  absent profile is `corrupt`; an unreadable adapter is `unreadable`. Neither is
  overwritten.
- `save` is compare-and-set when `expectedRevision` is given and reports
  `conflict` on a stale revision. Without it the write is unconditional, except
  that an existing malformed record is preserved unless `allowOverwrite: true`.
- `save` refuses an invalid book before touching storage, and a failed write
  reports `write-failed` without changing the stored value.
- Covered by `tests/userscript-profiles.test.js` (26 tests).
