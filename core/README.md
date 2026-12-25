# Core module contracts

`core/` is pure JavaScript. A module here may not touch the DOM, `GM_*`,
`chrome.*`, `window`, `document`, timers, storage or the network. Time and I/O
are passed in as arguments. This is what makes the logic testable and lets
several lanes work in parallel.

Modules use CommonJS (`module.exports`) so Node can test them without a build.
The maintainer integrates them into the single-file userscript later.

## Rules

- No side effects on import.
- No `Date.now()` or `new Date()` inside planning logic; pass `now`.
- No random values inside pure functions; pass a seed or a random function.
- Return plain objects and arrays. Never throw for expected invalid input; return
  a result with `ok: false` and a `reason`.
- Keep each module under ~300 lines. Split before it grows.
- Every module has `tests/<module>.test.js`.

## `core/availability.js` — issue #92

```js
classify(observation) -> { state, reason, evidence }
```

`state` is exactly one of `available`, `unavailable`, `unknown`.

`observation`:

| Field | Type | Meaning |
|---|---|---|
| `media` | boolean | A real video or photo element rendered on the post |
| `tombstone` | boolean | X's own unavailable panel is present, not just matching words in text |
| `text` | string | Visible post text, if any |
| `httpStatus` | number \| null | Result of a lookup, or `null` if none was made |
| `provider` | `dom` \| `oembed` \| `syndication` \| `manual` | Where the observation came from |
| `statusId` | string \| null | The status being observed |

Required behaviour:

- Media present → `available`, even if the text contains “deleted” or “no longer exists”.
- Structural tombstone with no media → `unavailable`.
- Text matching alone → `unknown`, never `unavailable`.
- A 404 from a public lookup → `unknown`; it is not proof for account-visible content.
- Timeout, network error or missing response → `unknown`.
- Anything not covered → `unknown`.

`reason` is a short machine-readable string. `evidence` echoes the observation
plus the rule that decided it.

## `core/url.js` — issue #58

```js
parseStatusUrl(input) -> { ok, id, author, media, canonical, reason }
isSupportedSourceUrl(input) -> boolean
```

Accept only literal, supported X/Twitter status URLs:

- `https://x.com/<author>/status/<digits>`
- `https://twitter.com/<author>/status/<digits>`
- `https://x.com/i/status/<digits>`
- Optional trailing `/video/1` or `/photo/1`

Reject, without normalising them into something valid:

- dot segments (`/../`, `/./`), backslashes, whitespace
- encoded hostnames or encoded slashes
- userinfo (`user@`), ports, query strings, fragments
- `javascript:`, `data:`, protocol-relative URLs
- non-digit or overlong status IDs
- any host other than `x.com` or `twitter.com`

`author` is `null` for `/i/status/...`. `media` is `video`, `photo` or `null`.
`canonical` is the clean URL without the media suffix, or `null` when invalid.
`reason` explains the rejection in one short phrase.

## `core/storage.js` — issue #91

```js
createStore(adapter) -> {
  read(key) -> { ok, value, revision, reason },
  write(key, value, { expectedRevision }) -> { ok, revision, reason },
  subscribe(listener) -> unsubscribe,
  migrate(legacy) -> { migrated, skipped, reason }
}
```

- `adapter` supplies `get`, `set` and `subscribe`; the module never calls
  `GM_*` or `chrome.*` directly.
- A write with a stale `expectedRevision` is rejected, not applied.
- Malformed and unknown records are preserved, not dropped.
- `migrate` is idempotent and reports what it skipped.

## `core/plan.js` — issues #96, #106 and #123

```js
buildPlan({ items, settings, now, reservations }) -> {
  slots, skipped, conflicts, reason
}
```

- Future-only slots in the configured timezone.
- Respect the daily cap and the preset or drip spacing.
- Optional `settings.windowStart` / `settings.windowEnd` (`"HH:MM"` local,
  start inclusive, end exclusive) keep every slot inside the window; day jumps
  go through a timezone-aware conversion so DST changes do not shift them.
