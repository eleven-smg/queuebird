# Remaining work — audited 2026-12-19

This is the complete list of what is **not finished**, taken from the shipped
build (`main`, manifest `0.18.2`, 818 tests) and the staged plan in
`REBUILD-PLAN.md`. Each item says what is missing, the steps to finish it, how
it will be proven, and what blocks it.

Status legend: **NOT STARTED**, **PARTIAL**, **CODE DONE / LIVE PENDING**.
Last audit: 2026-12-19.

Priority order is the owner's: Communities → proxy → DM bot, then the rest.

---

## 1. Communities scheduling — Stage 10 — PARTIAL (planner built; live posting blocked)

The owner wants Communities schedulable, with collections and per-session
allocation. The legacy userscript records that X's native scheduler could not
schedule community posts (2026), which must be re-probed, not assumed.

**Done (2026-12-19, verified in the built dashboard — `LIVE-CHECK-COMMUNITIES.md`):**

- `core/communities.js` (pure): collections (max 5, 50 communities each),
  id/URL parsing for `x.com/i/communities/<id>` and
  `x.com/<handle>/communities/<id>`, session→collection map, staggered
  allocation with per-community cap (max 10) and no-repeat memory.
- Unit tests: `tests/communities.test.js` (13) +
  `tests/communities-model.test.js` (5).
- Storage `communities:<handle>` (read/write via the worker) and
  `communities-done:<handle>` (read by the planner; writer waits for live posting).
- Communities workspace in `docs/prototype/shell.html` + `live.js` wiring:
  collections editor, session mapping, **Build community plan**, plan table,
  summary stats, remove.
- Live probe 2026-12-19 (`LIVE-CHECK-COMMUNITIES-PROBE.md`):
  - Community pages exist with a **Join** button and a **Post** link.
  - Clicking **Post** as a non-member shows *"To post, you must first become a
    member."*
  - Clicking **Join** on two different public communities is refused:
    *"Sorry, you can't join right now. Your account state is not valid."*
    (account-level block on `@winniegoonx`).
  - `/compose/post` has **no audience / community selector**.

**Remaining (blocked until an X account that can join a community is available):**

5. Content script: community composer automation (open community → compose →
   caption + link → Post) with handle identity check and read-back verify.
6. **Live probe with a member account:** open that community's composer and
   record whether "Schedule post" exists and whether the picker accepts a time.
   This decides scheduled handoff vs. documented post-now fallback.
7. Live check: one real community post (opt-in), then the plan/done memory
   proves no repeat; then enable the two disabled buttons in the workspace and
   rerun `npm run verify`.

**Blocked by:** a signed-in X account that X allows to join a public community.
**Risk:** X DOM for community compose is still unmapped.

---

## 2. Per-brand proxy — Stage 12 — NOT STARTED

Chrome cannot proxy per tab; the working model (owner decision) is **one
Chrome instance per brand**, each with its own `--user-data-dir` and
`--proxy-server`. Queuebird must configure, display and verify that.

**Steps**

1. `core/profiles.js`: optional `proxy` field `{ type: "http"|"socks5",
   host, port }`, validated (host shape, port 1–65535, no credentials).
2. Accounts workspace: proxy inputs, only enabled for client/brand profiles;
   validation message; "direct / proxied" indicator in the status strip.
3. Extension: read the browser's effective proxy (`chrome.proxy.settings.get`,
   needs the `proxy` permission) and **refuse live runs when the active proxy
   does not match the profile's configured proxy** (reason
   `proxy-mismatch`) — this is the honest guard, because the extension cannot
   change the browser proxy per account.
4. Launcher helper `scripts/brand-launcher.js` + docs: creates one shortcut per
   brand (`--user-data-dir=... --proxy-server=...`), prints the exact command.
5. Bypass list for GitHub/Copilot hosts documented (matches `opencode` setup).
6. Tests for validation + mismatch guard; docs; live check of the mismatch
   refusal in a harness instance (proxy set vs. not set).

**Blocked by:** nothing. **Risk:** MV3 `chrome.proxy` is per-profile, so the
guard is the only truthful enforcement.

---

## 3. DM reply bot — Stage 13 — NOT STARTED

Reply **only** to incoming DMs; never send first; identify as automated.

**Steps**

1. `core/dm-rules.js` (pure): rule model (match: any / keyword contains /
   keyword equals; sender filter: any / follows me), template with
   `{{sender}}`, `{{time}}`; max 10 rules; validation.
2. `core/dm-reply.js` (pure): given scanned threads/messages + rules + a
   replied-message-id set, decide which messages get which reply; never twice;
   per-hour cap.
3. Content script: scan `/messages`, open unread threads, read last inbound
   message id/text, type template, send, verify; strict pace + stop.
4. Dashboard **DM Bot** workspace: rules editor, templates, dry-run default,
   live opt-in + confirmation, poll interval (min 5 min), replied log, stop.
5. Safety: reply-only, no first contact, automated label guidance, max
   replies/hour, stop halts immediately.
