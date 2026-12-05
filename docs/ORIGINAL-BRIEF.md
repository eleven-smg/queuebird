# Original brief recovered from the Claude Code chat

**Source:** `C:\Users\Devine\Desktop\chat\x-bulk-scheduler\CHAT-TRANSCRIPT-ALL.md`
— 275 turns from 4 session files, 2026-09-23 to 2026-10-19. Companion files in
the same folder: `PROJECT.md` (v0.13.0 project memory), `BUGS.md`, `ROADMAP.md`,
`TESTING.md`, and the earlier `CHAT-TRANSCRIPT.md`.

**Recovered:** 2026-12-05.
**Status:** historical source record, not the current requirement list.

> **Superseded in part on 2026-12-05.** After reading this file the owner
> corrected several points. Where they conflict, the owner's corrections win:
> both platforms stay and **PC is first** (not phone); **unbookmark/unlike
> happens during harvest**, not after scheduling; the **proxy returns for
> client/brand accounts only**; **communities must get a scheduling fix**; and
> **nothing is dropped**, with a DM reply bot added last. See
> [`TRANSCRIPT-EXTRACT-2026-12-05.md`](TRANSCRIPT-EXTRACT-2026-12-05.md) and
> [`OWNER-CORRECTIONS-2026-12-05.md`](OWNER-CORRECTIONS-2026-12-05.md). The
> text below is left as recovered, so the original wording is not rewritten
> after the fact.

This file exists because the repository recorded dates and issue numbers, not the
owner's original words. Quotes below are verbatim from the transcript. They are
deliberately not cleaned up or paraphrased.

---

## 1. What was asked, in the owner's words

### Platform: phone first, then PC

> "i want it functional on both android phone and pc if we have to choose one
> first itll be phone"

> "Yes, I'm going to be using Firefox and Brave browser on my phone. It's because
> I'm going to be running about I don't know, I'll probably start with five
> accounts mainly. ... the maximum account you can add on browsers are five. ...
> you cannot schedule on Android app, so I have to use browser."

The original product was a **Tampermonkey userscript** for Firefox Android,
Brave and Kiwi, with PC as the second target.

### Harvest: bookmarks and Likes first, then official promo sources

> "also primarily should be harvesting from my bookmarks and likes it will make
> it more faster and better as its easier to source out the medias that way"

> "yes we can harvest the rights holder's / official promo account's and ill be
> working with different rights holders and incase they dont have a promo account
> with videos should be harvestable from other of hes employees to who posted
> provided media"

> "also post shoulld be able to be harvested from profiles too"

> "to harvest from say search keywords and the results findin vidoes with certain"

### Harvest: continue where the last run stopped

> "if I press harvest again, we'll run the old bookmark again or we'll keep like a
> benchmark or somewhere that we know where this stopped last, maybe a link to
> where the stop last. ... We'll just start from where it stopped"

> "When I want to harvest, I'll just say 'harvest the next 100 bookmark video
> post' or 'harvest the next 200 post' or I'll give it a value and it'll harvest
> it like that."

### Harvest: original post, not a wrapper or re-share

> "the original link will have to be harvested not my own video link or better
> still tappin share icon and tapping post video will bring out the embeddable
> link from the og post"

### Scheduling: a local plan of days, sessions and slots

The project memory records the agreed shape:

> "Build a schedule locally (pure math) that splits links into days → sessions →
> slots."

> "Hand each post to X's own native scheduler so X publishes on time and the
> phone can be off."

The owner asked for presets and controls in the original chat:

> "the pr..." (truncated in the extraction; the full turn is in the transcript)

The project memory and feature inventory record the built controls: presets
`12x4` and `10x5`, a daily start time, drip spacing, days ahead, a daily cap,
and a hard ceiling.

### Post Now

> "i want it to be able to run a posting session say once i log in i can click
> something like post now it ll harvest links and start postin at that moment"

### Unbookmark after a successful schedule

> "**Unbookmark** items only after they successfully schedule, trickled to stay
> within write rate limits."

This is from the project record of the agreed design. The transcript's later
asks treat it as part of the posting loop.

### Multiple accounts and a shared general queue

> "also think it can work as a multi account tool (the scheduling tool) - i want
> to be able to manage upto 10-20 accounts and schedule for them"

> "once links has been been harvested on 1 account the harvested link might be
> needed to be reused across all or certain selected accounts but durin different
> time frame ... something like the link will be saved first then used on 1
> account and the links used on that 1 account would later be used on 2nd account
> next week and so on till its used across all accounts"