- Exclude only items classified `unavailable`; keep `unknown`.
- Reserve known historical minutes without calling them delivered.
- Return `conflicts` instead of silently rebuilding when the plan disagrees with
  settings or reservations.

## `core/queue.js` — issue #91

```js
dedupe(items) -> items
merge(local, remote) -> { items, conflicts }
scopeKey(base, account) -> string
```

- Dedupe by status ID, including wrapper and original IDs.
- Never drop a record because it is malformed; surface it as a conflict.
- `scopeKey` is the single place that builds per-account storage keys.

## `core/sync.js` — issue #8

```js
reconcile({ current, snapshot, events }) -> {
  ok, records, changed, conflicts, reason
}
```

- `current` and `snapshot` are plain maps of scoped key -> `{ value, revision }`;
  `events` are `{ key, value, revision }` pushes that may be missed, delayed,
  duplicated or reordered.
- The larger revision wins. Duplicate, stale and out-of-order candidates are
  ignored. An equal revision with a different value is a `revision-conflict`
  and the current record is kept.
- A later `snapshot` repairs a missed event; events are applied after the
  snapshot, so a newer event still wins.
- A scoped key (`base::account`, exactly one `::`) that `current` has not seen
  is a normal addition. Keys without a scope are preserved and reported as
  `unknown-key`.
- Malformed records and malformed events are preserved or reported, never
  silently dropped.
- Inputs are never mutated. Values are compared structurally, not by
  reference, so key order does not create a false conflict. Hostile getters and
  proxies fail closed with `ok: false`.
- Revisions are model input only. Reconciliation does not make writes atomic
  and cannot prove that a concurrent update was not lost.

## `core/spread.js` — issue #30

```js
spread(items, { groupSize, seed }) -> {
  ok, items, adjacentSameGroup, reason
}
```

- Splits the input into consecutive groups of `groupSize` in harvest order.
- Shuffles within each group and the group order with a seeded generator, then
  deals one item per group per round.
- Preserves every input occurrence, including duplicates and malformed records;
  the input array and its records are never mutated.
- Avoids repeating a group across a round boundary when more than one group
  remains. `adjacentSameGroup` counts the remaining same-group neighbours, which
  are unavoidable once only one group is left.
- Invalid `items`, `groupSize` (`< 2`) or `seed` (not a 32-bit unsigned integer)
  return `ok: false` with a copy of the input in `items`.
- Does not save the queue or invalidate a generated plan; callers do that when
  they apply a changed order.

## `core/batch.js` — rebuild Stage 3

```js
createBatch({ slots, limit }) -> { ok, items, stopped, limit, reason }
next(batch) -> item | null
attempt(batch, statusId, attemptedAt) -> { ok, batch, reason }
verify(batch, statusId) -> { ok, batch, reason }
fail(batch, statusId, reasonCode) -> { ok, batch, reason }
stop(batch) -> batch
summary(batch) -> { total, pending, submitted, verified, failed, stopped }
uncertain(batch) -> item[]
```

- Turns the `slots` from `core/plan.js` into a work list with one state per item:
  `pending`, `submitted`, `verified` or `failed`.
- A `submitted` item can never be attempted again. A possible submit is checked
  in X by hand, then `verify`d or proven `fail`ed.
- `limit` caps submissions per run without dropping the tail; the tail stays
  `pending`.
- `stop` freezes the run and keeps every state, so it can be reported later.
- `uncertain` returns the items that may have reached X and still need a human
  check. Inputs are never mutated.

## `core/resume.js` — rebuild Stage 1

```js
planNext({ ids, checkpoint, count }) -> {
  ok, ids, startIndex, take, remaining, done, found, nextCheckpoint, reason
}
advance(checkpoint, statusId) -> string | null
shouldStop({ signals }) -> boolean
```

- Splits a rendered page order into "the next N ids after the last one stored".
- `checkpoint` is the last successfully stored status id; when it appears more
  than once the last occurrence wins.
- A checkpoint that is absent from the page restarts at the top and returns
  `found: false`, so the caller can warn instead of silently re-harvesting.
