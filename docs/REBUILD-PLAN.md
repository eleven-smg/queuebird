# Queuebird — Staged Rebuild Plan

**Generated:** 2026-12-05  
**Scope:** Full rebuild of the bulk scheduling product per owner's 2026-12-05 corrections.  
**Baseline:** `main` @ v0.18.2 — 15 pure `core/` modules (673 tests), Chrome MV3 extension dashboard (7 workspaces), legacy Tampermonkey userscript v0.13.x with full feature set.  
**Fixed owner decisions (non-negotiable):**
- Both mobile (Tampermonkey) and desktop (Chrome MV3) are in scope; **PC is first** if forced to choose.
- **Queue** = harvested + shuffled + selected list next to be scheduled; **Post Now** draws from queue, harvesting only when empty.
- **Unbookmark/unlike runs DURING harvest** right after each successful harvest, trickled.
- **Like/save/unbookmark tool** starts from current on-screen position, runs N items, no cap, always a stop button.
- **Proxy** for client/brand accounts only; personal accounts no proxy.
- **Communities must be schedulable** (or best achievable fix documented).
- **DM reply bot** is last in scope.
- **Nothing dropped**; safety policy now permits these tools.
- **Rerun all tests** (currently 673 pass, 2026-12-05).

---

## 1. What Already Exists and Can Be Reused

| Module / Area | Capability | Reuse Verdict | Notes |
|---|---|---|---|
| `core/availability.js` | State machine: `available` / `unavailable` / `unknown` with evidence | **Full reuse** | Pure, tested, used by library-model and plan |
| `core/url.js` | Parse/validate X status URLs, extract IDs, media suffix, canonical form | **Full reuse** | Pure, 15 tests, rejects malformed without normalising |
| `core/storage.js` | Revision-safe key/value with adapter, migration, subscribe | **Full reuse** | Pure, 20 tests; adapter needed per platform |
| `core/queue.js` | Dedupe by aliases (statusId, original, wrapper), merge, `scopeKey(base, account)` | **Full reuse** | Pure, 15 tests; core of per-account + general queue |
| `core/plan.js` | Future-only slots, daily cap, spacing/drip, window start/end, reservations, DST-safe day jumps | **Full reuse** | Pure, 21 tests; preset parsing and session model are new |
| `core/spread.js` | Seeded spread shuffle: group by N, shuffle within groups, deal round-robin | **Full reuse** | Pure, 6 tests; free shuffle is a one-liner on top |
| `core/profiles.js` | Profile book: normalized handles, IANA zones, warm-up stage, limits, status, ordered list, import/export | **Full reuse** | Pure, 26 tests; identity guard blocks unknown/mismatched |
| `core/warmup.js` | Warm-up plan (1–365 days), day status vs caps, record action, CSV report | **Full reuse** | Pure, 26 tests; enforcement is in `ratelimit` |
| `core/ratelimit.js` | Defaults: posts 48/day, likes 50/run/80/day/1.8s, cleanup 25/run; downward-only overrides, cooldown, breaker | **Full reuse** | Pure, 33 tests; no clock — caller passes `now` |
| `core/log.js` | Bounded structured audit log (300 default, 10k max), seq-owned, query/export | **Full reuse** | Pure, 24 tests; adapter wiring pending |
| `core/selectors.js` | Versioned X DOM selectors (harvest, composer, picker, account, cleanup), probe, overrides | **Full reuse** | Pure, 22 tests; defaults from 2026-12-01 live probe |
| `core/cleanup.js` | Cleanup plan (unlike/unbookmark/delete), proof-gated, ledger, audit entries, dry-run default | **Full reuse** | Pure, 27 tests; execution adapter is new |
| `core/composer.js` | Composer insert (no append), verify content (detects duplication), verify scheduled instant, publish guard (one-shot), preview payload | **Full reuse** | Pure, tested; live path fixture-tested, live X once |
| `core/harvest.js` | Read-only DOM extraction: article → `{href, text, hasVideo, hasPhoto}`, limit 50/200 | **Partial reuse** | Core extractor is solid; **scrolling, next-N, resume checkpoint, harvest-time unbookmark are new** |
| `core/sync.js` | Reconciliation for missed/delayed/duplicated/reordered events, revision wins, scoped keys | **Full reuse** | Pure, 12 tests; multi-tab/multi-account wiring pending |
| Extension: Accounts workspace | Profile book UI, identity check, warm-up editor, guardrails preview, export/import | **Full reuse** | 22 + 17 + 8 tests; live account switching unverified |
| Extension: Sources workspace | Read-only harvest of open tab (max 50), sends to Library | **Partial reuse** | Harvest adapter exists; **scroll/next-N/resume UI and automation are new** |
| Extension: Library workspace | Per-profile table, filters (availability/media/used), used flag, remove, clear, send IDs to Plan | **Full reuse** | 500-item cap, availability from core; photo parking UI pending |
| Extension: Plan workspace | Preview calendar from pasted IDs + timing (presets, spread, window, cap), marks stale on settings change | **Partial reuse** | Plan math is core; **preset UI, session model, batch handoff to X are new** |
| Extension: Publish workspace | One caption + link + time → preview → live (opt-in, identity-gated, one post per click) | **Partial reuse** | Core composer + picker automation exist; **batch loop from queue is new** |
| Extension: Cleanup workspace | Paste scan result, preview actionable vs blocked (unverified save), never executes | **Partial reuse** | Core cleanup plan/ledger exist; **scan-from-X + execution + stop button are new** |
| Extension: Settings workspace | Diagnostics, activity log, backup/restore (excludes Library), version readout | **Full reuse** | 20 + 7 tests; probe/selector download pending |
| Userscript: Harvest engine | Scrolls bookmarks/likes, next-N fast-forward, resume checkpoint, wrapper→original (DOM + syndication), photo opt-in | **Port to core + extension** | Logic exists in monolith; needs extraction to core modules + adapter |
| Userscript: Queue/General queue | Per-account pools, parked photo pool, Mix Pics, caption pool, caption-only, general queue (tagged), export/import | **Port to core + extension** | Storage keys differ; core queue/storage/profile modules cover the model |
| Userscript: Shuffle | Free shuffle + spread shuffle (seeded, logged) | **Full reuse via core** | `core/spread.js` is the engine; free shuffle is `items.sort(() => rng() - 0.5)` |
| Userscript: Community | Collections, per-session plan, live posting (not scheduled) | **Port + scheduling fix** | Collections model exists; scheduler handoff for communities is new |
| Userscript: Like bot | Capped, paced, separate dry/live switch, 3–4s/item | **Partial reuse** | Logic exists; **new spec: start from current position, N items, no cap, stop button** |
| Userscript: Cleanup scan | 5 rules (all, firstN, pastWeek, linkDeadEmbed, liveMedia), harvest before delete | **Port + execution** | Core cleanup plan exists; scan-from-X and live delete are new |
| Userscript: Self-test / Probe / Inspect | 51 in-panel self-tests, probe downloads, DOM dump for selector repair | **Full reuse** | Valuable for regression; keep in userscript and extension |

