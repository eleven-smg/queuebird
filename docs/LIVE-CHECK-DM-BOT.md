# DM Bot live check — local workspace VERIFIED (2026-12-22)

Feature: **DM reply bot** (Stage 13) — replies only to incoming DMs, never
starts a conversation, labels every reply as automated.

## Verdict

| Part | Result | Evidence |
| --- | --- | --- |
| Rule model, validation, ordering, templates, automated label | **VERIFIED (unit)** | `tests/dm-rules.test.js` 11/11 |
| Reply decisions: inbound only, newest per thread, never twice, cooldown, hourly cap, age limit, corrupt log fails closed | **VERIFIED (unit)** | `tests/dm-reply.test.js` 11/11 |
| Dashboard view model (stored record, scan parsing, settings mapping, log rows, hostile values) | **VERIFIED (unit)** | `tests/dm-model.test.js` 9/9 |
| Inbox scan parser: strict messages, junk counted not fatal, no invented timestamps, group/partner fail-closed, dedupe + 500 cap | **VERIFIED (unit)** | `tests/dm-scan.test.js` 12/12 |
| DM message protocol (`DM_SCAN` / `DM_REPLY` / `DM_STOP`, strict validation) | **VERIFIED (unit)** | `tests/extension-messages.test.js` 3 new cases |
| `dm` selector group (unprobed, never required, never blocks other probes) | **VERIFIED (unit)** | `tests/selectors.test.js` |
| **DM Bot** workspace in the built unpacked extension | **VERIFIED** in local headless Chromium (no X contact) | browser smoke test below |
| Read-only **Scan open X tab** button → content-script `DM_SCAN` → planner | **CODE DONE — browser smoke pending** | content script + dashboard wiring built; the 14/14 smoke suite (2026-12-22) shows no regression but does not yet click the new button — a dedicated click test is still on the list |
| Live scan of `x.com/messages` and sending a reply | **LIVE PENDING — send buttons disabled** | Needs a second account that can DM in; live testing paused while the test account is suspended. `DM_REPLY` fails closed with `dm-send-not-verified`. |

Full suite: **945 tests, 0 failures** (`npm run verify` green, manifest
`0.18.2`, core bundle 33 modules). Browser smoke suite re-run 2026-12-22 after
wrapper resolution: **14/14 pass, 0 fail, 0 skipped** (the new wrapper test is
the 14th; the DM test still passes).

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

## Read-only scan (added 2026-12-22) — code done, browser smoke pending

The DM Bot workspace now has a **Scan open X tab (read-only)** button next to
**Run dry run**. It sends `DM_SCAN` to the first open `x.com` tab; the content
script reads the currently open conversation (`/messages/<id>`) with the `dm`
selector group, builds one thread record, and hands it to `core/dm-scan.js`.
The messages feed the same dry-run planner as a pasted scan. It is read-only
end to end: it never clicks, types or sends, and nothing is saved.

Why it can be trusted to fail safe:

- It runs only on an open conversation page; `/messages` (the list) is refused
  with `not-a-conversation`.
- Every `dm` selector is **unprobed** (the DM page has never been live-probed).
  A value that does not match the real page reports a clear reason
  (`dm-conversation-missing`) and counted skips — never a wrong action.
- Group vs direct is proven by markers; neither leaves it unproven and the
  parser skips fail-closed (`thread-group-or-unproven`).
- A timestamp is taken only from `<time datetime="...">`; a relative label
  ("2m") is never turned into a timestamp (`message-time-missing`).
- A message id is read defensively (`data-message-id` / `data-id` / `id`); a
  missing id is a counted skip, never invented.
- Sending is separate and still disabled: `DM_REPLY` fails closed with
  `dm-send-not-verified` until the live DM check verifies the composer.

**Not yet done for this button:** a browser smoke test that loads a fixture
conversation, clicks the button and asserts the planner output. Until then the
button's wiring is evidenced only by the unit tests above and the 13/13
regression run, not by a dedicated browser observation.

## Why the live part is not wired

Scanning `x.com/messages`, opening a thread and submitting a reply need DOM
selectors verified on a real inbox with a real incoming message. The test
account was suspended (2026-12-20) and a second account that can send a DM in
is not available, so the send buttons stay disabled rather than shipping
untested selectors. The planner that a live scan will feed is the exact code
proven above, so wiring it later is a scan + send adapter, not a redesign.

### Live checklist when a replacement account arrives

1. Open a 1:1 conversation with a real incoming message; confirm the `dm`
   selector group matches the real DOM, or record the real values and update
   `core/selectors.js` (bump `SELECTOR_VERSION`).
2. Run **Scan open X tab**; confirm the planner lists the expected reply.
3. Record whether X's DM DOM exposes a per-message id (the scan needs it to
   never reply twice); if not, design the identity source before enabling.
4. Confirm group conversations are refused (`thread-group-or-unproven`).
5. Only after 1-4: verify the DM composer contract (type + send + read-back)
   before enabling `DM_REPLY` and the Live inbox buttons.
6. Record evidence here; until then every item stays **live pending**.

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

- Live inbox **send**: not built (disabled, `DM_REPLY` fails closed).
- Read-only scan: built, but its browser smoke test and the live-DOM probe are
  pending; the `dm` selectors are unprobed placeholders.
- No first contact: by construction — the bot only answers messages it finds
  in the inbox.
- The replied log holds at most 500 entries; the oldest are dropped first.
- The scan keeps at most 500 messages; a relative-only timestamp or a missing
  message id is a counted skip, never a guess.
