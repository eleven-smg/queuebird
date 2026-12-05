# Requirements audit — working sheet

**Purpose:** settle, line by line, whether what was built is what was asked for.

**Updated 2026-12-05 (second pass).** The owner's original Claude Code chat was
recovered at
`C:\Users\Devine\Desktop\chat\x-bulk-scheduler\CHAT-TRANSCRIPT-ALL.md`. Section D
is filled from that source, in the owner's own words. See
[`ORIGINAL-BRIEF.md`](ORIGINAL-BRIEF.md) for the longer verbatim record.

**Status:** the owner has since issued final corrections (2026-12-05). They are
recorded in [section F](#f-owner-corrections-2026-12-05) and
[`OWNER-CORRECTIONS-2026-12-05.md`](OWNER-CORRECTIONS-2026-12-05.md). Where a
correction conflicts with any ask, verdict or decision below, **the correction
wins**; the affected rows in sections C and D are re-annotated.

---

## A. How to use this

1. Read section C first. Those are the places where the current build directly
   opposes the original ask.
2. Section D is the full mapping. Each row has the ask, what exists, a verdict
   and the decision needed.
3. Do not start rebuilding until the owner chooses between the two paths in
   `ORIGINAL-BRIEF.md` section 6.
4. If the owner has a different chat in mind, replace section D from that text.
   Do not blend two briefs silently.

Nothing in this file is a promise to build a feature. It is a comparison.

---

## B. What exists today

There are two products in the repository, and they are not the same:

| Area | Chrome extension `v0.18.2` (primary) | Legacy Tampermonkey userscript `v0.13.x` |
|---|---|---|
| Platform | Desktop Chrome, unpacked MV3; Firefox variant temporary | Phone-first: Firefox Android, Brave, Kiwi; PC |
| Accounts | Local profile book with timezone/limits; no account switching automation | Per-account pools, general queue, multi-account workflow |
| Harvest | Reads rendered posts in the open tab, max 50, no scrolling | Scrolls bookmarks/Likes, next-N, resume checkpoint, wrapper resolution, photos |
| Library | Per-profile table, filters, used flag, remove, clear | JSON pool, photos parked, captions, general queue, export/import |
| Plan | Preview only: window, gap, cap, zone, spread | Presets, start, drip, days ahead, sessions, free/spread shuffle |
| Publish | One caption + link + time; one live post per click | Run loop over a built schedule; native scheduler handoff |
| Cleanup | Paste a scan result and preview; execution disabled | Delete scan with five rules; still no execution |
| Growth | Warm-up and guardrails previews | Like bot, communities, analytics planned |
| Docs | Seven-workspace guide and tour | Panel prompts, project memory, bug log |

Current extension evidence: `extension/dashboard/`, `extension/src/content.js`,
`core/`, 673 passing Node tests (verified 2026-12-05).

Current live evidence: one real scheduled post on 2026-12-04, confirmed in X's
own scheduled list; the same run also produced a false "submitted once" success
on a short-lead time (`docs/LIVE-PUBLISH-CHECK-2026-12-04.md`).

---

## C. Confirmed contradictions

These are no longer suspicions. They come from the recovered original chat.
Re-annotated 2026-12-05 after the owner's corrections
([section F](#f-owner-corrections-2026-12-05)): rows 1, 2, 4, 5, 7, 8, 9, 11
and 12 now carry the owner's decision.

| # | Original ask | What exists | Why it contradicts |
|---|---|---|---|
| 1 | Plan a week of posts across days/sessions/slots and hand each to X's scheduler | Plan computes a preview; Publish schedules exactly one post per click; Plan never reaches X | **Owner decision 2026-12-05 (corrections 2, 8): approved — build batch scheduling.** "Queue" is the harvested + shuffled + selected list next to be scheduled, and Post Now draws from that queue, not a fresh harvest. Still the central build gap; no longer a policy question. |
| 2 | Phone first, PC second | Desktop Chrome extension is the primary target; mobile survives only in the old userscript | **Superseded by correction 1 (2026-12-05): the product targets both mobile and PC; if one is first, PC is first.** The desktop-first extension now matches the corrected priority; mobile coverage is still owed. |
| 3 | Harvest bookmarks/Likes by scrolling, next-N, resume where it stopped | Reads only what is already rendered, max 50, no scrolling or checkpoint | A large backlog cannot be collected in one run, and repeat runs restart at the top. |
| 4 | Unbookmark items only after a successful schedule, trickled | Not built; cleanup is preview only | **Superseded by correction 3 (2026-12-05): unbookmark/unlike happens during harvest, immediately after each item is successfully harvested — not after posting or scheduling.** Build harvest-time cleanup, not after-schedule cleanup. |
| 5 | Delete tool: all, first 100, link-only, past week; harvest links first | Paste-scan preview; no scan from X; all removal controls disabled | **Owner decision 2026-12-05 (correction 8): mass deletion is approved; the safety policy is revised to permit execution.** The workflow still does not exist in the extension and is now cleared to build. |
| 6 | 10–20 accounts, per-account pools, a general queue, cross-account reuse | Local profile book only; no general queue and no cross-account reuse | Multi-account is a label in the extension, not a workflow. |
| 7 | Like first N posts on search/profile/home, then harvest from Likes | Not built; safety policy forbade mass liking | **Owner decision 2026-12-05 (corrections 4, 8): approved. New spec: like / bookmark-save / unbookmark starting from the current on-screen position, for N items, with no maximum cap and always a stop/interrupt button.** The safety policy is revised to permit it. |
| 8 | Caption pool, per-media captions, captions-only posts, own-media scheduler | One manual caption per post; no pool or own-media path | **Owner decision 2026-12-05 (correction 8): no ask is dropped — the content side is approved to build.** |
| 9 | Communities: collections, post on login, not scheduled | Not built in the extension (the legacy userscript had it) | **Owner decision 2026-12-05 (correction 6): a scheduling fix is required — "cannot schedule communities" is not accepted.** Build collections and schedulable community posting; post-on-login is the fallback, not the spec. |
| 10 | Analytics: best posts, best times, engagement threshold | Not built | The owner cannot see what works. |
| 11 | Photos separate, Mix Pics on/off | No opt-in or parked photo pool | **Owner decision 2026-12-05 (correction 8): no ask is dropped — photo opt-in, the parked pool and Mix Pics are approved to build.** |
| 12 | Free shuffle and session spread | Spread in the Plan preview only; no free shuffle; not connected to posting | **Owner decision 2026-12-05 (correction 2): "Queue" = the harvested + shuffled + selected list of posts next to be scheduled.** Both shuffle modes belong in that queue; Post Now consumes it. |
| 13 | A guide that explains what each feature is, what it does and how to use it | The old guide was a terse control reference | This is a writing failure and is being fixed separately. |

---

## D. Mapping table — filled from the original chat

Verdicts: **matches** · **partial** · **contradicts** · **missing** · **not wanted**.

| # | What was asked (owner's words, shortened only where marked) | What exists today | Verdict | Decision needed |
|---|---|---|---|---|
| 1 | "functional on both android phone and pc if we have to choose one first itll be phone" | Chrome desktop extension; legacy userscript is the mobile path | **partial — resolved as corrected** | **Correction 1 (2026-12-05): both mobile and PC; if one must be first, PC first.** The desktop-first extension matches the corrected priority; mobile support is still owed in the one product |
| 2 | "primarily should be harvesting from my bookmarks and likes" | Manual harvest of the open rendered tab, max 50 | **partial** | Add scrolling/next-N or accept 50. **Correction 3 (2026-12-05): the harvest loop includes unbookmark/unlike of each item immediately after that item is successfully harvested** — not after scheduling |
| 3 | Harvest "the rights holder's / official promo account's" and employees' posts | Any rendered page can be harvested manually; no source list | **partial** | Define source accounts and a workflow |
| 4 | Harvest from profiles and search keywords | Manual only; search builder is legacy | **missing** | Build source automation — **owner decision 2026-12-05 (correction 8): nothing is dropped**. Correction 4 adds the position-based like / bookmark-save / unbookmark tool that runs on whatever is on screen (search results, profiles, feeds) |
| 5 | "harvest the next 100 ... or 200" and resume "where it stopped" | No next-N and no checkpoint in the extension | **missing** | Build resume/next-N — approved (owner decision 2026-12-05, correction 8). Correction 4 sets the pattern for N-based tools: start from the current on-screen position, N items, no maximum cap, always a stop button |
| 6 | Resolve a re-share/wrapper to the original post | URL parsing only in the extension | **missing** | Port the legacy resolver |
| 7 | Photos separate; "mix picture on or off" | Media label only; no parked pool | **missing** | Port photo parking and Mix Pics — approved to build (owner decision 2026-12-05, correction 8: no ask is dropped) |
| 8 | Prune deleted/unavailable links | Availability label only; nothing pruned | **missing** | Define safe pruning — approved to build (owner decision 2026-12-05, correction 8); pruning must respect the availability state machine (unknown is not dead) |
| 9 | Presets, start time, drip, days ahead, daily cap | Window, gap, cap, zone; no presets or days-ahead control | **partial** | Restore the original timing controls — approved (owner decision 2026-12-05, correction 8: no ask is dropped) |
| 10 | Shuffle: "Free shuffle" and session spread by value | Spread in Plan preview only; no free shuffle | **partial** | Wire both modes into the queue |
| 11 | Build days → sessions → slots locally | Plan preview computes slots but does not build a queue | **partial** | Connect Plan output to the queue. **Correction 2 (2026-12-05): "Queue" = the harvested + shuffled + selected list of posts next to be scheduled; Post Now takes from it, falling back to a fresh harvest only when it is empty** |
| 12 | "Hand each post to X's own native scheduler" so the phone can be off | One post per click; X does the timing | **contradicts** | **Decided 2026-12-05 (owner corrections 2, 8): bulk/batch scheduling is approved; the safety policy is revised to permit it.** Verdict stands until batch execution is built |
| 13 | "click something like post now it ll harvest links and start postin" | Not built | **missing** | **Decided 2026-12-05 (correction 2): Post Now returns, taking from the queue (harvested + shuffled + selected) rather than a fresh harvest, unless the queue is empty** |
| 14 | "Unbookmark items only after they successfully schedule, trickled" | Not built | **missing — ask superseded** | **Correction 3 (2026-12-05): unbookmark/unlike happens during harvest, immediately after each item is successfully harvested.** Build harvest-time cleanup instead of after-schedule cleanup |
| 15 | Manage "up to 10-20 accounts" | Local profiles only | **partial** | Build account workflow or narrow the claim |
| 16 | General queue: harvest stays per account, then is added to a shared queue | Not built | **missing** | Build general queue |
| 17 | Reuse a link across accounts at different times, staggered | Not built | **missing** | Build cross-account scheduling |
| 18 | Like the first N posts on search/profile/home, then harvest | Not built; policy forbade mass liking | **missing — approved** | **Decided 2026-12-05 (corrections 4, 8): approved by the owner.** Build like / bookmark-save / unbookmark from the current on-screen position, for N items, no maximum cap, always a stop/interrupt button; the safety policy is revised to permit it |
| 19 | Delete all / first 100 / link-only / past week; harvest links before delete | Paste-scan preview; execution disabled | **contradicts — approved** | **Decided 2026-12-05 (correction 8): mass deletion is approved by the owner; the safety policy is revised to permit execution.** Build the scan from X plus live execution with preview, confirmation, audit log and a stop control |
| 20 | Caption pool, per-media captions, captions-only posts | One manual caption per post | **missing** | Build caption pool |
| 21 | Own-media scheduler that rotates unused clips | Not built | **missing** | Build — **owner decision 2026-12-05 (correction 8): no ask is dropped** (same ask as row 20 / section C row 8) |
| 22 | Analytics: best posts, best times, engagement threshold | Not built | **missing** | Build — **owner decision 2026-12-05 (correction 8): no ask is dropped** |
| 23 | Communities: collections, post on login, cannot be scheduled | Not built in the extension | **missing** | Build, **with scheduling** — **correction 6 (2026-12-05): a scheduling fix is required; "cannot schedule communities" is not accepted.** Post-on-login is the fallback, not the spec |
| 24 | Persistent project memory and bug log | Docs and issue history exist | **matches** | Keep current |
| 25 | Detailed, non-technical instructions | Old guide was terse; rewrite in progress | **partial** | Finish the plain guide |
| 26 | Proxy per account | Dropped by the owner | **approved, scoped — supersedes "not wanted"** | **Correction 5 (2026-12-05): a proxy is needed for client/brand accounts only, to keep the account region from changing; personal accounts do not use a proxy** |

---

## E. What survives if this session is deleted

- The repository, every commit, the code and the docs.
- The recovered original chat and the new `ORIGINAL-BRIEF.md`.
- The Claude Code session files under
  `C:\Users\Devine\.claude\projects\C--Users-Devine-Desktop-chat\`.
- The GitHub issues and their history.

What does not survive: this conversation and the reasoning inside it. The
original brief does now, because it has been copied into the repository.

---

## F. Owner corrections, 2026-12-05

The repo owner issued nine final corrections on 2026-12-05. They are recorded
in full, as a quotable record, in
[`OWNER-CORRECTIONS-2026-12-05.md`](OWNER-CORRECTIONS-2026-12-05.md). Where any
verdict or note above conflicts with one of these, the correction wins.

1. **Platform** — both mobile and PC; if one must be first, PC first.
   Supersedes the original "phone first" ask.
2. **Queue** — the harvested + shuffled + selected list of posts next to be
   scheduled. Post Now takes from the queue, not a fresh harvest, unless the
   queue is empty.
3. **Unbookmark / unlike during harvest** — immediately after each item is
   successfully harvested, not after posting or scheduling. Supersedes the
   older "unbookmark after a successful schedule".
4. **New tool: like / bookmark-save / unbookmark** — starting from the current
   on-screen position, for N items, with no maximum cap, and always a
   stop/interrupt button.
5. **Proxy** — needed for client/brand accounts only, to keep the account
   region from changing; personal accounts do not use a proxy. Supersedes
   "proxy dropped".
6. **Communities** — a scheduling fix is required; "cannot schedule
   communities" is not accepted.
7. **DM reply bot** — added to scope, scheduled last.
8. **No ask is dropped** — features previously marked "policy conflict" (like
   bot, mass deletion) are approved by the owner; the safety policy is revised
   to permit them rather than silently omit them.
9. **All tests must be rerun** after changes are implemented.