---

## 2. Staged Rebuild Plan (Stages 0–14)

### Stage 0 — Test Baseline + Docs Truth-Up
**Goal:** Lock in a green baseline, update all docs to match owner's 2026-12-05 corrections, and make the test suite the gate for every later stage.

**User-visible outcome:** `npm test` passes (673+ tests). `ORIGINAL-BRIEF.md`, `REQUIREMENTS-AUDIT.md`, `FEATURE-INVENTORY.md`, `FEATURE-GUIDE.md`, `PROJECT-STATUS.md` all reflect the corrected scope. No code changes to product logic.

**Reused:** Entire existing test suite (673 Node + 51 in-panel).  
**New:** Doc updates only.  
**Dependencies:** None.  
**Safety limits/controls:** No product code touched.  
**Acceptance test (real X UI):** N/A — this is a docs + CI stage.  
**Estimated size:** S (1–2 days)

---

### Stage 1 — Harvest Engine with Scroll / Next-N / Resume + Harvest-Time Unbookmark
**Goal:** Build a production harvest loop that scrolls X's virtualised feeds (bookmarks `/i/history`, likes `/i/history/likes`, profile media, search results), collects N items with a resume checkpoint, resolves wrapper→original via Syndication CDN, and **unbookmarks/unlikes each item immediately after it is successfully harvested** (trickled to respect write rate limits).

**User-visible outcome:** In the Sources workspace (extension) and Harvest panel (userscript):
- "Harvest Next N" button with numeric input (default 100, no max cap).
- "Resume" continues from the last successfully harvested post (checkpoint stored per account per source).
- Live progress: items collected, duplicates skipped, unbookmarks/unlikes executed, rate-limit pauses shown.
- Stop/Interrupt button always visible and responsive.
- Harvest log shows per-item outcome (collected / duplicate / unavailable / unbookmarked / unliked / error).

**Reused vs New:**
| Piece | Status |
|---|---|
| `core/harvest.js` collect() | Reused (read-only extraction) |
| `core/url.js` parseStatusUrl | Reused (canonical URL + ID) |
| `core/availability.js` classify | Reused (media wins) |
| `core/queue.js` dedupe + scopeKey | Reused (per-account pool) |
| `core/selectors.js` harvest selectors | Reused (versioned, probe-validated) |
| `core/ratelimit.js` checkAction + recordUse | Reused (write pacing for unbookmark/unlike) |
| `core/log.js` appendEntry | Reused (audit trail) |
| `core/storage.js` | Reused (checkpoint persistence) |
| **Scroll controller** | **New** — virtualised feed scroll, "load more" detection, end-of-feed detection |
| **Next-N fast-forward** | **New** — skip known IDs quickly using checkpoint |
| **Resume checkpoint** | **New** — store `{source, lastStatusId, lastScrollPosition, timestamp}` per account |
| **Wrapper→original resolver** | **New in core** — port userscript's Syndication CDN lookup (`cdn.syndication.twimg.com/tweet-result`) |
| **Harvest-time unbookmark/unlike** | **New** — click X's bookmark/like button on the harvested article immediately after collection, trickled via `ratelimit` |
| **Stop/Interrupt button** | **New** — abort controller shared across scroll, network, and unbookmark loops |
| Extension Sources UI | Extended — add N input, resume checkbox, progress bar, stop button |

**Dependencies:** Stage 0 (baseline). Selectors must be current (probe on 2026-12-01; re-probe if X changed).  
**Safety limits/controls:**
- Default N = 100; user can enter any positive integer (no hard cap).
- Unbookmark/unlike trickled: `ratelimit` defaults 25 cleanup/run, 1.8s spacing for likes.
- Stop button halts scroll, network, and unbookmark loops; checkpoint saved on stop.
- Dry-run toggle: when ON, harvest collects but does **not** click unbookmark/unlike.
- Identity gate: harvest only runs when detected handle matches active profile.
- Max concurrent network requests: 1 (sequential Syndication lookups).

**Acceptance test (real X UI):**
1. Open X on a bookmarks page with 200+ video posts (some wrapped/re-shared).
2. Run "Harvest Next 50" with dry-run OFF.
3. Verify: 50 items collected, checkpoint saved, 50 unbookmarks executed (check X bookmarks list — items gone), no duplicates, wrapped posts resolved to original IDs.
4. Click "Harvest Next 50" again → resumes from checkpoint, collects next 50, unbookmarks them.
5. Click Stop mid-run → run halts, checkpoint saved, resume picks up correctly.
6. Repeat on Likes page → unlikes executed, items removed from Likes.
7. Repeat on a profile's Media tab → harvest works, no unbookmark/unlike (not bookmarked/liked by default).
8. Verify audit log entries: one per item with outcome, timestamp, rate-limit waits shown.

**Estimated size:** L (2–3 weeks)

---

### Stage 2 — Queue + Shuffle (Free and Session Spread)
**Goal:** Wire the harvested items into a **Queue** (the harvested + shuffled + selected list next to be scheduled) with both shuffle modes, and make the Queue the single source of truth for all posting.

**User-visible outcome:** In the Library/Plan workspaces (extension) and Queue panel (userscript):
- "Queue" tab shows the ordered list of posts that will be scheduled next.
- "Free Shuffle" button → fully random reorder (Fisher–Yates, seeded for reproducibility).
- "Spread Shuffle" button → input group size (default 15), seeded round-robin deal (core/spread.js), log seed.
- "Select for Queue" / "Deselect" per item and bulk.
- Queue order persists across sessions; re-shuffle invalidates any generated plan (plan must be rebuilt).
- General Queue (browser-wide) visible alongside per-account queue; tagged items (all/niche/longform) pullable into any account.

**Reused vs New:**
| Piece | Status |
|---|---|
| `core/queue.js` dedupe, merge, scopeKey | Reused (per-account + general queue keys) |
| `core/spread.js` spread() | Reused (session spread) |
| `core/storage.js` | Reused (queue persistence) |
| `core/log.js` | Reused (shuffle audit) |
| **Queue data model** | **New** — `{items: [{statusId, source, selected, addedAt, tags}], general: [...], version}` |
| **Free shuffle** | **New** — one-liner on Queue items, seeded RNG, logged |
| **Spread shuffle UI** | **New** — groupSize input, seed display, apply button |
| **Queue → Plan handoff** | **New** — "Send to Plan" pushes selected Queue items to Plan workspace |
| **General Queue UI** | **New** — tag filter (all/niche/longform), push/pull buttons per account |
| **Queue persistence** | **New** — scoped storage key `queue::<handle>` + `queue::general` |