- `count` has no maximum, matching the owner's "next 100 / next 200" ask.
- `shouldStop` is true only for an explicit `{ stopped: true }`, so a missing
  signal can never stop a run by accident.

## `core/wrapper.js` — rebuild Stage 1 remainder

```js
syndicationToken(id) -> string | null
syndicationUrl(id) -> string | null
parseStatusHref(href) -> { id, author } | null
pickOriginal({ ownId, candidates }) -> { id, author } | null
originalFromSyndication(tweet, wrapperId) -> { id, author } | null
statusUrl({ id, author, media }) -> string | null
```

- Resolves a re-share ("wrapper") to the post it really points at.
- Page evidence: an authoritative attribution badge wins; without one exactly
  one embedded status id wins. Zero or several keep the wrapper instead of
  guessing.
- Embed evidence: reads a `tweet-result` object for a quote, a retweet or a
  re-shared video source. A native post returns null.
- `syndicationUrl` is the free, no-auth embed URL; this module never fetches it.
- No input is mutated. Not wired into the harvest adapter yet.

## `core/shuffle.js` — rebuild Stage 2

```js
shuffle(items, { seed, authorOf }) -> { ok, items, adjacentSame, reason }
authorFromUrl(value) -> string | null
defaultAuthorOf(record) -> string | null
```

- A uniform, seeded Fisher-Yates over the whole list: the "free shuffle" that is
  unrelated to harvest groups. `core/spread.js` is the grouped alternative.
- After shuffling, swaps only are used to move a record away from a same-author
  neighbour. Nothing is added, dropped or edited.
- `adjacentSame` counts the same-author neighbours that could not be avoided.
- Unknown authors are never treated as equal, because two unknown records are
  not evidence of one creator.
- The input array and records are never mutated; the same seed reproduces the
  same order.

## `core/trickle.js` — rebuild Stage 1 remainder

```js
planSteps({ action, count, used, limits, now, lastAt, cooldownUntil, stop }, ratelimit)
  -> { ok, steps, ready, held, stopAt, reason }
shouldStop(signals) -> boolean
```

- Turns "unbookmark/unlike N during harvest" or "like the next N from here"
  into a checkable schedule of steps instead of a fast loop.
- The rate-limit module is passed in (`core.ratelimit`), keeping the policy in
  one file; a wrong or missing module is refused with `invalid-ratelimit`.
- Every allow/deny comes from that module. The first refusal ends the pass and
  holds the remaining steps with the same reason; a later run plans again.
- The first step may be pushed past `now` to honour the spacing since
  `lastAt`; later ready steps follow at `minSpacingMs` intervals.
- `stop: true` holds every step, and `shouldStop` reacts only to an explicit
  `{ stopped: true }`, so a lost signal can never stop or restart a run.
- Nothing here performs an action or touches X; the adapter executes only the
  `ready` steps at or after each `dueAt`.

## `core/profiles.js` - issue #94

```js
normalizeHandle(value) -> string | null
createProfile(input) -> { ok, profile, reason }
identityGuard({ profile, detectedHandle }) -> { ok, decision, reason }
profileKeys(handle, bases) -> { ok, handle, keys, reason }

createProfileBook() -> { ok, book, reason }
readProfileBook(value) -> book | null
addProfile(book, input) -> { ok, book, reason }
removeProfile(book, handle) -> { ok, book, reason }
selectProfile(book, handle) -> { ok, book, reason }
getProfile(book, handle) -> { ok, profile, reason }
listProfiles(book) -> { ok, profiles, reason }
activeProfile(book) -> { ok, profile, reason }
exportProfiles(book) -> { ok, value, reason }
importProfiles(book, value) -> { ok, book, added, reason, index }
```

- `normalizeHandle` trims, strips one leading `@`, lower-cases and accepts only
  `^[a-z0-9_]{1,15}$`. Anything else is `null`.