> "there'll be a queue, right? The queue will be called general queue. ... I can
> add an account to the queue ... if I harvest from account A, it will stay,
> account A will get it in its own harvest list and will store there, while it
> will also store in another list called like general harvest or queue."

### Shuffle: free shuffle and session-based spread

> "a feature to shuffle your queue, like shuffle your harvest when putting it in
> queue so that it will be mixed."

> "there should be two options. ... Free shuffle, that free shuffle is, there's no
> limitation, it will just shuffle randomly. ... the second option will be like
> the session one. Just that now the session one will be based on the value
> inputted."

> "from every place value ... it will now shuffle each link so that number link
> one can come first, then maybe 45 will come next, then 22 will come next, 57
> will come next, 12 will come next."

### Like collection

> "Is it possible to also add a like bot? Something that if I search something,
> like a keyword ... Once I say like, it will just like the, I can say like the
> first 50 posts, then it will automatically like them ... After I like them, then
> I can go through them later and unlike the one that I don't want. Then I can
> harvest from the like and schedule."

> "will it also work on things like profile? ... liking the first 10 posts on my
> feed will boost my engagement a lot."

### Delete / cleanup tool

> "what about the deleting tool will it be added here or will it be a separate
> tool ... ill like it to have an option to delete all post or first 100 post or
> all post which is now link only ... from the past 1 week and if im deleting
> posts with playable media i can choose if the links should be harvested."

### Captions, own media and captions-only posts

> "add posting scheduler tool where ill bring all my media and itll choose from
> the clips and schedule for the day and next day itll choose again but from
> those it hasn't uused till all is used and it reshuffles again and for captions
> i can provide several captions that can be used at random and also per media
> caption"

> "i would also want to integrate captions only without media where it choose
> from a set of provided captions and schedule"

### Photo handling

> "the picture queue should be different so that anytime I want to schedule,
> there will be something like mix picture on or off. ... The harvested picture
> links should be separate."

### Analytics

> "i would also need to know what itll cost me to get an analytics of my account
> (best performing posts, its post time, post times where I get more engagements,
> and store for my best performing post say 5k likes upward or set amount of
> likes)"

The owner explicitly did not want to spend money:

> "when i say cost i dont mean spending i dont plan to spend on this"

### Communities

> "the fastest way to grow on Twitter ... is community. ... I can add those five
> communities to a collection. ... in each session ... I'll seek community post
> and seek that collection ... it will post those ones in the community."

> "I don't think you can schedule community posts. ... anytime I log in and post,
> that is when it will run the community post stuff."

> "Communities are still available, so you help me build posting."

### Working style

> "i dont have a coding knowledge so i want you to build it and i dont want to be
> involved in this so much as i am busy only what you can do or dont have access
> to do should i be summoned"

> "always maintain the memory ... create a file or folder ... to track plan / what
> is done / not done / tested/ working/ broken, inside memory / bugs log errors
> and theyll be updated after every task"

> "give out detailed instruction on how I'm going to do things."

### Timezone and constraints

- Nigeria / WAT, UTC+1, no daylight saving.
- Low data, low budget, zero paid services.
- No proxy / stealth: the owner dropped the proxy idea.

> "we can drop the proxy feature since im not evasing detection"

---

## 2. What the original userscript actually reached

The project memory records **v0.13.0** with these features already built in the
Tampermonkey userscript (from `PROJECT.md` and `docs/FEATURE-INVENTORY.md`):

- bookmarks and Likes harvest, with scrolling;
- next-N harvest and a resume checkpoint;
- wrapper → original resolution;
- photo opt-in and a parked photo pool with Mix Pics;
- per-account pools and a browser-wide general queue;
- presets (`12x4`, `10x5`), start time, drip, days ahead, daily cap;
- free shuffle and seeded spread shuffle;
- caption pool, caption-only posts, own-media scheduling;
- like bot (capped and paced, dry/live switch);
- delete scan with five rules;
- community collections and a community plan;
- export/import, self-test, probe and inspect;
- a bounded log and project memory.

This matters: the owner is **not** remembering features that never existed. Many
of them were built in the earlier userscript.

---

## 3. What the current Chrome extension does

The rebuild in this repository, `v0.18.2`, has seven workspaces:

| Area | Current extension |
|---|---|
| Accounts | Local profile book, timezone, daily limits, warm-up plan, guardrails preview, identity check |
| Sources | Reads posts already rendered in the open X tab, **max 50 per run**, no scrolling |
| Library | Per-profile table, filters, used flag, remove, clear, send ids to Plan |
| Plan | Preview timetable only; computes slots, but schedules nothing |
| Publish | One caption + one link + one time; one live post per click through X's scheduler |
| Cleanup | Paste a scan result and preview it; execution disabled |
| Settings | Diagnostics, activity log, backup/restore (Library excluded) |

The extension is desktop Chrome first. The old userscript still exists, but it is
the legacy monolith and is not the surface being developed.

---

## 4. The mismatches that matter

| Original ask | Current extension | Verdict |
|---|---|---|
| Phone first (Firefox Android / Brave / Kiwi), PC second | Desktop Chrome MV3 extension is primary; mobile only in the legacy userscript | **Contradicts** |
| Harvest bookmarks/Likes with scrolling, next-N, resume checkpoint | Reads only what is already rendered, max 50, no scrolling or checkpoint | **Missing** |
| Harvest official promo accounts, employees, profiles, search keywords | Any rendered page can be harvested manually; no source automation | **Partial** |
| Resolve wrapper/re-share to the original post | URL parsing only; wrapper resolution not wired in the extension | **Missing / legacy only** |
| Photo opt-in, parked photo pool, Mix Pics | Records whether media is photo/video; no opt-in or parked pool | **Missing** |
| Dead-link pruning | Availability label only; nothing is pruned | **Missing** |
| Plan days/sessions/slots with presets, start, drip, days ahead, cap | Window, gap, cap, zone, spread preview; no presets or sessions; no days-ahead control | **Partial** |
| Schedule the whole plan through X's native scheduler | Plan never reaches X; Publish schedules one post per click | **Contradicts** |
| Post Now session | Not built | **Missing** |
| Unbookmark after a successful schedule, trickled | Not built; cleanup is preview only | **Missing** |
| 10–20 accounts, per-account pools, general queue, cross-account reuse | Local profiles only; no general queue or cross-account reuse | **Missing** |
| Free shuffle + session spread | Spread in the Plan preview only; not connected to posting; no free shuffle | **Partial** |
| Like bot on search/profile/home | Not built; safety policy forbids mass liking | **Missing / policy conflict** |
| Delete tool: all, first 100, link-only, past week; harvest before delete | Paste-scan preview; no scan from X; execution disabled | **Contradicts** |
| Captions pool, per-media captions, captions-only posts, own media | One manual caption per post; no pool or own-media scheduler | **Missing** |
| Analytics: best posts, best times, engagement threshold | Not built | **Missing** |
| Community collections and posting | Not built in the extension; legacy userscript had it | **Missing** |
| Persistent memory and bug log | Docs and issue history exist | **Matches** |
| Detailed, non-technical instructions | Previous guide was a terse control reference; being rewritten | **Partial** |

---

## 5. Why this feels contradictory

The rebuild kept the **safety shell and the previews**, but not the original
**execution engine**. The product is still named a bulk scheduler, and the Plan
workspace still computes a week of slots — but the only path to X is one caption
and one time, for one post, per click. That is the central contradiction.

It is also why the feature guide felt vague: it documented the small extension
that exists, not the larger product the owner asked for.

---

## 6. The decision that has to be made

There are two honest paths, and they should not be mixed silently:

**A. Restore the original product shape.** Continue the mobile Tampermonkey
userscript, with the session queue, general queue, unbookmark, cleanup, captions,
communities and the rest. This is closest to what was asked. Some pieces — the
like bot and mass deletion — conflict with X's rules and the repository's safety
policy and need explicit limits before they are restored.

**B. Keep the Chrome extension and bring it up to the original feature set.**
Build batch scheduling from Plan to X, unbookmark-after-schedule, multi-account
queues, captions, cleanup execution and the other missing pieces into the
extension. This keeps the newer codebase but is a large rebuild.

Either path needs the owner's decision. Nothing in this file starts that work.

---

## 7. Provenance and limits

- The transcript is an export, not a live Claude session. It contains API errors
  and repeated "Try again" turns; those are not requirements.
- The transcript ends on 2026-10-19. Later decisions after that date are recorded
  in the repository, not in this file.
- The original chat contains an early disagreement about content rights. The
  owner described an authorized promo/affiliate workflow; the later design was
  accepted on that basis. This file does not re-open that discussion.
- No credentials, keys or private account details are copied here.