**Dependencies:** Stage 1 (harvest produces items with IDs, sources, media kind).  
**Safety limits/controls:**
- Queue max 500 items per account (matches Library cap).
- Shuffle only operates on `selected: true` items.
- Re-shuffle clears any existing Plan slots for those items (plan rebuild required).
- General Queue tags are advisory; no enforcement.

**Acceptance test (real X UI):**
1. Harvest 100 items on Account A → verify 100 in Queue (selected).
2. Free Shuffle → order changes, seed logged, re-shuffle with same seed reproduces order.
3. Spread Shuffle groupSize=10 → verify round-robin pattern (group 0 item, group 1 item, …), adjacentSameGroup count matches core/spread.js output.
4. Deselect 10 items → they stay in Queue but excluded from Plan.
5. "Send to Plan" → Plan workspace receives exactly the selected IDs.
6. Switch to Account B → "Pull from General" with tag "niche" → items appear in Account B's Queue, tagged, deduped against posted/queued.
7. Verify cross-browser: export from Firefox, import in Brave → General Queue items transfer with tags.

**Estimated size:** M (1–2 weeks)

---

### Stage 3 — Plan/Timetable with Presets + Batch Handoff to X Scheduler
**Goal:** Build the full timetable (days → sessions → slots) with presets, connect the Plan workspace to the Queue, and implement **batch handoff**: the Plan workspace generates the full week of slots and hands each post to X's native scheduler in a loop (one composer insert + picker + submit per post), respecting rate limits and the publish guard.

**User-visible outcome:** In the Plan workspace (extension) and Plan panel (userscript):
- Preset selector: `12×4` (12 posts/session × 4 sessions/day), `10×5`, `Custom`.
- Daily start time (HH:MM, profile timezone), drip spacing (gap minutes), days ahead (1–30), daily cap (hard ceiling).
- Window start/end (optional, e.g., 09:00–22:00).
- "Build Plan" → preview calendar with exact slots (day, time, statusId), colour-coded by availability.
- "Schedule All" (live, opt-in) → runs the batch: for each slot in order, inserts caption+link, opens picker, sets day/time, confirms, clicks Schedule, verifies chip, locks guard, moves to next. Progress bar with per-post status.
- Stop button halts the batch; already-scheduled posts stay scheduled; remaining slots stay in Plan.
- Plan marked stale if Queue, settings, or reservations change.

**Reused vs New:**
| Piece | Status |
|---|---|
| `core/plan.js` buildPlan() | Reused (slot math, daily cap, window, reservations, DST-safe) |
| `core/spread.js` | Reused (spread shuffle applied before build) |
| `core/composer.js` planComposerInsert, verifyComposerContent, verifyScheduledInstant, createPublishGuard, buildPublishPreview | Reused (decision layer for each post) |
| `core/ratelimit.js` | Reused (pre-check per post, recordUse on success) |
| `core/profiles.js` identityGuard | Reused (block if handle mismatch) |
| `core/log.js` | Reused (per-post audit entries) |
| `core/selectors.js` composer + picker selectors | Reused (versioned, probe-validated) |
| Extension content.js publish flow | Reused (one-post live path) — **extended to loop** |
| Extension Plan workspace preview | Reused (calendar view) — **extended with presets, session model, batch button** |
| **Preset parser** | **New** — `12x4` → `postsPerSession=12, sessionsPerDay=4`; custom fields |
| **Session model** | **New** — sessions are time windows within a day; drip spacing overrides sessions when >0 |
| **Batch scheduler loop** | **New** — orchestrates per-post publish, rate-limit waits, stop handling, progress reporting |
| **Plan stale detection** | **New** — compare Queue version, settings hash, reservations hash; mark stale, block Schedule All until rebuild |
| **Caption selection per post** | **New** — draw from caption pool (Stage 6) or per-media caption (Stage 6) during batch |

**Dependencies:** Stage 2 (Queue provides selected items in order). Stage 6 (caption pool) can be parallel but batch loop needs caption draw.  
**Safety limits/controls:**
- Dry-run default: "Build Plan" only previews; "Schedule All" requires explicit live checkbox + confirmation string `publish @handle`.
- Per-post rate-limit check via `ratelimit.checkAction('posts', …)` before each composer insert.
- Publish guard: one attempt per post; if `submitted` or `unknown`, guard locks — no retry for that post.
- Daily cap enforced by `plan.js` (hard ceiling) and `ratelimit` (day cap).
- Stop button: sets abort flag; current post completes (or aborts cleanly), loop exits, progress saved.
- Max batch size per run: 48 posts (daily cap default); user can raise cap downward only.
- Identity gate re-checked before each post.

**Acceptance test (real X UI):**
1. Harvest 50 items → Queue → select all → Spread Shuffle (groupSize=10) → Send to Plan.
2. Set preset `10x5`, start 09:00, gap 30, days ahead 3, cap 20, window 09:00–21:00.
3. Build Plan → verify 3 days × 20 slots = 60 slots (capped at 20/day), times at 09:00, 09:30, 10:00…, all in WAT.
4. Dry-run: Schedule All (dry-run ON) → preview shows 60 payloads, no X calls, composer untouched.
5. Live run (opt-in): Schedule All → watch 5 posts schedule: composer inserts, picker sets day/time, chip verifies, submit clicks, guard locks. Verify in X's "Unsent Posts" / scheduled list: 5 posts at correct times.
6. Stop after 3 posts → remaining 2 posts stay in Plan with slots; re-run Schedule All → schedules remaining 2.
7. Change start time to 10:00 → Plan marked stale; Schedule All blocked until Rebuild.
8. Verify audit log: 5 entries with `type: publish`, `level: info`, `data: {statusId, at, handle, outcome}`.

**Estimated size:** L (2–3 weeks)

---

### Stage 4 — Post Now
**Goal:** One-tap posting session that draws from the **Queue** (harvested + shuffled + selected), falling back to a fresh harvest **only when the Queue is empty**. Posts immediately with jittered spacing, counts against live daily cap.

**User-visible outcome:** In the Publish workspace (extension) and Post Now button (userscript):
- "Post Now" button (prominent).
- If Queue has selected items: consumes them in order (FIFO), one at a time, with jittered gap (configurable, default 2–5 min).
- If Queue empty: triggers a harvest (Stage 1) for N items (configurable, default 20), then posts those.
- Live progress: posting X of Y, next at HH:MM, stop button.
- Counts against daily cap and rate limits; respects profile limits.

