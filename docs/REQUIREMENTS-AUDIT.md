# Requirements audit — working sheet

**Purpose:** settle, line by line, whether what was built is what was asked for.

**Updated 2026-12-05.** The owner's original Claude Code chat was recovered at
`C:\Users\Devine\Desktop\chat\x-bulk-scheduler\CHAT-TRANSCRIPT-ALL.md`. Section D
is now filled from that source, in the owner's own words. See
[`ORIGINAL-BRIEF.md`](ORIGINAL-BRIEF.md) for the longer verbatim record.

**Status:** source recovered; verdicts drafted. The owner should confirm this is
the chat they meant before any rebuild starts.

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

| # | Original ask | What exists | Why it contradicts |
|---|---|---|---|
| 1 | Plan a week of posts across days/sessions/slots and hand each to X's scheduler | Plan computes a preview; Publish schedules exactly one post per click; Plan never reaches X | The product is called a bulk scheduler, but execution is one-at-a-time. This is the central mismatch. |
| 2 | Phone first, PC second | Desktop Chrome extension is the primary target; mobile survives only in the old userscript | The rebuild moved the product to the wrong platform for the owner. |
| 3 | Harvest bookmarks/Likes by scrolling, next-N, resume where it stopped | Reads only what is already rendered, max 50, no scrolling or checkpoint | A large backlog cannot be collected in one run, and repeat runs restart at the top. |
| 4 | Unbookmark items only after a successful schedule, trickled | Not built; cleanup is preview only | The post-schedule cleanup half of the loop is absent. |
| 5 | Delete tool: all, first 100, link-only, past week; harvest links first | Paste-scan preview; no scan from X; all removal controls disabled | The original delete workflow does not exist in the extension. |
| 6 | 10–20 accounts, per-account pools, a general queue, cross-account reuse | Local profile book only; no general queue and no cross-account reuse | Multi-account is a label in the extension, not a workflow. |
| 7 | Like first N posts on search/profile/home, then harvest from Likes | Not built; safety policy forbids mass liking | If this ask stands, it needs an explicit policy decision, not a silent omission. |
| 8 | Caption pool, per-media captions, captions-only posts, own-media scheduler | One manual caption per post; no pool or own-media path | The content side of the original tool is missing. |
| 9 | Communities: collections, post on login, not scheduled | Not built in the extension (the legacy userscript had it) | A requested growth channel is absent. |
| 10 | Analytics: best posts, best times, engagement threshold | Not built | The owner cannot see what works. |
| 11 | Photos separate, Mix Pics on/off | No opt-in or parked photo pool | Photo handling is reduced to a media label. |
| 12 | Free shuffle and session spread | Spread in the Plan preview only; no free shuffle; not connected to posting | The shuffle exists as a preview, not as queue behaviour. |
| 13 | A guide that explains what each feature is, what it does and how to use it | The old guide was a terse control reference | This is a writing failure and is being fixed separately. |

---

## D. Mapping table — filled from the original chat

Verdicts: **matches** · **partial** · **contradicts** · **missing** · **not wanted**.

| # | What was asked (owner's words, shortened only where marked) | What exists today | Verdict | Decision needed |
|---|---|---|---|---|
| 1 | "functional on both android phone and pc if we have to choose one first itll be phone" | Chrome desktop extension; legacy userscript is the mobile path | **contradicts** | Choose mobile userscript or desktop extension as the product |
| 2 | "primarily should be harvesting from my bookmarks and likes" | Manual harvest of the open rendered tab, max 50 | **partial** | Add scrolling/next-N or accept 50 |
| 3 | Harvest "the rights holder's / official promo account's" and employees' posts | Any rendered page can be harvested manually; no source list | **partial** | Define source accounts and a workflow |
| 4 | Harvest from profiles and search keywords | Manual only; search builder is legacy | **missing** | Build source automation or drop the ask |
| 5 | "harvest the next 100 ... or 200" and resume "where it stopped" | No next-N and no checkpoint in the extension | **missing** | Build resume/next-N |
| 6 | Resolve a re-share/wrapper to the original post | URL parsing only in the extension | **missing** | Port the legacy resolver |
| 7 | Photos separate; "mix picture on or off" | Media label only; no parked pool | **missing** | Port photo parking and Mix Pics |
| 8 | Prune deleted/unavailable links | Availability label only; nothing pruned | **missing** | Define safe pruning |
| 9 | Presets, start time, drip, days ahead, daily cap | Window, gap, cap, zone; no presets or days-ahead control | **partial** | Restore the original timing controls |
| 10 | Shuffle: "Free shuffle" and session spread by value | Spread in Plan preview only; no free shuffle | **partial** | Wire both modes into the queue |
| 11 | Build days → sessions → slots locally | Plan preview computes slots but does not build a queue | **partial** | Connect Plan output to a queue |
| 12 | "Hand each post to X's own native scheduler" so the phone can be off | One post per click; X does the timing | **contradicts** | Decide batch scheduling and its safety limits |
| 13 | "click something like post now it ll harvest links and start postin" | Not built | **missing** | Decide whether Post Now returns |
| 14 | "Unbookmark items only after they successfully schedule, trickled" | Not built | **missing** | Build after-schedule cleanup |
| 15 | Manage "up to 10-20 accounts" | Local profiles only | **partial** | Build account workflow or narrow the claim |
| 16 | General queue: harvest stays per account, then is added to a shared queue | Not built | **missing** | Build general queue |
| 17 | Reuse a link across accounts at different times, staggered | Not built | **missing** | Build cross-account scheduling |
| 18 | Like the first N posts on search/profile/home, then harvest | Not built; policy forbids mass liking | **missing / policy conflict** | Owner must re-decide this boundary |
| 19 | Delete all / first 100 / link-only / past week; harvest links before delete | Paste-scan preview; execution disabled | **contradicts** | Owner must decide deletion scope |
| 20 | Caption pool, per-media captions, captions-only posts | One manual caption per post | **missing** | Build caption pool |
| 21 | Own-media scheduler that rotates unused clips | Not built | **missing** | Build or drop |
| 22 | Analytics: best posts, best times, engagement threshold | Not built | **missing** | Build or drop |
| 23 | Communities: collections, post on login, cannot be scheduled | Not built in the extension | **missing** | Build or drop |
| 24 | Persistent project memory and bug log | Docs and issue history exist | **matches** | Keep current |
| 25 | Detailed, non-technical instructions | Old guide was terse; rewrite in progress | **partial** | Finish the plain guide |
| 26 | Proxy per account | Dropped by the owner | **not wanted** | No action |

---

## E. What survives if this session is deleted

- The repository, every commit, the code and the docs.
- The recovered original chat and the new `ORIGINAL-BRIEF.md`.
- The Claude Code session files under
  `C:\Users\Devine\.claude\projects\C--Users-Devine-Desktop-chat\`.
- The GitHub issues and their history.

What does not survive: this conversation and the reasoning inside it. The
original brief does now, because it has been copied into the repository.
