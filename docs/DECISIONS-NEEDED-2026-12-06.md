# Decisions needed — 2026-12-06

You asked me to work without you and write down anything that truly needs your
input. This is that list. Each item has the option I recommend and why. Nothing
below blocks the work already committed; these decide what gets wired next.

## 1. What "harvest sources" should include

**Question:** should one harvest run read Bookmarks, Likes, a profile, Search
results and Communities — plus a saved list of accounts (a rights holder and
their employees) you harvest from one by one?

**Recommend: yes to all six, with the saved account list stored per profile.**
Reason: it matches the original brief's Stage 1 wording and your "harvest
sources" phrase; today only the open tab is read, so this is the missing piece.

## 2. Where the like/save tool may run

**Question:** you asked for "like the next N from the current position, no cap,
with a stop button". Which pages should it work on — Home, Search, a profile?

**Recommend: Search results and profile pages first; leave Home out.** Reason:
a Search or profile page is a deliberate collection surface, while Home likes
whatever the algorithm shows, which likes posts you never chose.

## 3. How the proxy is applied for client/brand accounts

**Question:** you asked for a proxy for client/brand accounts only.

**Recommend: one dedicated Chrome profile per brand, with that brand's proxy
set in that Chrome profile's settings, and the extension installed there.**
Reason: a tab cannot safely switch proxies mid-session; a separate Chrome
profile per brand gives real isolation and matches "client accounts only".

## 4. DM reply bot boundaries (agreed last; confirming the guard-rail)

**Question:** when we build it, whose DMs may it answer?

**Recommend: only conversations with accounts on an allow-list you paste, and
never a first message.** Reason: auto-replying to strangers is the
highest-risk surface on X; an allow-list keeps it inside your client work.

## 5. Post Now behaviour

**Question:** Post Now should take the top item from the queue, schedule it,
mark it used, and be clicked again for the next one — no batching?

**Recommend: yes.** Reason: it matches your "Post Now draws from queue,
harvesting only when empty" definition, and one-per-click keeps the false
"submitted" bug from ever hiding a failed post.

## 6. Keep the 48-posts-a-day default?

**Question:** the Plan daily cap defaults to 48. Keep that as the default?

**Recommend: keep 48, it stays editable per run.** Reason: it is already the
stored default in the dashboard and matches the warm-up ramp.

---

Already done without needing you (all committed and CI-green):

- Scrolling harvest with a per-run target (1–200) and resume from the Library.
- Plan **Shuffle ids** (seeded free shuffle with same-creator spacing).
- Engine modules, unit-tested but not wired to the screen yet: batch work list
  (Stage 3), wrapper → original resolver, paced-write planner.
- Live-check procedure for the new harvest: `docs/LIVE-CHECK-HARVEST.md`.

Not touched, because they need live X or your answers: harvest-time
unbookmark/unlike (wiring the planner), the like/save tool, batch "Schedule
all", Post Now, communities, proxy, DM bot.