- `createProfile` validates handle, display name (1-50 chars, defaults to the
  handle), timezone (an IANA name the runtime knows, defaults to `UTC`),
  `createdAt` (non-negative safe integer or `null`; the module has no clock),
  warm-up stage (0-365), limits (`posts`, `replies`, `follows`; non-negative
  integers, missing fields default to 0) and status (`active`, `paused`,
  `unknown`). Unknown input fields are dropped; this is a constructor, not an
  importer. On failure `profile` is `null` and `reason` names the first invalid
  field.
- `identityGuard` allows only a known profile whose status is not `unknown` and
  whose normalised handle equals the normalised detected handle. A missing
  profile, an unconfirmed or invalid status, a missing detected handle and a
  mismatch all block with a distinct reason. `paused` allows the action: the
  identity is confirmed, and pacing belongs to the planner.
- `profileKeys` returns `base::handle` for every base, de-duplicated, and
  refuses an invalid handle with no keys at all. There is deliberately no
  shared fallback bucket, so an unconfirmed identity cannot read or write
  another account's storage.
- Hostile getters and non-plain inputs fail closed with `ok: false`; nothing is
  thrown.
- The profile book is an ordered, frozen value: `{ profiles, order, selected }`.
  Every operation returns a new book and never mutates the input.
  - `addProfile` normalises the handle, applies the `createProfile` defaults and
    refuses a duplicate. `removeProfile` clears the selection only when the
    selected profile is removed. `selectProfile` and `getProfile` refuse an
    unknown handle rather than selecting or returning `undefined`.
  - Reading an existing book is strict: every profile must carry all seven
    fields, keys must match handles and `order`, and `selected` must exist or be
    `null`. A profile missing `status` is rejected instead of being repaired to
    `active`. `readProfileBook` exposes that check for storage hydration and
    returns the frozen book or `null`.
  - `exportProfiles` returns a deterministic plain `{ version: 1, selected,
    profiles: [...] }` that is safe to serialise. `importProfiles` accepts that,
    its JSON string or a bare array, and is all-or-nothing: one invalid or
    duplicate entry rejects the import with its `index` and leaves the book
    untouched. A `selected` field in the payload is applied (`null` clears it);
    a handle that is absent after the merge is refused. The import cap is 50.

## `core/warmup.js` - issue #95

```js
createWarmupPlan({ days, startDate }) -> { ok, plan, reason }
dayStatus({ plan, day, performed, caps }) -> { ok, day, actions, level, reason }
recordAction({ performed, action, count, caps }) -> { ok, performed, overCap, reason }
warmupCsv({ profile, plan, performed, caps }) -> { ok, csv, reason }
```

- `createWarmupPlan` validates 1-365 day targets. The day number is the
  position + 1, so a supplied `day` field is ignored. Each target is
  `{ posts, replies, follows }`, a non-negative integer up to 10000; missing
  fields become 0. `startDate` is an optional real `YYYY-MM-DD` date used only
  for reporting. Unknown fields are dropped.
- `dayStatus` returns the effective target per action as the lower of the plan
  target and the profile cap, plus `{ target, used, remaining, over }` and the
  worst level. A zero cap means "not configured" and does not block the plan.
  Levels: `ok` below 60% used, `watch` from 60%, `high` from 90%, `over` above
  the target. Thresholds use integer arithmetic, so they do not drift.
- `breakerState` lives in `core/ratelimit.js`; warm-up uses the same breaker as
  every other action.
- `recordAction` records manually performed activity and returns a new usage
  object; the input is never mutated. An action past a configured cap is still
  recorded with `overCap: true`, because refusing the record would make the
  health panel lie. Enforcement happens before a new run, not in the log.
- `warmupCsv` writes a long-format report (one row per day and action) with a
  deterministic date per day when `startDate` is set, and quotes fields that
  need it. Writing the file is the caller's job.
- This module plans and records activity the user performs. It does not create
  accounts, follow, like or simulate a human. Slot selection belongs to
  `core/plan.js`; caps, spacing and cooldowns belong to `core/ratelimit.js`.
- Hostile getters, non-plain objects and a hostile day array fail closed with
  `ok: false`; nothing is thrown.