**Reused vs New:**
| Piece | Status |
|---|---|
| Stage 3 batch loop | Reused (same per-post publish logic) |
| Stage 1 harvest | Reused (fallback harvest) |
| `core/ratelimit.js` | Reused (cap/check/record) |
| `core/queue.js` scopeKey | Reused (Queue storage) |
| **Post Now orchestrator** | **New** — Queue-first logic, fallback harvest, jittered spacing, stop button |
| **Jittered gap** | **New** — random ±30% around configured gap |
| **Queue consumption** | **New** — mark items `used: true` in Library, remove from Queue as posted |

**Dependencies:** Stage 1 (harvest), Stage 2 (Queue), Stage 3 (publish loop).  
**Safety limits/controls:**
- Same as Stage 3: dry-run default, live opt-in, confirmation string, publish guard, identity gate, daily cap.
- Fallback harvest respects Stage 1 limits (N configurable, unbookmark/unlike trickled).
- Jitter: `gapMinutes * (0.7 + 0.6 * random())` — seeded per session.

**Acceptance test (real X UI):**
1. Queue has 10 selected items → Post Now → 10 posts scheduled at ~2–5 min intervals, Queue empties, Library marks used.
2. Queue empty → Post Now with fallback harvest N=5 → harvests 5, unbookmarks 5, posts 5.
3. Stop mid-run → halts, remaining Queue items intact, already-posted stay posted.
4. Daily cap hit → Post Now stops, shows "daily cap reached", resumes next day.

**Estimated size:** M (1 week)

---

### Stage 5 — General Queue + Multi-Account + Cross-Account Reuse
**Goal:** Full multi-account workflow: per-account pools, browser-wide General Queue with tags, cross-account scheduling with staggered timeframes (Account A this week, Account B next week, …).

**User-visible outcome:** In Accounts + Library workspaces (extension) and Account/Queue panels (userscript):
- Account switcher shows 10–20 stored profiles (handle, display name, timezone, status).
- "Add to General Queue" from any account's Queue: chooses tag (all / niche / longform), copies selected items to General Queue with source tag.
- "Pull from General Queue" into current account: filters by tag, skips already-posted/queued IDs, adds to local Queue.
- Cross-account schedule: Plan for Account A (this week) → when done, switch to Account B → Pull same links (tagged) → Plan for next week → repeat.
- Export/Import carries General Queue + tags across browsers (Firefox ↔ Brave ↔ Chrome).

**Reused vs New:**
| Piece | Status |
|---|---|
| `core/profiles.js` profile book | Reused (10–20 profiles, ordered, selected) |
| `core/queue.js` scopeKey, merge, dedupe | Reused (per-account + general keys) |
| `core/storage.js` | Reused (scoped keys, migration) |
| Extension Accounts workspace | Reused (profile list, switcher, editor) |
| Extension Library → Plan | Reused (send IDs) |
| **General Queue model** | **New** — `general::{items[], tags[], version}` in browser-wide storage |
| **Tag system** | **New** — `all` / `niche` / `longform` per item, filter on pull |
| **Cross-account scheduler helper** | **New** — "Schedule for Account X at offset N days" UI |
| **Export/Import General Queue** | **New** — include `general` in JSON, merge on import |

**Dependencies:** Stage 2 (Queue + General Queue model), Stage 3 (Plan per account).  
**Safety limits/controls:**
- Profile limit: 20 accounts (configurable, default 10).
- Identity gate enforced on every account switch + publish.
- General Queue max 2000 items (browser-wide).
- Cross-account reuse: same statusId can be scheduled on multiple accounts at different times; each account's `postedIds` tracks independently.

**Acceptance test (real X UI):**
1. Create 3 profiles (A, B, C) in extension → switch between them, verify identity gate blocks wrong account.
2. Harvest 20 items on A → Add to General (tag "niche") → Switch to B → Pull "niche" → 20 items in B's Queue.
3. Plan A for this week (7 days) → Schedule All live → verify 20 posts on A's scheduled list.
4. Plan B for next week (offset 7 days) → Schedule All live → verify 20 posts on B's scheduled list at later dates.
5. Export from Chrome → Import in Firefox → General Queue items + tags present.
6. Verify dedupe: same item pulled into B twice → only one queued.

**Estimated size:** M (1–2 weeks)

---

### Stage 6 — Captions Pool / Per-Media Captions / Caption-Only Posts + Own-Media Rotation
**Goal:** Complete caption system: random pool with non-repeating draw + reshuffle, per-media caption pairs (`mediaFile | caption`), caption-only posts (text only, scheduled from pool), and own-media scheduler that rotates unused clips until all used then reshuffles.

**User-visible outcome:** In the Captions workspace (new, extension) and Captions panel (userscript):
- Caption Pool: textarea (one per line), "Shuffle Pool" button, draw counter, "Reset Pool" button.
- Per-Media Captions: file import (CSV/TSV: `filename|caption`), mapping table, fallback to pool for unpaired files.
- Caption-Only Posts: "Add N Caption-Only Posts" → draws N captions from pool, creates text-only queue items.
- Own Media: folder/upload → media list → "Schedule Own Media" → rotates unused, reshuffles when exhausted, each gets caption from pool or per-media mapping.
- During batch scheduling (Stage 3/4): each post draws caption automatically (per-media > pool > empty).

**Reused vs New:**
| Piece | Status |
|---|---|
| `core/queue.js` scopeKey | Reused (caption pool storage per account or shared) |
| `core/storage.js` | Reused (caption pool persistence) |
| Userscript caption pool logic | Ported to core — non-repeating draw, reshuffle on exhaust |
| **Caption pool core module** | **New** — `core/captions.js`: pool state, draw, reshuffle, per-media map, caption-only item creation |
| **Own-media scheduler** | **New** — rotation state, reshuffle trigger, integration with Plan batch |
| **Caption UI workspace** | **New** — pool editor, per-media import, caption-only builder, own-media manager |
| **Batch caption draw** | **New** — Stage 3/4 loop calls caption module per post |

**Dependencies:** Stage 3 (batch loop needs caption draw). Can parallel Stage 5.  
**Safety limits/controls:**
- Caption pool max 10,000 chars total; per-caption max 280 chars (X limit).
- Per-media map max 500 entries.
- Caption-only posts count against daily cap.
- Own media: user provides files; tool only schedules — no upload automation.

**Acceptance test (real X UI):**
1. Add 10 captions to pool → Schedule 5 posts → verify 5 distinct captions used, pool draw counter = 5.
2. Schedule 10 more → pool exhausts → reshuffles → next 5 captions distinct from first 5.
3. Import per-media CSV: `video1.mp4|Caption for video 1` → schedule that media → caption matches.
4. Add 3 caption-only posts → appear in Queue as text-only items → Schedule All → 3 text posts on X.
5. Own media: add 4 videos → Schedule Own Media for 2 days × 2/day → Day 1 uses 2 unused, Day 2 uses other 2, Day 3 reshuffles and repeats.

**Estimated size:** M (1–2 weeks)

---

