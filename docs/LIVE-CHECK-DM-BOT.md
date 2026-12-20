# DM Bot live check — local workspace VERIFIED (2026-12-20)

Feature: **DM reply bot** (Stage 13) — replies only to incoming DMs, never
starts a conversation, labels every reply as automated.

## Verdict

| Part | Result | Evidence |
| --- | --- | --- |
| Rule model, validation, ordering, templates, automated label | **VERIFIED (unit)** | `tests/dm-rules.test.js` 11/11 |
| Reply decisions: inbound only, newest per thread, never twice, cooldown, hourly cap, age limit, corrupt log fails closed | **VERIFIED (unit)** | `tests/dm-reply.test.js` 11/11 |
| Dashboard view model (stored record, scan parsing, settings mapping, log rows, hostile values) | **VERIFIED (unit)** | `tests/dm-model.test.js` 9/9 |
| **DM Bot** workspace in the built unpacked extension | **VERIFIED** in local headless Chromium (no X contact) | browser smoke test below |
| Live scan of `x.com/messages` and sending a reply | **LIVE PENDING — buttons disabled** | Needs a second account that can DM in; live testing paused while the test account is suspended |

Full suite: **869 tests, 0 failures** (`npm run verify` green, manifest
`0.18.2`, core bundle 30 modules).

## Built extension check (local Chromium, unpacked `extension/`)

Command:

```
node --test --test-name-pattern="DM Bot" browser-smoke/extension.cjs
```

Result: `✔ the DM Bot workspace saves rules, dry-runs a pasted scan and never
sends (7225 ms)` — 1 test, 1 pass, 0 fail.

What the test does, only through the dashboard's own controls:

1. Opens the dashboard; **Live inbox** buttons are both disabled.
2. Saves a rule `Greeting` (message contains `hello` → `Hi {{sender}}, thanks
   for the message.`). Stats show Rules `1`, Enabled `1`; the row reads
   `Greeting / has hello / anyone / on`.
3. Tries a template with `{{bogus}}`: refused with the placeholder note;
   Rules still `1`.
4. Pastes a two-message scan (one `hello`, one unrelated) and clicks **Run dry
   run**: badge `1 planned`; the planned row is `@alice` with the reply ending
   `(Automated reply)`; `@bob` is not planned; the note starts `Dry run only`.
5. Confirms nothing was logged or sent: Replies logged `0`; stored
   `qb:dm:alice` has 1 rule and `log.entries.length === 0`.
6. Reloads the dashboard: the rule is still listed; **Disable** → Enabled `0`;
   **Remove** → Rules `0`.

Shell navigation with nine workspaces (`node --test --test-name-pattern=
"generated dashboard shell renders" browser-smoke/extension.cjs`): pass.

Two existing guard tests were updated for the new workspace count and allow
list (`tests/prototype.test.js`, `tests/extension-build.test.js`).

## Why the live part is not wired

Scanning `x.com/messages`, opening a thread and submitting a reply need DOM
selectors verified on a real inbox with a real incoming message. The test
account was suspended (2026-12-20) and a second account that can send a DM in
is not available, so the buttons stay disabled rather than shipping untested
selectors. The planner that a live scan will feed is the exact code proven
above, so wiring it later is a scan + send adapter, not a redesign.

## Safety properties already enforced by the tested planner

- `inbound: false` messages are never answered (test: outbound counted, no plan).
- Only the newest inbound message per thread is eligible; older ones counted
  as `superseded`.
- A message id already in the replied log is never answered again.
- Per-thread cooldown and per-hour cap, both counted from the replied log.
- Messages older than the age limit are ignored.
- A `follows-me` rule only matches when the scan says `followsMe: true`.
- Every reply ends with `(Automated reply)` unless the text already says it is
  automated.
- A corrupt stored record or corrupt log is refused, not treated as empty.

## Limits

- Live inbox scan/reply: not built (disabled).
- No first contact: by construction — the bot only answers messages it finds
  in the inbox.
- The replied log holds at most 500 entries; the oldest are dropped first.