## `core/ratelimit.js` - issue #144

```js
resolveLimits({ overrides, allowRaise }) -> { ok, limits, raised, reason, field? }
checkAction({ action, used, limits, now, lastAt, cooldownUntil }) -> { ok, decision, reason, retryAt, remaining }
recordUse({ used, count }) -> { ok, used, reason }
breakerState({ failures, threshold, cooldownUntil, now }) -> { ok, state, retryAt, reason }
emptyUsage() -> { run, day }
```

- Defaults match `docs/SAFETY-POLICY.md`: `posts` 48/day; `likes` 50/run, 80/day
  hard ceiling and 1.8 s spacing; `cleanup` 25/run; `harvest` uncapped. A `null`
  cap is uncapped; a cap of `0` is real and blocks.
- `resolveLimits` merges partial overrides into the defaults. Lowering a cap is
  always allowed. Raising one — including removing a cap or shortening the likes
  spacing — fails with `cap-raise-refused` and the offending `field` unless
  `allowRaise: true`; a confirmed raise is listed in `raised` so the caller can
  write the audit entry. Nothing is partially applied on failure.
- `checkAction` never performs an action and never changes a counter. `limits`
  accepts one action's limits or the full map from `resolveLimits`; a full map
  missing the action fails closed rather than falling back to the defaults. It
  denies with `cooldown`, `run-cap`, `hard-ceiling`, `day-cap` or `spacing`, and
  returns `retryAt` for a cooldown or spacing wait. `remaining` is
  `{ run, day }`, each `null` when uncapped.
- `recordUse` increments both counters and returns a new object; the input is
  never mutated. A denied check therefore consumes nothing.
- `breakerState` is `closed` below the threshold, `open` until `cooldownUntil`
  and `half-open` once it has passed. With no cooldown it stays `open` until the
  caller resets the failure count. `now` is required only once the breaker is
  open.
- The module has no clock, storage or network. `now`, `lastAt` and
  `cooldownUntil` are caller inputs, which keeps the tests deterministic and
  makes an accidental real-time dependency impossible.
- Hostile getters, non-plain objects and a hostile override map fail closed;
  nothing is thrown.

## `core/log.js` - issue #147

```js
createLog({ limit }) -> { ok, log, reason }
appendEntry(log, entry) -> { ok, log, dropped, reason }
queryEntries(log, filter) -> { ok, entries, reason }
clearLog(log) -> { ok, log, reason }
serializeLog(log) -> { ok, json, reason }
parseLog(value) -> { ok, log, reason }
```

- Entry: `{ seq, at, type, level, message, data }`. `at` is a caller-supplied
  timestamp and `seq` is assigned by the log, so the module never reads a clock.
  `type` is `^[a-z][a-z0-9-]{0,31}$`, `level` is `debug`, `info`, `warn` or
  `error`, `message` is trimmed and 1-500 characters, and `data` is optional
  JSON (depth 5, 50 keys/items, 4096 serialized characters).
- Bounded: the default limit is 300 and the maximum is 10000. Appending past the
  limit drops the oldest entry and increments `dropped`; the sequence keeps
  increasing, so a gap is visible rather than hidden.
- Value semantics: every call returns a new log, entries and their `data` are
  deep-frozen copies, and the input is never mutated. `appendEntry` refuses a
  caller-supplied `seq`, because the log owns the trail.
- `queryEntries` filters by `type`, `level`, `since` (inclusive) and `until`
  (exclusive). `limit` keeps the newest N matches and still returns them
  oldest-first.
- `serializeLog` is deterministic; `parseLog` accepts that JSON or an equivalent
  object and rejects duplicate, reordered or out-of-range sequence numbers. A
  gap is accepted.
- Hostile getters, non-plain objects and a hostile entry array fail closed;
  nothing is thrown.

## `core/selectors.js` - issue #150

```js
createSelectorSet({ version, overrides }) -> { ok, set, reason, path }
probeSelectors(root, set) -> { ok, version, presenceOnly, checked, found, missing, requiredMissing, errors, reason }
describeSelectors(set) -> { ok, version, entries, reason }
```

