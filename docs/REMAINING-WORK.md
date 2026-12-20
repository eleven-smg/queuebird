# Remaining work — audited 2026-12-20

This is the complete list of what is **not finished**, taken from the shipped
build (`main`, manifest `0.18.2`, 888 tests) and the staged plan in
`REBUILD-PLAN.md`. Each item says what is missing, the steps to finish it, how
it will be proven, and what blocks it.

Status legend: **NOT STARTED**, **PARTIAL**, **CODE DONE / LIVE PENDING**.
Last audit: 2026-12-20.

Priority order is the owner's: Communities → proxy → DM bot, then the rest.

**Live-testing pause (2026-12-20):** the owner's test account `@winniegoonx`
was suspended, so **no new live X checks** run until a replacement account is
supplied. Work continues on code, tests, docs and local dry-runs only. The
proxy guard was already live-verified before the suspension
(`LIVE-CHECK-PROXY.md`).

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

## 2. Per-brand proxy — Stage 12 — DONE (guard verified live 2026-12-20)

Chrome cannot proxy per tab; the working model (owner decision) is **one
Chrome instance per brand**, each with its own `--user-data-dir` and
`--proxy-server`. Queuebird configures, displays and verifies that.

**Delivered**

1. `core/profiles.js`: optional `proxy` field `{ type: "http"|"socks5",
   host, port }`, validated (host shape, port 1–65535, no credentials,
   unknown keys refused). Deliberately outside `PROFILE_FIELDS`, so profile
   books written before this change still read.
2. Accounts workspace: **Proxy** select, **Proxy host**, **Proxy port**, an
   explanatory note, and two status rows — **Proxy** (configured) and
   **Browser proxy** (what Chrome reports).
3. `core/proxy.js` + `extension/dashboard/live.js`: reads
   `chrome.proxy.settings.get({})` (cached, refreshed on dashboard refresh and
   on `chrome.proxy.settings.onChange`) and gates **Post Now, Schedule all,
   Publish live, like/save runs, harvest and source harvest** with
   `proxy-match` / `no-proxy-required` allow and `proxy-mismatch`,
   `proxy-unverified`, `proxy-unknown`, `proxy-unsupported` refuse.
4. `scripts/brand-launcher.js`: prints (or `--write`s) the per-brand
   `"chrome" --user-data-dir="…" --proxy-server="type://host:port"` command.
5. `tests/proxy.test.js` (10) + `tests/profiles-proxy.test.js` (6) +
   `tests/brand-launcher.test.js` (4); manifest test allow-list updated with
   the reason for the new `proxy` permission.
6. Live check 2026-12-20 (`docs/LIVE-CHECK-PROXY.md`): proxy saved and rendered;
   bad host refused; **Post Now and harvest refused** with a proxy configured
   while Chrome reported `system`; proxy cleared to **Direct** → one real post
   published (`1 of 1 posted.`, audit `statusId 2129691368406524297`).

**Still open:** live allow path inside a real `--proxy-server` instance
(needs a working proxy and a second brand window) — unit-tested only.

**Risk, accepted:** MV3 `chrome.proxy` is per-profile, so the guard is the only
truthful enforcement; proxy credentials are unsupported by design.

---

## 3. DM reply bot — Stage 13 — PARTIAL (local done, live pending)

Reply **only** to incoming DMs; never send first; identify as automated.

**Done (verified 2026-12-20)**

- `core/dm-rules.js` (pure): rule model (any / contains / equals; sender any /
  follows-me), `{{sender}}`, `{{time}}`, automated label appended when absent
  (idempotent), max 10 rules, duplicate-name and unknown-placeholder refusal,
  add/update/remove/move, hostile-getter safe.
- `core/dm-reply.js` (pure): newest inbound message per thread only, never
  twice (replied-id log), per-thread cooldown, per-hour cap counted from the
  log, age limit, outbound messages never answered, corrupt log fails closed.
- `extension/dashboard/dm-model.js` + **DM Bot** workspace: rule editor, Up /
  Down / Edit / Enable / Remove, limits (max per hour 1–30, cooldown
  0–10080 min, age 1–720 h), dry run from a pasted scan JSON, replied log
  with Clear, live buttons disabled (`LIVE-CHECK-DM-BOT.md`).
- Tests: `tests/dm-rules.test.js` (11), `tests/dm-reply.test.js` (11),
  `tests/dm-model.test.js` (9), plus a browser smoke test
  (`browser-smoke/extension.cjs`) run green in the real unpacked extension.

**Still open**

1. Content script: scan `x.com/messages`, open a thread, read the newest
   inbound message, type the template, send, verify; strict pace + stop.
2. Dashboard live opt-in + confirmation + poll interval (min 5 min), wiring
   the real scanner into the same dry-run planner.
3. Live check with a second account that can DM in; record evidence or mark
   live pending honestly.
4. Mobile parity of the DM rules (later, Stage 14).

**Blocked by:** a second signed-in account for the live DM (or owner test),
and the live-testing pause after the test account was suspended.

---

## 4. Analytics — Stage 11 — PARTIAL (local done, live fetch pending)

**Done (verified 2026-12-20)**

- `core/analytics.js` (pure): strict post parser, engagement (likes + reposts +
  replies), summary totals with honest views, threshold filter + sort for Best
  posts, day×hour heatmap in a supplied offset (fixed number or per-timestamp
  function for DST), ranked best times, CSV rows. Max 5000 posts; hostile
  getters fail closed.
- `extension/dashboard/analytics-model.js`: stored record `analytics:<handle>`
  (`{version, handle, savedAt, threshold, posts}`), corrupt record refused,
  paste parser, IANA zone → offset resolver via `Intl` (unknown zone falls
  back to UTC with `resolvedZone: false`), report assembly.
- **Analytics** workspace (10th): stats (Posts, Engagement, Avg / post, Views),
  pasted-scan Build report, minimum-likes threshold + Apply threshold, Best
  posts table, Best times heatmap + top slots, Export CSV, live fetch buttons
  disabled (`LIVE-CHECK-ANALYTICS.md`).
- Tests: `tests/analytics.test.js` (11), `tests/analytics-model.test.js` (8),
  browser smoke test in the built unpacked extension, green.

**Still open**

1. Content script: scroll the own profile's `/posts`, read each post's time and
   engagement labels (likes, reposts, replies, views if present), feed the
   existing `parsePosts`.
2. Wire **Fetch analytics** + **Stop** in the dashboard with the guardrails
   used by harvest (pace, stop, read-only).
3. Read-only live check on the replacement account (no writes) and record
   evidence; until then the buttons stay disabled.

**Blocked by:** the live-testing pause (no live X checks until a replacement
account is supplied). **Risk:** engagement text formats vary (e.g. `1.2K`,
`1M`, localized labels).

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
- `npm run verify` green before every commit (baseline **888**).
- Never print credentials, cookies or tokens.
- **Test captions must look like normal posts** — plain, boring, plausible
  content for the account, no jokes about automation, bans, bans-adjacent
  words, "test", "check", "bot", "scheduler", or anything that reads as
  suspicious if a human or a reviewer sees it on the timeline. If a test needs
  unusual text, **ask the owner first**. Posting is done by the owner's own
  scheduler on a real account, so the text is public and permanent.
- A live check that cannot be run is recorded as "live pending", never as
  "done".