### Stage 7 — Photo Pool + Mix Pics
**Goal:** Separate photo queue (parked pool), Mix Pics toggle to fold photos into the scheduling queue when ON, keep them parked when OFF.

**User-visible outcome:** In Library workspace (extension) and Library panel (userscript):
- "Photos" toggle in harvest: ON = collect `/photo/1` links, OFF = ignore photos.
- Parked Photo Pool tab: shows collected photos (thumbnails, source, date), not in main Queue.
- "Mix Pics" toggle: ON → photos merged into Queue (respecting shuffle), OFF → photos stay parked.
- Photo items in Queue show 📷 badge; scheduled photos go through X's native photo composer.

**Reused vs New:**
| Piece | Status |
|---|---|
| `core/harvest.js` hasPhoto | Reused (detection) |
| `core/url.js` media suffix | Reused (photo/1) |
| `core/queue.js` | Reused (queue items can have `media: 'photo'`) |
| Userscript photo parking + Mix Pics | Ported to core + extension |
| **Photo pool storage** | **New** — separate key `photos::<handle>` |
| **Mix Pics toggle + merge logic** | **New** — when ON, fold photos into Queue order (after shuffle) |
| **Photo UI in Library** | **New** — parked pool view, Mix Pics toggle, thumbnail preview |

**Dependencies:** Stage 1 (harvest photo opt-in), Stage 2 (Queue merge).  
**Safety limits/controls:**
- Photo pool max 500 items (separate from video queue).
- Mix Pics only affects Queue composition; does not change Plan math.
- Photos scheduled through X's native composer (same as video).

**Acceptance test (real X UI):**
1. Harvest with Photos ON → 20 videos + 10 photos collected → Library shows 10 in Parked Photos, 20 in Queue.
2. Mix Pics OFF → Build Plan → only 20 video slots.
3. Mix Pics ON → Rebuild Plan → 30 slots (videos + photos interleaved per shuffle).
4. Schedule All live → verify photos post as photos on X (not as video links).

**Estimated size:** S–M (1 week)

---

### Stage 8 — Cleanup / Delete Execution
**Goal:** Execute the cleanup scan (unlike, unbookmark, delete) with preview, confirmation, audit log, and stop button. Scan runs from X (profile posts), not pasted.

**User-visible outcome:** In Cleanup workspace (extension) and Cleanup panel (userscript):
- "Scan Profile" button → reads own profile posts (with scroll), applies 5 rules: `all`, `firstN`, `pastWeek`, `linkDeadEmbed`, `liveMedia`.
- Results table: each candidate shows rule, post preview, save-proof status (verified/unverified), action (unlike/unbookmark/delete).
- "Execute" button (requires confirmation) → runs actions trickled via `ratelimit`, stops on Stop button.
- Audit log: per-action entry with timestamp, outcome, error if failed.
- Durable-save proof: before unlike/unbookmark, verify the link is saved elsewhere (bookmark → general queue, like → harvested pool).

**Reused vs New:**
| Piece | Status |
|---|---|
| `core/cleanup.js` plan, ledger, audit, authorize | Reused (core engine) |
| `core/ratelimit.js` | Reused (cleanup 25/run, spacing) |
| `core/log.js` | Reused (audit entries) |
| `core/selectors.js` cleanup selectors | Reused (likeButton, bookmarkButton, deleteButton, tweetMenu) |
| Extension Cleanup workspace preview | Reused (preview model) — **extended with scan + execute** |
| **Profile scan from X** | **New** — scroll own profile `/media` or `/posts`, collect status IDs + media kind |
| **Rule engine** | **New** — 5 rules as pure functions over scanned items |
| **Save-proof verifier** | **New** — check General Queue / harvested pool / liked pool for the ID |
| **Live execution loop** | **New** — click unlike/unbookmark/delete via DOM, trickled, stoppable |
| **Stop button** | **New** — aborts loop, saves progress |

**Dependencies:** Stage 1 (scroll controller reused for profile scan), Stage 5 (General Queue for save-proof).  
**Safety limits/controls:**
- Dry-run default: Scan + Preview only. Execute requires explicit live checkbox + confirmation string `cleanup @handle`.
- Delete action: **only for confirmed-dead items** (`availability: unavailable` with media proof). Never executes on `unknown`.
- Rate limits: cleanup 25/run, 1.8s spacing (from `ratelimit` defaults).
- Stop button: halts current action, saves ledger, resume continues from next pending.
- Max scan depth: 500 posts (configurable).

**Acceptance test (real X UI):**
1. Scan own profile with rule `firstN=10` → 10 candidates shown, all `unverified-save` (not in General Queue).
2. Add 5 to General Queue → re-scan → those 5 show `verified-save`, actionable.
3. Execute unlike on 3 (live) → 3 unlikes performed, audit log shows 3 `info` entries, X Likes list shows them gone.
4. Execute unbookmark on 2 (live) → 2 unbookmarks, X Bookmarks list shows them gone.
5. Scan `linkDeadEmbed` → only confirmed-dead (media missing + tombstone) show as deletable.
6. Stop mid-execution → remaining candidates stay pending, resume continues.
7. Verify no delete executed on `unknown` items.

**Estimated size:** M (1–2 weeks)

---

### Stage 9 — Like / Save / Unbookmark From Current Position Tool
**Goal:** A tool that starts from the **current on-screen position** (not top of page), runs for N items (no max cap), with like / bookmark-save / unbookmark actions, always a stop button. Works on home feed, search results, profile pages.

**User-visible outcome:** In a new "Engage" workspace (extension) and panel (userscript):
- Action selector: `Like` / `Save (Bookmark)` / `Unbookmark`.
- N input: number of items to process (any positive integer, no cap).
- "Start" button → begins at current scroll position, processes visible items, scrolls as needed.
- Live progress: processed X of N, current action, rate-limit wait, stop button.
- Stop button halts immediately; progress saved (resume not required — user can re-run from new position).
- Pacing: ~3–4 seconds per action (human-like), via `ratelimit` spacing.

**Reused vs New:**
| Piece | Status |
|---|---|
| `core/ratelimit.js` | Reused (likes 50/run, 80/day, 1.8s; cleanup 25/run) |
| `core/selectors.js` | Reused (likeButton, bookmarkButton, article, statusLink) |
| `core/log.js` | Reused (audit) |
| `core/harvest.js` collect() | Reused (read-only extraction for preview) |
| **Engage orchestrator** | **New** — scroll-from-current, action loop, stop handling |
| **Current-position detector** | **New** — find first article at or below viewport center |
| **Action executors** | **New** — click like/bookmark/unbookmark on article, verify state change |
| **Engage UI workspace** | **New** — action selector, N input, start/stop, progress |

