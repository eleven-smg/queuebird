# Queuebird — plain-language glossary

**For:** the product owner, written for someone with zero coding knowledge.
**Purpose:** "we might need to even out what we mean to each other." Every word
below is defined the same way the tool uses it.

> **Read this first — target vs today.** These definitions describe the product
> as agreed with you, including parts that are still being rebuilt. Today's
> Chrome extension only supports a subset: accounts, a read-only harvest that
> scrolls for up to 200 new posts and skips what is already saved (live check
> pending), a plan *preview*, one-at-a-time publishing, and a cleanup preview. So whenever a line below says the tool "hands every
> post to X", applies a preset, or unbookmarks as it harvests, that is the
> **agreed target**, not current behaviour. What is live today is in
> [`FEATURE-GUIDE.md`](FEATURE-GUIDE.md); the build order is in
> [`REBUILD-PLAN.md`](REBUILD-PLAN.md).

The whole product in one sentence: **Harvest** collects post links from X, the
**queue** holds the ones you've mixed and picked, the **plan** gives each one a
date and time, and the tool hands each post to **X's own scheduler**, which
publishes it even when your computer is off.

---

## The terms

### Harvest

**In plain words:** Harvest is the collecting trip. The tool walks through posts
showing on an X page — your Bookmarks, your Likes, a profile, or search results —
and saves each video post's link into its own list.

**What it actually is in the tool:** A run that reads the posts on the page
you're looking at and stores their links locally, one by one. Three things make
it more than plain copying:

- It saves the **original** post's link. If a post is just a re-share that only
  embeds someone else's video, the tool finds and saves the original video post
  instead — the same thing that happens when you tap Share → Post video by hand.
  A scheduled re-share can read as dead; the original stays live.
- It remembers duplicates. A post harvested once is never collected twice.
- It remembers where it stopped. Tap Harvest again with a number (say 100) and
  it skips past everything already collected and keeps going from there.

Videos are collected by default; photos are optional (a "Photos" on/off switch).