6. Tests; live check needs a second account to DM in (if unavailable, record
   dry-run evidence and mark live pending honestly).
7. Docs: FEATURE-GUIDE §DM Bot, ROADMAP, evidence file.

**Blocked by:** a second signed-in account for the live DM (or owner test).

---

## 4. Analytics — Stage 11 — NOT STARTED

**Steps**

1. `core/analytics.js` (pure): aggregate own posts (time, likes, reposts,
   replies, views), threshold filter, day×hour heatmap, CSV rows.
2. Content script: scroll own profile `/posts` and read engagement labels.
3. **Analytics** workspace: Fetch, best-posts table, heatmap, threshold input,
   Export CSV.
4. Tests; read-only live check on `@winniegoonx` (no writes).

**Blocked by:** nothing. **Risk:** engagement text formats vary.

---

## 5. Photo pool + Mix Pics — Stage 7 — NOT STARTED

**Steps**

1. `core/photo-pool.js` (pure): parked photo list, rotation, mix ratio with
   link posts.
2. Storage + Library "Parked photos" panel.
3. Content script: attach a photo to the composer (file input / DataTransfer),
   verify the preview appears before submitting.
4. Tests; live check with one photo post.

**Blocked by:** nothing. **Risk:** file-input automation in MV3 content
scripts is the fragile part.

---

## 6. Caption extras — Stage 6 — PARTIAL

Weighted pool + per-run assignment are built and live-proven (Post Now,
Schedule all). Missing:

1. Per-media captions (caption tied to a photo/video item).
2. Caption-only posts (no link).
3. Own-media rotation (cycle the owner's own media across slots).

**Steps:** extend `core/caption-pool.js` (media key + caption-only mode +
rotation cursor), tests, Publish/Plan UI, live check.

---

## 7. General queue + multi-account — Stage 5 — PARTIAL

**Steps**

1. Shared queue record across profiles with tags and status.
2. Cross-account reuse tracking (same source post, different accounts).
3. Staggered scheduling across accounts.
4. Export/import of the queue (JSON), tested round-trip.
5. Status strip `Queued` becomes real.

**Blocked by:** nothing. **Risk:** storage revision races across profiles.

---

## 8. Cleanup workspace execution — Stage 8 — PARTIAL

Harvest-time unlike/unbookmark is built and live-proven. The standalone
Cleanup workspace is still preview-only with disabled buttons.

**Steps**

1. Scan likes/bookmarks from the open tab (reuse the verified harvest reader).
2. Apply the 5 rules (older than N days, unliked by owner, unavailable,
   duplicate, tag) to build a candidate list.
3. Save-proof: refuse anything not in the Library.
4. Live unlike/unbookmark with the verified rails (pace, 3-strike stop, stop
   button); delete stays behind a typed confirmation.
5. Resume an interrupted cleanup.
6. Tests + live check.

---

## 9. Wrapper → original resolution — M4 exit — NOT STARTED

`core/wrapper.js` exists; the adapters do not yet resolve quote/repost wrappers
to the original status and store provenance.

**Steps:** call the resolver during harvest, store `originalId`/`wrapperOf`,
show it in the Library, tests, live check on a quote post.

---

## 10. Release hardening — M7 — PARTIAL

**Steps**

1. Version visible in the dashboard (manifest + UI).
2. Storage migration for every new key (`communities`, `dm`, `analytics`).
3. Auto-update path documented and verified for the userscript; extension
   preview channel install documented.
4. Legacy build deprecation notice.
5. Accessibility pass (axe critical = 0) on all workspaces.
6. Clean-clone verification (`npm ci && npm run verify`) recorded.

---

## 11. Mobile userscript parity — Stage 14 — NOT STARTED

The userscript in `src/x-bulk-scheduler.user.js` is the legacy build. New
features (sessions, Schedule all, Post Now, cleanup boxes, like/save, and the
three features above) are extension-only.

**Steps:** bundle the new core modules, port each adapter (storage, harvest,
publish, cleanup, engage, communities, analytics, DM), responsive panel,
auto-update URL, live check on Firefox Android / Kiwi.

**Blocked by:** a mobile device/browser to test on.

---

## 12. Docs and tour refresh — PARTIAL

- `docs/tour/onboarding.html` has 13 screenshots from before Post Now,
  Schedule all, the cleanup boxes and the like/save card.
- ✅ Fixed 2026-12-19: `FEATURE-GUIDE.md` status table (now §13) refreshed and
  new §8 Communities added; ROADMAP status board updated.
- Still to do: regenerate the tour with screenshots of the new workspaces.
  Every new workspace needs a guide section + tour step.

---

## Standing rules for every item

- Evidence is the only completion mark: test output, live URL/id, or a
  recorded browser observation.
- `npm run verify` green before every commit (baseline **800**).
- Never print credentials, cookies or tokens.
- A live check that cannot be run is recorded as "live pending", never as
  "done".