**Dependencies:** Stage 1 (scroll controller), Stage 8 (action executors similar).  
**Safety limits/controls:**
- Dry-run default: preview only (shows what would be liked/saved/unbookmarked).
- Live requires explicit opt-in + confirmation string `engage @handle`.
- Rate limits: likes 50/run, 80/day hard ceiling, 1.8s spacing; saves/unbookmarks 25/run.
- No max N — but UI warns at N > 500.
- Stop button: aborts mid-action, logs partial progress.
- Identity gate: only runs when detected handle matches active profile.

**Acceptance test (real X UI):**
1. Open Home feed → scroll down 20 posts → Engage: Like, N=10 → 10 likes executed from that position, not from top.
2. Open Search "cats" → Engage: Save, N=5 → 5 bookmarks from current search results.
3. Open Profile → Media tab → Engage: Unbookmark, N=8 → 8 unbookmarks from current position.
4. Stop at 3/10 → 3 actions done, 7 remaining, Stop responsive (<500ms).
5. Verify audit log: 10 entries with `type: engage`, `action: like|save|unbookmark`, `statusId`, `outcome`.
6. Rate limit hit → pauses, shows "rate limited, retry at HH:MM", resume continues.

**Estimated size:** M (1–2 weeks)

---

### Stage 10 — Community Collections + Scheduling Fix
**Goal:** Community posting that **can be scheduled** (not just post-on-login). Collections of communities, per-session allocation, handoff to X's community composer.

**User-visible outcome:** In a new "Communities" workspace (extension) and panel (userscript):
- Community Collections: named lists of community IDs/handles (max 50 per collection).
- Per-session allocation: assign a collection to each posting session (e.g., Session 1 → "Tech Communities", Session 2 → "Art Communities").
- Community Plan: for each session, allocate up to N queued links to the session's communities (round-robin or distributed).
- **Scheduling fix:** If X's native scheduler supports community posts → use it. If not → document the limitation and implement **post-on-login fallback** with a visible warning.
- Live community post: one tap = one real community post (composer → community selector → post), dry-run default.

**Reused vs New:**
| Piece | Status |
|---|---|
| Userscript community collections | Ported — `getCollections()`, `planCommunityPosts()` |
| `core/queue.js` | Reused (queue items can have `communities: []` field) |
| `core/plan.js` | Reused (session model) |
| `core/selectors.js` | Extended — community composer selectors (new) |
| **Community collection storage** | **New** — `communities::<handle>` or shared |
| **Session→collection mapping** | **New** — per-account, persisted |
| **Community composer automation** | **New** — detect community composer, select community, post |
| **Scheduler capability probe** | **New** — test if X's native scheduler accepts community posts |
| **Fallback: post-on-login** | **New** — queue community posts, execute on next login if scheduling impossible |

**Dependencies:** Stage 3 (Plan session model), Stage 6 (captions for community posts).  
**Safety limits/controls:**
- Dry-run default for community posts.
- Live community post: explicit opt-in, confirmation, one post per click (batch later if scheduling works).
- Rate limits: same as posts (48/day, spacing).
- Max 5 collections per account, 50 communities per collection.

**Acceptance test (real X UI):**
1. Create collection "Tech" with 3 community IDs → assign to Session 1.
2. Queue 6 items → Community Plan → 2 items per community allocated.
3. Probe: can X schedule community posts? → document result.
4. If schedulable: Schedule All → verify in X's scheduled list with community badge.
5. If not schedulable: Post Now (community) → executes on login → verify posts appear in communities.
6. Verify audit log: community posts logged separately with `type: community-publish`.

**Estimated size:** M–L (2 weeks + live X probing)

---

### Stage 11 — Analytics
**Goal:** Own-account analytics: best performing posts, best posting times, engagement thresholds (e.g., ≥5k likes), stored locally.

**User-visible outcome:** In a new "Analytics" workspace (extension) and panel (userscript):
- "Fetch Analytics" button → reads own profile posts (with scroll), collects: post time, likes, reposts, replies, views (if available), media type.
- Best Posts table: filter by engagement threshold (default 5k likes), sortable.
- Best Times heatmap: day-of-week × hour → average engagement.
- Export CSV for offline analysis.
- No external API, no spend — purely from public profile data.

**Reused vs New:**
| Piece | Status |
|---|---|
| `core/harvest.js` collect() | Reused (read own posts) |
| `core/url.js` | Reused (parse IDs) |
| `core/storage.js` | Reused (analytics cache) |
| **Analytics engine** | **New** — aggregation, heatmap, thresholds |
| **Analytics UI** | **New** — tables, charts (simple HTML/CSS), export |
| **Profile post scan** | **New** — scroll `/posts` or `/media`, collect engagement metrics |

**Dependencies:** Stage 1 (scroll controller for profile scan).  
**Safety limits/controls:**
- Read-only; no writes.
- Rate limited by X's scroll; pause between scrolls.
- Cache results 24h; "Refresh" forces re-scan.
- No authentication beyond open X tab.

**Acceptance test (real X UI):**
1. Fetch Analytics on account with 100+ posts → table populates with post time, likes, reposts, replies.
2. Set threshold 1000 likes → filter shows only posts ≥1000.
3. Heatmap shows peak engagement hours (e.g., weekdays 18:00–21:00).
4. Export CSV → opens in spreadsheet with correct columns.

**Estimated size:** M (1–2 weeks)

---

### Stage 12 — Proxy for Client/Brand Accounts
**Goal:** Per-account proxy configuration for client/brand accounts only (to keep account region stable). Personal accounts use no proxy.

**User-visible outcome:** In Accounts workspace (extension) and Accounts panel (userscript):
- Per-profile proxy field: `host:port` (optional, only for client/brand accounts).
- Proxy type: HTTP / SOCKS5 (no auth for v1; auth v2).
- When proxy set: all X network requests for that account route through proxy (harvest, publish, cleanup, engage).
- Proxy bypass for `api.github.com`, `github.com` (Copilot), and extension update checks.
- Visual indicator in status strip: 🟢 direct / 🔵 proxied.

**Reused vs New:**
| Piece | Status |
|---|---|
| `core/profiles.js` profile model | Extended — add optional `proxy` field |
| Extension Accounts workspace | Extended — proxy input, validation, indicator |
| **Proxy routing** | **New** — content script fetch interception via declarativeNetRequest (MV3) or background fetch proxy |
| **Proxy validation** | **New** — test connection on save, show latency |
| **Per-account fetch wrapper** | **New** — all network calls in adapters use account's proxy config |

**Dependencies:** Stage 5 (multi-account profiles).  
**Safety limits/controls:**
- Proxy **only** for client/brand accounts (profile field `isClient: true`).
- Personal accounts: proxy field hidden/disabled.
- No proxy rotation, no stealth — single static proxy per account.
- Proxy config stored locally; never synced.
- Bypass list hardcoded + user-extensible.