**How you use it:** Open the page you want to collect from (Bookmarks, Likes, a
profile, a search), type how many posts you want (or leave it blank for "new
only"), and tap Harvest. The tool scrolls and collects until it reaches that
number or runs out of posts.

**What goes wrong if you skip it:** There is nothing to schedule. The queue, the
plan and posting all feed on what harvest collected — with no harvest you would
be copy-pasting every link by hand.

---

### Queue

**In plain words:** The queue is the harvested + shuffled + selected list of
posts that are next to be scheduled. (This is the owner's own definition, and
it's the one the tool uses.)

**What it actually is in the tool:** The tool's working list for the account
you're using. Freshly harvested links land in it, a shuffle mixes it so similar
posts don't sit back to back, and your selection decides what stays in. Post Now
pulls the next post **from the queue** — it does not harvest fresh. Only when
the queue is empty does Post Now go harvesting for new material.

The owner also asked if a better word exists for this. Good candidates are
"next-up list" or "posting shortlist" — but this document sticks with **queue**
so it matches the tool and the chat.

**How you use it:** Harvest, then shuffle (and select what you want), then post
or build a plan. Check the queue when you want to know "what's going out next?"

**What goes wrong if you skip it:** Posting would harvest fresh every single
time — the same posts collected over and over, no mixing, and no way to see
what's coming.

---

### Session

**In plain words:** A session is one burst of posts in one block of the day —
like a TV channel's evening block that shows several clips together.

**What it actually is in the tool:** The tool splits each day into sessions.
The two ready-made patterns ("presets") agreed in the original build are
(still to be restored in the extension):

- **12x4** — 12 posts per session, 4 sessions a day, sessions 6 hours apart,
  and the posts inside one session about 25 seconds apart. That's 48 posts a
  day.
- **10x5** — 10 posts per session, 5 sessions a day, 5 hours apart, posts about
  30 seconds apart. Also 50 a day before the cap.

You also pick a daily start time — the moment the first session of the day
begins.

**How you use it:** Pick a preset (12x4 or 10x5) and set the start time. If you
turn on drip spacing (below), sessions stop deciding the times — see that entry.

**What goes wrong if you skip it:** Posts would have no shape to the day —
either everything clumped at odd hours, or spread with no control over how many
land together.

---

### Plan / timetable

**In plain words:** The plan is the finished timetable: a table that says which
post goes out on which day, at which time. Think of it as the TV guide for your
account's week.

**What it actually is in the tool:** The tool builds it with plain date-and-time
math from the queue and your timing settings, before anything touches X. Each
queue item gets stamped with a day, a session and a slot. Then the tool hands
each post to **X's own native scheduler** — X publishes on time, and your
computer can be off when the moment comes. (That batch handoff is the target;
today the extension schedules one post per click.) The tool doesn't post the
content itself at posting time; X does.

**How you use it:** Set the timing (preset, start time, drip, days ahead, daily
cap), tap Build, read the timetable, then let the tool hand the posts to X's
scheduler one by one.

**What goes wrong if you skip it:** No timetable means every post goes out "right
now" whenever you happen to be online — which defeats the whole point of
scheduling.

---

### Slot

**In plain words:** A slot is one reserved seat in the timetable: one post, one
date, one time.

**What it actually is in the tool:** Each slot is a single date-and-time
position — for example "Tuesday 9 Dec, 18:05" — holding exactly one post. A day
with 48 posts has 48 slots; they're numbered inside their sessions (session 2,
slot 5, and so on). Times are stamped in your timezone (WAT, Nigeria).

**How you use it:** You don't manage slots by hand. You set the timing inputs,
and the Build step fills slots automatically from the queue.

**What goes wrong if you skip it:** Without slots, two posts could land on the
same minute, or a day could take more posts than it should.

---

### Days ahead, drip spacing, daily cap — the three timetable inputs

These three numbers shape every plan the tool builds.

**Days ahead**

- **In plain words:** How many days into the future one Build fills.
- **In the tool:** Set to 1, one Build covers just the next day; set to 3, it
  covers the next three days. It exists as a safety valve: the further ahead you
  schedule, the more posts sit pre-loaded on X, so this keeps each run small.
- **How you use it:** Leave it at 1 for day-by-day scheduling; raise it only
  when you'll be away for a few days.
- **If you skip it:** Builds would try to fill unbounded days — a huge batch of
  pre-loaded posts on X at once.

**Drip spacing** (the "space between posts, in minutes")

- **In plain words:** The gap between one post and the next during the day.
- **In the tool:** Two modes. **0 (off)** = burst mode: posts go out in the
  preset's sessions — tight together inside a session, with the session blocks
  hours apart. **A number above 0** (say 30 or 60) = steady drip: one post every
  30 or 60 minutes from the start time onward, all day, and the sessions are
  ignored for timing.
- **How you use it:** 0 when you want bursts of activity; 30–60 when you want
  calm, all-day posting.
- **If you skip it (leave it unset):** You get the default burst pattern whether
  you want it or not — twelve posts inside two minutes can look robotic.

**Daily cap**

- **In plain words:** The most posts allowed in one day, ever.
- **In the tool:** A hard stop for the Build step — the timetable simply ends
  when the day's cap is reached. The default is 48, chosen as a deliberately
  cautious ceiling. X does not publish a stable number for scheduled posts, so
  treat 48 as a safety margin, not a platform guarantee.
- **How you use it:** Leave 48 unless you deliberately want fewer posts a day.
- **If you skip it:** The tool could schedule more than X accepts on a bad day,
  and the overflow posts fail.

---

### Caption pool

**In plain words:** A deck of caption cards. You write a pile of captions once;
for each post the tool deals one card at random.

**What it actually is in the tool:** A saved list of caption texts. At
scheduling time each post draws a caption from the pool **without repeating**
until every caption has been used once — then the deck reshuffles and the cycle
starts again. One caption never hammers every post.

**How you use it:** Paste your captions into the pool once. Every scheduled post
then picks up a caption automatically.

**What goes wrong if you skip it:** You'd have to type a caption for every post
by hand, or posts would go out with no text.

---

### Per-media caption

**In plain words:** A caption welded to one specific clip. That clip always
carries that caption, no matter what the deck says.

**What it actually is in the tool:** A small pairing list you provide once, one
line per pair: the media on the left, its caption on the right
(`mediafile | caption`). When the tool schedules that clip, it uses its paired
caption. Any clip without a pairing falls back to the normal caption pool.

**How you use it:** Write one line per special clip — for example the transfer
announcement clip always gets "Official. ✅". Everything else keeps drawing from
the pool.

**What goes wrong if you skip it:** A clip that needs exact wording (credits, a
promo line, a sponsor mention) would get whatever random caption the pool deals
it.

---

### Caption-only post

**In plain words:** A post made of text only — no video, no photo. A question, a
hot take, an announcement.

**What it actually is in the tool:** You say how many you want (say 5), and the
tool queues that many caption-only items, each drawing its text from the caption
pool, and stamps them with times like any other post.

**How you use it:** Keep the caption pool stocked, then queue caption-only posts
for days when you have more timetable than videos.

**What goes wrong if you skip it:** Days with fewer videos than slots sit
partly empty — you lose the filler posts that keep the account looking alive.

---

### General queue (the cross-account queue)

**In plain words:** A shared pantry. Besides each account's own shelf, there is
one shared pool of harvested links that any of your accounts can take from.

**What it actually is in the tool:** One extra list kept across accounts. When
account A harvests, its links stay on A's own shelf — and you can also send a
copy to the general queue, tagged (for example "all", "niche" or "longform").
Later, account B pulls from the general queue; it skips anything B has already
queued or posted, and it can pull only the tag it wants. A backup file carries
the general queue between browsers, so the pool travels with you.

**How you use it:** Harvest on account A → "Add to General" (choose all, the
last harvest, or picked links, and a tag). Switch to account B → "From General"
→ B takes what it hasn't used. Post A's content on B next week, exactly as
planned.

**What goes wrong if you skip it:** Each account would see only what it
harvested itself. Reusing one good video across five accounts would mean
harvesting it five times or copy-pasting links around by hand.

---

## Commonly confused pairs

### Harvest vs queue

Harvest is the **trip**; the queue is the **shelf**. Harvest happens out on X's
pages and copies links into the tool; the queue is what sits inside the tool
after harvesting, shuffling and selecting. Freshly harvested does not mean ready
to post — it becomes ready once it's in the queue. Post Now draws from the
queue and only harvests fresh when the queue is empty.

### Queue vs plan

The queue says **what** goes out, in order, with **no times**. The plan says
**when** — every queue item stamped with a day, a session and a slot. Building
a plan does not empty the queue; it stamps the items. So you can rebuild a plan
with new timing and the same queue without re-harvesting anything.

### Plan vs session

The plan is the **whole timetable** — every day, all week. A session is **one
block inside one day** of that plan (for example the 12-post evening block).
Four sessions in a day is what makes up that day of the plan.

### Session vs slot

A session is the **group**; a slot is **one seat in the group**. A 12-post
session contains 12 slots, and each slot is a single post with one exact date
and time. "Session 2, slot 5" means: the second block of the day, the fifth post
inside it.

### Caption pool vs per-media caption vs caption-only post

The **pool** is your general deck of captions any post can draw from. A
**per-media caption** is tied to one specific clip and always beats the pool for
that clip. A **caption-only post** is a post with no video or photo at all — it
takes its text from the pool but carries nothing else. Pool = general; per-media
= pinned to one file; caption-only = a post made of nothing but a caption.

### Per-account queue vs general queue

The **per-account queue** is that account's own shelf — only that account posts
from it, so account B never accidentally posts account A's content. The
**general queue** is the shared pantry across accounts; an account pulls from it
on purpose, skipping what it has already used. Same link can sit on both — the
account shelf keeps posting separate, the pantry enables planned reuse.

---

## The harvest-then-unbookmark flow, step by step

**The key rule:** unbookmark / unlike happens **during harvest, immediately
after each item is successfully harvested** — **not** after posting, and **not**
after scheduling. (This replaced the older "unbookmark after it schedules" rule
on the owner's instruction, 2026-12-05.)

The reason in one line: the moment a link is harvested, it is safely saved
inside the tool — so keeping the bookmark would only invite harvesting the same
post again, and clearing it frees the bookmarks list straight away.

The steps:

1. **Open the page to harvest from.** Your Bookmarks (`x.com/i/history`), your
   Likes, a profile, or search results.
2. **Say how many.** Type a number in the box (for example 100), or leave it
   blank to collect only what hasn't been collected before.
3. **Tap Harvest.** The tool starts with the first post on the screen.
4. **It saves that post's link.** It stores the original post's link locally
   (resolving re-shares to the original video, as described above).
5. **The moment the save succeeds, it removes that post from your Bookmarks**
   (or removes your Like, if you're harvesting from Likes). This happens right
   then — one item saved, one item cleared, then the next post. It does not
   wait for the post to be scheduled or published.
6. **It repeats** for the next post, paced at a human-ish speed, until it
   reaches your number or runs out of posts.
7. **A failed save is left alone.** If a link couldn't be saved, the tool does
   **not** unbookmark it — the bookmark stays so nothing is lost and you can
   retry.
8. **It notes where it stopped**, so the next Harvest with a number continues
   from there instead of starting over.

What you end up with: your Bookmarks/Likes list shrinks as it's collected, the
collected links live safely in the tool, the same post never gets harvested
twice, and the top of your bookmarks list always holds fresh, untouched
material.

---

## The "like / save / unbookmark from current position" tool

**In plain words:** A runner that performs likes, saves (bookmarks) or
unbookmarks starting from **wherever you are on the page right now**, for as
many items as you name, with **no built-in maximum**, and a **Stop button** that
halts it at once. Every one of these actions can be interrupted; nothing runs to
the end against your will.

**What it actually is in the tool:** You choose the action (like, save, or
unbookmark), type how many items (N), and start it. It works on the page in
front of you — Home, a search, or a profile — moving item by item with a
human-ish pause between actions, and it stops the moment you press Stop.

**What "current position" means:** the exact spot in the list you're looking at
when you press start — wherever you've scrolled to. Not the top of the page, not
the newest post, not the beginning of the search results. You scroll to where
you want to begin, then run.

**Why that is different from "first N from the top":** the older like tool
always started counting from the top of the page — the newest posts. If the top
had already been handled (or you simply didn't want it), the run would start
there anyway and you had no way to say "begin 30 posts down." With
current-position, **you** pick the starting point by scrolling: run 40 from
where you stand, come back tomorrow, scroll a bit further, run the next 40.
Batches follow your reading position, not the page's top.

**Why "no cap" matters:** the old tool refused to go past about 80 likes per run
no matter what you asked. Here you set any number — if you say 300, it goes for
300, and the Stop button is your real limit.

**Why there's a "save" action:** a like shows publicly on your profile; a
bookmark (save) is quieter. So when you're collecting material and want to keep
the account's public footprint small, use **save** — you get the same list to
harvest from later, with less visible activity. Likes remain available too, and
they also have no cap.

**How you use it:** scroll to your starting point → choose like / save /
unbookmark → type N → start → press Stop whenever you want it to end.

**What goes wrong if you skip it:** without it you'd be liking or saving by hand
one post at a time, or running the old top-of-page tool that re-checks posts you
already handled and stops at a cap you didn't choose.

---

## One honest note about today's build

This glossary describes the product as designed and agreed in the chats. Parts
of it are in the build today; other parts (for example the general queue,
captions and the unbookmark step) are being rebuilt or restored, and some
behaviors differ until that work lands. For what the current dashboard actually
does today, see `docs/FEATURE-GUIDE.md`.