- The one place X DOM selectors live, grouped as `harvest`, `composer`, `picker`,
  `account` and `cleanup`. `SELECTOR_VERSION` is bumped when a value changes.
- `createSelectorSet` merges leaf overrides onto the frozen defaults and trims
  them. An unknown group or name, an empty or multi-line value, a non-string, a
  value over 300 characters and a hostile getter are refused with a `path` such
  as `harvest.article`. Nothing is partially applied on failure.
- `probeSelectors` takes an injected root with `querySelector`; there is no DOM
  global, so it runs under Node. `ok` is true only when every `REQUIRED` selector
  (`harvest.article`, `composer.composerBox`, `composer.tweetButton`,
  `cleanup.likeButton`) matched and no lookup threw. The picker selectors are
  optional because the adapter has a heuristic fallback.
- The defaults were probed against a signed-in X home timeline, status page,
  compose modal, account menu and schedule dialog on 2026-12-01
  (`SELECTOR_VERSION` `2026-12-01.1`). X had dropped most `data-testid`
  attributes, so the registry now leans on roles, `aria-label` and media URL
  fragments, with the old test ids kept as fallbacks.
- `presenceOnly` is always true and means exactly that: a matched selector is not
  proof it points at the right node. A green probe is a smoke test, not a
  correctness claim.
- `reason` is `ok`, `missing-required`, `probe-error`, `invalid-set`,
  `invalid-root` and so on. A throwing root yields `errors` and never an
  exception.

## `core/cleanup.js` - issue #97

```js
createCleanupPlan({ items, dryRun }) -> { ok, plan, reason, index }
createCleanupLedger(plan) -> { ok, ledger, reason }
recordCleanupResult(ledger, { id, status, at, error }) -> { ok, ledger, reason }
cleanupSummary(ledger) -> { ok, counts, removed, retained, reason }
nextCleanupAction(ledger, { maxAttempts }) -> { ok, action, reason }
authorizeCleanup(plan, { confirmed }) -> { ok, mode, actions, reason }
cleanupAuditEntries(ledger) -> { ok, entries, reason }
```

- `createCleanupPlan` takes `[{ id, kind, proof }]` where `kind` is `unlike`,
  `unbookmark` or `delete`. A proof is `{ verified: true, at, method? }`; an item
  without one is listed in `blocked` with `unverified-save`, never in `actions`.
  A malformed item, a duplicate id or a non-boolean `dryRun` fails the whole plan
  with its `index`. `dryRun` defaults to `true` and the cap is 500 items.
- `authorizeCleanup` is the adapter's green light: a dry-run plan returns its
  actions for a preview, a live plan returns them only with `confirmed: true`,
  and a blocked item is never returned.
- `createCleanupLedger` starts one `pending` entry per action. `recordCleanupResult`
  records `done`, `failed` or `skipped` with an `at` timestamp and an optional
  error. A settled entry (`done`, `skipped`) cannot be rewritten; a failure can be
  retried, and every result increments `attempts`.
- `cleanupSummary` splits ids into `removed` (done) and `retained` (everything
  else), so a partial cleanup never drops dedupe records for items it did not
  actually remove. `nextCleanupAction` returns the first pending item, then
  retries failures up to `maxAttempts` (default 2).
- `cleanupAuditEntries` emits `core/log.js`-shaped entries for every settled
  action: `info` for a success, `warn` for a failure, `debug` for a skip. Pending
  entries are omitted. Nothing is written by this module.
- Every operation returns a new frozen value; inputs are never mutated. Hostile
  getters, tampered plans and malformed ledgers fail closed.

## `core/composer.js` - issue #96

```js
planComposerInsert({ draft, text }) -> { ok, action, text, reason }
verifyComposerContent(actual, expected) -> { ok, reason, occurrences }
verifyScheduledInstant({ selected, intended }) -> { ok, reason, deltaMs }
createPublishGuard() -> { claim, resolve, status }
buildPublishPreview({ text, link, at, handle, timezone, dryRun }) -> { ok, preview, reason }
```