**Acceptance test (real X UI):**
1. Set proxy on client account → harvest runs → verify requests go through proxy (check proxy logs).
2. Personal account (no proxy) → harvest runs → direct connection.
3. Switch accounts → proxy context switches correctly.
4. Invalid proxy → save shows error, harvest fails gracefully with "proxy unreachable".

**Estimated size:** M (1–2 weeks)

---

### Stage 13 — DM Reply Bot
**Goal:** Automated DM replies based on rules (keywords, sender criteria), last in scope.

**User-visible outcome:** In a new "DM Bot" workspace (extension only — mobile not required):
- Rule builder: `IF` (sender follows me / is in list / keyword in message) `THEN` (reply with template / mark read / notify).
- Template variables: `{{sender}}`, `{{time}}`, custom.
- Dry-run default: shows matches without replying.
- Live: polls DM inbox (interval configurable, min 5 min), executes rules, logs all actions.
- Stop button pauses bot; resume continues.

**Reused vs New:**
| Piece | Status |
|---|---|
| `core/ratelimit.js` | Reused (DM rate limits) |
| `core/log.js` | Reused (audit) |
| `core/selectors.js` | Extended — DM inbox, message, reply composer selectors |
| **DM bot engine** | **New** — rule parser, poller, reply executor |
| **DM bot UI** | **New** — rule builder, template editor, log viewer |

**Dependencies:** Stage 12 (proxy for client accounts if DM bot runs on them).  
**Safety limits/controls:**
- Dry-run default; live requires explicit opt-in + confirmation.
- Rate limits: strict (X DM limits are aggressive).
- Max 10 rules per account.
- No auto-follow, no mass DM — reply-only to incoming.
- Stop button halts poller immediately.

**Acceptance test (real X UI):**
1. Create rule: "if message contains 'price' → reply with template 'Thanks for asking! Our prices start at $X.'"
2. Dry-run: send test DM from another account → bot detects, shows "would reply", no actual reply.
3. Live: enable bot → send test DM → bot replies within poll interval → verify reply in DM thread.
4. Stop bot → no further replies.

**Estimated size:** M (1–2 weeks)

---

### Stage 14 — Mobile Userscript Parity (Tampermonkey)
**Goal:** Feature parity between Chrome extension (desktop) and Tampermonkey userscript (Firefox Android, Brave, Kiwi). PC is first; mobile catches up.

**User-visible outcome:** Single generated userscript (`src/x-bulk-scheduler.user.js`) that includes:
- All core modules bundled.
- Userscript adapters for: storage (GM_*), harvest (scroll + next-N + resume), publish (composer + picker), cleanup, engage, communities, analytics, DM bot.
- UI panels for all workspaces (Accounts, Sources, Library, Plan, Publish, Cleanup, Engage, Communities, Analytics, DM Bot, Settings).
- Auto-update from GitHub raw URL (unchanged `@updateURL`).
- Install verified on Firefox Android, Brave, Kiwi (5 accounts per browser).

**Reused vs New:**
| Piece | Status |
|---|---|
| `core/` bundle | Reused (deterministic IIFE) |
| Build script | Reused (`scripts/build-userscript.js`) |
| Userscript adapters (storage, selectors, etc.) | Extended — cover all new stages |
| Legacy userscript UI | Replaced — new panel matching extension IA |
| **Mobile-specific harvest** | **New** — touch scrolling, viewport-aware |
| **Mobile publish** | **New** — X mobile web composer/picker automation |
| **Mobile UI** | **New** — responsive 360px, touch targets, bottom navigation |
| **Cross-browser General Queue** | **Reused** — export/import JSON carries queue |

**Dependencies:** All prior stages (core modules stable).  
**Safety limits/controls:**
- Same dry-run defaults, identity gates, rate limits.
- Mobile: no background execution; tab must be foreground.
- 5-account limit per browser enforced by UI (not code).

**Acceptance test (real X UI):**
1. Install userscript on Firefox Android → open X → panel loads → harvest 20 bookmarks → unbookmarks work.
2. Build Plan → Schedule All (dry-run) → preview correct.
3. Live Schedule All (opt-in) → posts scheduled on X mobile web.
4. Switch account → identity gate works.
5. Export on mobile → Import on desktop Chrome → General Queue transfers.
6. Verify auto-update: bump version → Tampermonkey offers update.

**Estimated size:** L (3–4 weeks)

---

## 3. Risk Register (Top 8 Risks)

| # | Risk | Likelihood | Impact | Specific Mitigation |
|---|---|---|---|---|
| 1 | **X DOM selector changes break harvest/publish/cleanup** | High | High | Versioned `core/selectors.js` with automated probe (`probeSelectors`); CI runs probe against saved HTML fixtures; on breakage, probe fails fast, selector override shipped in patch release; manual `Inspect` button dumps DOM for rapid repair. |
| 2 | **Account suspension/ban from automation** | Medium | Critical | Hard caps in `ratelimit` (downward-only overrides); dry-run default; identity gate prevents cross-account leakage; no mass follow/like; human-like pacing (3–4s); Stop button always visible; warm-up plans enforced; owner runs on own accounts only. |
| 3 | **X native scheduler rejects community posts** | High | Medium | Stage 10 probes scheduler capability first; if unsupported, post-on-login fallback is built and documented; community posts never block main queue. |
| 4 | **Composer text duplication (React re-render race)** | Medium | High | `core/composer.js` `planComposerInsert` aborts on non-empty draft; `verifyComposerContent` detects `duplicated`; publish guard locks after `submitted`; fixture test covers the race; live verification required per release. |
| 5 | **Timezone / DST errors in scheduled times** | Medium | High | `core/plan.js` uses IANA zones, `zonedToUtc` with DST-gap handling; `core/composer.js` `verifyScheduledInstant` compares picker chip to intended; live test on WAT (UTC+1, no DST) and a DST zone (e.g., Europe/London) in CI fixture. |
| 6 | **Cross-tab storage corruption (race conditions)** | Medium | Medium | `core/storage.js` revision-safe writes; `core/sync.js` reconciliation for missed/delayed events; `core/queue.js` `scopeKey` isolates accounts; integration tests for multi-tab; extension uses single worker. |
| 7 | **Rate-limit miscalculation causes silent overpost** | Low | High | `ratelimit.checkAction` called before **every** write (post, like, cleanup); `recordUse` only on success; hard ceiling enforced; audit log every action; dry-run never mutates counters. |
| 8 | **Mobile userscript broken by browser restrictions (Tampermonkey on Android)** | Medium | Medium | Test on Firefox Android, Brave, Kiwi per release; `browser-smoke/firefox-runtime.cjs` for Firefox desktop; userscript avoids APIs unavailable in mobile Tampermonkey (no `GM_xmlhttpRequest` for cross-origin without `@connect`); `@connect` declarations kept current. |

---

## 4. What We Will NOT Claim (Live Verification Required)

The following cannot be verified without a live X account, device, and network. For each, the exact live-check procedure is documented so the owner (or a tester) can verify.

| Stage | Claim Not Made Without Live Check | Live-Check Procedure |
|---|---|---|
| 1 | Harvest scrolls to end of 10k+ bookmarks list without missing items | Open X bookmarks with 500+ videos; run Harvest Next 500; count collected vs UI; verify checkpoint resumes correctly after browser close/reopen. |
| 1 | Wrapper→original resolution works on owner's actual wrapped posts | Owner bookmarks 5 known wrapped/re-shared posts; run harvest; verify stored `statusId` matches original (check via `x.com/author/status/ORIGINAL_ID`). |
| 1 | Unbookmark/unlike actually removes items from X's bookmarks/likes list | Harvest 10 items with dry-run OFF; open X bookmarks/likes list; verify the 10 are gone; audit log shows 10 `unbookmark`/`unlike` entries. |
| 2 | Free/Spread shuffle produces expected order on real Queue data | Harvest 100 items; Free Shuffle → export Queue JSON; re-import, same seed → order identical. Spread Shuffle groupSize=10 → verify round-robin pattern in exported order. |
| 3 | Batch Schedule All posts 48 posts/day at correct WAT times via X's scheduler | Run Schedule All live for 3 days; open X's "Unsent Posts" / scheduled list; verify 48 posts/day, times match Plan preview (WAT), chip says "Will send on…". |
| 3 | Publish guard prevents double-post on network failure | Simulate network failure during submit (devtools offline); verify guard locks, no duplicate post appears on retry. |
| 4 | Post Now consumes Queue first, falls back to harvest only when empty | Queue 5 items → Post Now → 5 posted, Queue empty. Clear Queue → Post Now with fallback N=3 → harvest runs, 3 posted. |
| 5 | Cross-account reuse schedules same links on Account B at offset week | Schedule 10 links on Account A this week; switch to B → Pull from General → Schedule All for next week; verify B's scheduled list shows same 10 links at later dates. |
| 6 | Caption pool non-repeating draw + reshuffle works across sessions | Add 5 captions; schedule 3 posts → 3 distinct; schedule 3 more → 2 distinct + 1 from reshuffle; verify no duplicate until pool exhausted. |
| 7 | Mix Pics ON interleaves photos in schedule; OFF keeps them parked | Harvest 10 videos + 5 photos; Mix Pics OFF → Plan shows 10 slots; Mix Pics ON → Plan shows 15 slots with photos interleaved; live post verifies photo posts as photos. |
| 8 | Cleanup execute removes unlikes/unbookmarks/deletes on X | Scan profile → execute unlike 5 → verify X Likes list minus 5; execute unbookmark 3 → verify Bookmarks minus 3; execute delete 2 confirmed-dead → verify profile minus 2. |
| 9 | Engage tool starts from current scroll position, not top | Scroll to 20th post on Home → Engage Like N=5 → verify likes on posts 20–24, not 1–5. |
| 10 | Community posts can be scheduled (or fallback works) | Create community post via X web → check if scheduler offers "Schedule" option. If yes: Schedule All community → verify in Unsent Posts with community badge. If no: post-on-login fallback executes on next login. |
| 11 | Analytics heatmap matches actual engagement patterns | Fetch Analytics → compare heatmap peaks to owner's known best times (manual check). |
| 12 | Proxy routes client account traffic correctly | Configure proxy on client account → harvest → check proxy access logs for X requests; personal account → no proxy traffic. |
| 13 | DM bot replies to incoming DMs per rules | Enable bot live → send test DM matching rule → verify reply arrives within poll interval. |
| 14 | Userscript works on Firefox Android, Brave, Kiwi with 5 accounts each | Install on each browser → add 5 accounts → harvest + schedule on each → verify no cross-account leakage, auto-update works. |

**No claim is made** about:
- Unattended/headless posting (browser tab must be open).
- Stealth, fingerprint evasion, or ban-proofing (assistive design only).
- X API access (product uses web DOM only).
- Accounts with 2FA / passkey / security key (manual login required).
- X Premium features (analytics, longer posts, edit) — not required.

---

## 5. One-Page Summary Table

| Stage | Outcome | Risk | Size |
|---|---|---|---|
| 0 | Test baseline green; all docs match 2026-12-05 corrections | Low — docs only | S |
| 1 | Harvest engine: scroll, next-N, resume, wrapper→original, **harvest-time unbookmark/unlike**, stop button | High — X DOM changes, rate limits on writes | L |
| 2 | Queue + Free/Spread shuffle, General Queue with tags, Queue→Plan handoff | Medium — shuffle invalidates plan | M |
| 3 | Plan with presets (12×4, 10×5), sessions, drip, window, cap; **batch Schedule All** via X scheduler | High — composer race, timezone/DST, rate limits | L |
| 4 | Post Now: Queue-first, fallback harvest, jittered spacing | Medium — same as Stage 3 | M |
| 5 | Multi-account (10–20), General Queue cross-account, staggered scheduling, export/import | Medium — identity gate, storage races | M |
| 6 | Caption pool (non-repeating), per-media captions, caption-only posts, own-media rotation | Low — pure logic | M |
| 7 | Photo pool (parked), Mix Pics toggle, photo scheduling | Low — UI + merge logic | S–M |
| 8 | Cleanup execution: scan from X, 5 rules, save-proof, live unlike/unbookmark/delete, stop button | High — delete on `unknown` must be blocked | M |
| 9 | Engage tool: like/save/unbookmark from **current position**, N items no cap, stop button, 3–4s pacing | Medium — DOM actions on feed/search/profile | M |
| 10 | Community collections, per-session plan, **scheduling fix** (or documented fallback) | High — X may not support scheduled community posts | M–L |
| 11 | Analytics: best posts, best times heatmap, engagement thresholds, CSV export | Low — read-only | M |
| 12 | Proxy per client/brand account, bypass list, direct for personal | Medium — MV3 declarativeNetRequest limits | M |
| 13 | DM reply bot: rules, templates, poller, dry-run, stop | Medium — DM rate limits aggressive | M |
| 14 | Mobile userscript parity: all features on Firefox Android/Brave/Kiwi, auto-update | Medium — mobile DOM differs, Tampermonkey limits | L |

**Total estimated effort:** ~24–32 weeks (6–8 months) for full rebuild, assuming 1 developer. Stages 1, 3, 10, 14 are the largest and highest-risk; they should be tackled sequentially with live X verification at each stage. Stages 6, 7, 11 can parallelize with 2, 3, 5. Stage 13 is last per owner decision.

---

**Deliverable written to:** `C:\Users\Devine\Desktop\help oc\x-scheduler\docs\REBUILD-PLAN.md`