- `planComposerInsert` never appends. An empty editor gets the text (`insert`),
  an editor that already holds exactly the text is a no-op (`already-present`),
  and any other non-empty draft aborts with `draft-present` and is returned
  untouched. Text is capped at 10,000 characters and control characters are
  rejected.
- `verifyComposerContent` is the post-insert check: `match` only for an exact
  match, `duplicated` when the expected text occurs more than once (the original
  live bug), otherwise `mismatch`. Occurrences are counted non-overlapping.
- `verifyScheduledInstant` compares the picker's selected epoch milliseconds with
  the intended one and reports the signed `deltaMs`, so an hour-off error is
  visible rather than a bare "wrong".
- `createPublishGuard` is a one-shot latch. One claim at a time; a second claim
  is `in-flight`, and any claim after `submitted` or `unknown` is `locked`.
  Only `not-submitted` returns it to idle, because that is the only outcome where
  a retry cannot double-post. A stale token is refused.
- `buildPublishPreview` validates the payload and returns the exact object a live
  run submits, with `action: 'preview'|'publish'`. `dryRun` defaults to `true`.
  The link must be absolute `http(s)`; the handle is normalised like a profile.
- Every function returns a new value and never mutates its input; hostile getters
  and malformed input fail closed.

## `core/cleanup-rules.js` - rebuild Stage 8

```js
applyRules(items, { rule, count, windowDays, now }) ->
  { ok, candidates, skipped, reason, index }
```

- Five retention rules over scan rows `{ id, at?, hasVideo?, hasPhoto?,
  availability? }`: `all`, `firstN` (first `count`, default 25, 1-200),
  `pastWeek` (older than `windowDays`, default 7, 1-365), `linkDeadEmbed`
  (only `availability === 'unavailable'`) and `liveMedia` (media rendered and
  not confirmed dead).
- Fail-closed details: `pastWeek` requires a valid caller-supplied `now` and
  skips undated items as `no-date`; `linkDeadEmbed` skips `unknown`/missing
  availability as `not-confirmed-dead`; an item without media skips
  `liveMedia` as `no-media`.
- Every input item lands in exactly one of `candidates` or `skipped`
  (`beyond-limit`, `no-date`, `too-recent`, `not-confirmed-dead`, `no-media`,
  `confirmed-dead`). A malformed item or duplicate id fails the whole call.
- The module never reads the clock and never decides the action kind.

## `core/save-proof.js` - rebuild Stage 8

```js
verifySave(id, pools, { at }) -> { verified: true, method, at }
                              | { verified: false, reason }
verifyBatch(ids, pools, { at }) -> { ok, proofs, reason }
```

- Pools are `{ library, generalQueue, harvested }`, each an array of status
  ids. The first pool containing the id proves the save; `method` is `library`,
  `general-queue` or `harvested`.
- Fail closed: a malformed or non-array pool fails the call (`invalid-pools`);
  missing pools are empty (they prove nothing); non-string pool entries are
  ignored; an id that matches nothing is `unverified`.
- `at` (epoch milliseconds, caller-supplied) is required; the module never
  reads the clock. The returned proof is exactly the shape `core/cleanup.js`
  accepts as a verified save proof.

## `core/general-queue.js` - rebuild Stage 5

```js
addItems(queue, { ids, tag, at, source }) ->
  { ok, queue, added, duplicates, overflow, reason, index }
pullItems(queue, { tag, excludeIds }) ->
  { ok, items, excluded, filtered, reason, index }
exportQueue(queue) -> { ok, value, reason }
importMerge(local, incoming, { at }) ->
  { ok, queue, merged, duplicates, overflow, reason, index }
staggerOffsets(handles, stepDays) -> { ok, offsets, reason, index }
parseQueue(value) -> queue | null
```

- One browser-wide shared queue record: `{ version: 1, items: [{ statusId,
  tag, addedAt, source }], savedAt }`, stored at `general::shared`. Pure: no
  DOM, storage, network, clock or randomness; the caller passes `at`.
- Tags are `all`, `niche`, `longform`. `pullItems` accepts the wildcard `any`
  (not a storable tag) or one tag, plus `excludeIds` (ids the receiving account
  already holds), counting `excluded` / `filtered` without mutating the queue.
  Pulling copies; it never removes, so a post can be planned on several
  accounts.
- Hard cap `MAX_ITEMS = 2000`: adding or importing past it counts `overflow`
  and never exceeds. Duplicate ids (existing or repeated inside one call) are
  counted and skipped. Strict parsing: a malformed record is refused whole;
  duplicate statusIds inside one record are corrupt.
- `exportQueue` returns a JSON-ready deep copy. `importMerge` keeps existing
  local ids (local wins), counts duplicates/overflow and sets `savedAt` when
  `at` is given. Inputs are never mutated; outputs are frozen.
- `staggerOffsets(handles, stepDays = 7)` is read-only guidance: the account at
  position `i` starts `i * stepDays` days after the first (step 1-365, default
  7). It never writes or changes a schedule.

## `core/migrations.js` - rebuild M7

```js
migrateRecord(key, value) -> { ok, value, migrated, family, from, to, reason }
```

- Read-time upgrades for the six profile-scoped record families:
  `captions::<handle>`, `photos:<handle>`, `library:<handle>`,
  `communities:<handle>`, `dm:<handle>` and `analytics:<handle>`.
- A current `version: 1` record is returned unchanged. An unversioned legacy
  record is upgraded by filling only its missing containers/defaults; item
  contents are still validated by the owning model, and no provenance such as
  `wrapperOf` is ever invented.
- A known family with a wrong explicit version, a non-plain object, or a
  missing/invalid required container fails closed (`ok: false`) and writes
  nothing. Unknown keys pass through untouched.
- `extension/src/router.js` calls this on READ. When a migration succeeds it
  writes the upgraded value back with the revision it just read (best-effort
  compare-and-swap), so the first read performs the in-place migration.

## `core/harvest.js` - issue #93

```js
collect(root, { selectors, limit }) -> { ok, observations, stats, reason }
```

- Read-only extraction over an injected root that has `querySelectorAll`. There
  is no DOM global, so it runs under Node against a fake root and in the content
  script against the live page.
- `selectors` is the `harvest` group from `core/selectors.js`; the caller passes
  it in so there is exactly one selector registry and no second copy of X's DOM
  strings. A missing or empty selector is refused with `invalid-selectors`.
- Each observation is `{ href, text, hasVideo, hasPhoto }` in page order
  (`photoSrc` is always present; `embedHrefs` and `socialContext` only with
  `wrappers: true`). `href` is the raw `href` attribute; parsing into a status
  id is left to `core/url.js`. `text` is trimmed and capped at 2000
  characters. With `timestamps: true` each observation also carries `at`: the
  article's own `<time datetime>` parsed to epoch milliseconds, or `null`
  when absent or unparseable. Both options default off, so the legacy shape
  is unchanged.
- `limit` defaults to 50 and is capped at 200. More rendered articles than the
  limit sets `stats.truncated`. An article with no status link is counted in
  `stats.unresolved` and skipped; a throwing lookup is counted in `stats.errors`
  and never throws.
- Nothing here clicks, follows, likes, posts or stores anything.

`npm run build` writes `dist/queuebird-core.js`, a deterministic IIFE exposing
every module as `QueuebirdCore.<module>`. `npm run build:check` fails when the
committed bundle is stale. Do not edit the bundle by hand; it is generated from
`core/*.js`.

## Tests

```js
const test = require('node:test');
const assert = require('node:assert/strict');
const { classify } = require('../core/availability.js');

test('media wins over tombstone wording', () => {
  const r = classify({ media: true, tombstone: false, text: 'this post was deleted' });
  assert.equal(r.state, 'available');
});
```

Run `npm test` or `node --test`. Do not add dependencies.
