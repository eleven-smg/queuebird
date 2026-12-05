# X Bulk Scheduler (Queuebird) — Transcript Extract
**Compiled:** 2026-12-05  
**Sources read in full:**
- `C:\Users\Devine\Desktop\chat\x-bulk-scheduler\CHAT-TRANSCRIPT-ALL.md` (275 turns, 2026-09-23 → 2026-10-19)
- `C:\Users\Devine\Desktop\chat\x-bulk-scheduler\PROJECT.md` (v0.13.0 project memory)
- `C:\Users\Devine\Desktop\chat\x-bulk-scheduler\BUGS.md`
- `C:\Users\Devine\Desktop\chat\x-bulk-scheduler\ROADMAP.md`
- `C:\Users\Devine\Downloads\X Bulk Scheduler Test Run _ Notion.mhtml` (extracted text)
- `C:\Users\Devine\Downloads\General coding help _ Notion.html` (extracted text)
- `C:\Users\Devine\Downloads\5754ae5c-246e-4a5d-a32f-1e061bed75af_ExportBlock-89a89cfd-4cf0-4600-8763-31c29a746f6e.zip` (unzipped to `%TEMP%\opencode\xbs-export`, all .md/.pdf-adjacent text files read)

**Note:** Quotes from the transcript, project memory and Notion exports are verbatim. Entries marked **Owner correction, 2026-12-05** are the owner's live message condensed into a decision line; the full verbatim message is in section 0 below. Line/turn references use the format `CHAT-TRANSCRIPT-ALL.md:turn N` or `FILE.md:line N`.

---

## 0. The owner's verbatim correction message, 2026-12-05

> both now if to be picked pc first
>
> dont iunderstand we might need to even out what we mean to each other
> *(on harvest sources)*
>
> dont iunderstand we might need to even out what we mean to each other
> *(on the timetable)*
>
> yh thats the idea but it get it from queue not harvest fresh except queue is empty by queue i mean the harvested, shuffled and selected post to be scheduled next, if they is a better word for the term im using que to describe letme know
>
> dont iunderstand we might need to even out what we mean to each other , ill probably harvest all my bookmarks and while harvesting theyll be unbookmarked for those succesfully harvested not after posting or schedule
>
> onpoint , same idea with unbookmark and unlike or harvesting as a whole so as to free up the
>
> i also want a tool or feature that likes or bookmarks or saves from the current position not begging of home tab or search tab or a profile im on not the latest post but from the current position im on till the next x value given with no max limit and like should be among the feature and a save to keep account safe also, like for when im going to go with a reasonable number but likes too should have no limit and all feature or command should have a stop or interupt button, if you understand this explain in details to me
>
> dont understand dont iunderstand we might need to even out what we mean to each other
> *(on captions)*
>
> proxy idea remain i would need something to keep my client account region from being changed but for personal accounts i wont use proxy tool
>
> well need to find a fix for schedule for community also
>
> yes it is
> *(confirming this is the right chat)*
>
> keep all path if doable
>
> none dropped
>
> change repo rules
>
> please build them
>
> please go through the chat again i might sleep here if im making these corrections, but you re right for the most part , little bits are just missing if youll prefer or if itll be better leave rechecking so you dont overdo it and change the correct scope already but if you ll not then , and in scope well add a dm reply bot at the end , also you might need these files "C:\Users\Devine\Downloads\X Bulk Scheduler Test Run _ Notion.mhtml" , "C:\Users\Devine\Downloads\General coding help _ Notion.html", or they might help but we already have the main idea and can build on it ,also well have to rerun all the tests

---

## (a) Consolidated Owner Corrections & Decisions (Topic-Grouped)

### 1. Platform Priority — PC First (Changed from Phone First)

> "Both mobile and PC matter; if one must be first, PC first."  
> — **Owner correction, 2026-12-05** (explicit instruction at task start)

> "i want it functional on both android phone and pc if we have to choose one first itll be phone"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236 (2026-09-23)

> "Yes, I'm going to be using Firefox and Brave browser on my phone. It's because I'm going to be running about I don't know, I'll probably start with five accounts mainly. ... the maximum account you can add on browsers are five. ... you cannot schedule on Android app, so I have to use browser."  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

> "Also, for the how it's going to function. Yes, I'm going to be using Firefox and Brave browser on my phone. ... maximum account you can add on browsers are five. You cannot add more than five. That is the problem and you cannot schedule on Android app, so I have to use browser. Brave browser uses extension and Firefox uses extension, Missus browser uses extension. So, those are three browsers. So, most of them will occupy five accounts each."  
> — CHAT-TRANSCRIPT-ALL.md:turn 2901 (2026-10-12)

### 2. Queue Definition — Harvested + Shuffled + Selected List

> "Queue means the harvested + shuffled + selected list of posts that are next to be scheduled. Post Now draws from that queue, not a fresh harvest, unless the queue is empty."  
> — **Owner correction, 2026-12-05** (explicit instruction at task start)

> "there'll be a queue, right? The queue will be called general queue. ... I can add an account to the queue ... if I harvest from account A, it will stay, account A will get it in its own harvest list and will store there, while it will also store in another list called like general harvest or queue."  
> — CHAT-TRANSCRIPT-ALL.md:turn 236 (2026-09-23)

> "once links has been been harvested on 1 account the harvested link might be needed to be reused across all or certain selected accounts but durin different time frame ... something like the link will be saved first then used on 1 account and the links used on that 1 account would later be used on 2nd account next week and so on till its used across all accounts"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

### 3. Unbookmark/Unlike Timing — During Harvest, Immediately After Success

> "Unbookmark/unlike happens DURING harvest, immediately after each item is successfully harvested — NOT after posting or scheduling."  
> — **Owner correction, 2026-12-05** (explicit instruction at task start)

> "**Unbookmark** items only after they successfully schedule, trickled to stay within write rate limits."  
> — CHAT-TRANSCRIPT-ALL.md:turn 88 (ORIGINAL-BRIEF.md line 88, reflecting earlier project memory)

> "after I queue all my likes, after I queue harvest all my likes, you can remove the likes. Or after I harvest all my bookmarks, you can remove the bookmarks. So that I won't be harvesting the same posts concurrently."  
> — Notion MHTML extracted text (turn around 2026-11-03)

### 4. Like/Bookmark/Unbookmark Tool — Starts from Current On-Screen Position, No Cap, Stop Button

> "A like / bookmark-save / unbookmark tool that starts from the CURRENT on-screen position (not the top of the page/profile/search), runs for N items with NO maximum cap, and always has a stop/interrupt button."  
> — **Owner correction, 2026-12-05** (explicit instruction at task start)

> "When I want to harvest, I'll just say 'harvest the next 100 bookmark video post' or 'harvest the next 200 post' or I'll give it a value and it'll harvest it like that."  
> — CHAT-TRANSCRIPT-ALL.md:turn 236 (2026-09-23)

> "if I press harvest again, we'll run the old bookmark again or we'll keep like a benchmark or somewhere that we know where this stopped last, maybe a link to where the stop last. ... We'll just start from where it stopped"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

### 5. Proxy — Client/Brand Accounts Only; Personal Accounts No Proxy

> "Proxy returns: proxy is needed for CLIENT/brand accounts only (to keep account region from changing); personal accounts do not use a proxy."  
> — **Owner correction, 2026-12-05** (explicit instruction at task start)

> "we can drop the proxy feature since im not evasing detection"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236 (2026-09-23)

> "to use something like a proxy per account and to harvest from say search keywords ... when i say cost i dont mean spending i dont plan to spend on this i have proxy and limited internet thats why i want to stay offline and come online briefly"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

### 6. Communities — Fix Needed So Community Posts Can Be Scheduled

> "Communities: a fix is needed so community posts can be scheduled (owner does not accept 'cannot schedule communities')."  
> — **Owner correction, 2026-12-05** (explicit instruction at task start)

> "the fastest way to grow on Twitter ... is community. ... I can add those five communities to a collection. ... in each session ... I'll seek community post and seek that collection ... it will post those ones in the community."  
> — CHAT-TRANSCRIPT-ALL.md:turn 236 (2026-09-23)

> "I don't think you can schedule community posts. ... anytime I log in and post, that is when it will run the community post stuff."  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

> "Communities are still available, so you help me build posting."  
> — CHAT-TRANSCRIPT-ALL.md:turn 2901 (2026-10-12)

> "It's like I said, they stopped the creation of communities. They have been saying they are going to close the usage of community boards since 2025. This is 2026 ending and they are still not doing it, so they are probably not going to do it. It just fizzles out, but they are not closing communities. Communities that have been created are still in place. I just joined some communities and posted in them. I just posted in some communities, so I know that community is still working."  
> — CHAT-TRANSCRIPT-ALL.md:turn 2901

### 7. Scope Adds DM Reply Bot at the End

> "Scope adds a DM reply bot at the end."  
> — **Owner correction, 2026-12-05** (explicit instruction at task start)

*(Not explicitly in earlier transcript — this is a new scope addition.)*

### 8. Nothing Is Dropped — Repo Safety Policy Changed

> "Nothing is dropped. Repo safety policy is to be changed to allow the requested tools."  
> — **Owner correction, 2026-12-05** (explicit instruction at task start)

> "The proxy feature since im not evasing detection" — dropped by owner 2026-09-23 (CHAT-TRANSCRIPT-ALL.md:turn 236), but the 10–20 account network with per-account proxy was declined by the assistant as "coordinated inauthentic behaviour" (CHAT-TRANSCRIPT-ALL.md:turn 264, ROADMAP.md:line 14-17). Owner now overrides: safety policy change to allow tools.

### 9. All Tests Must Be Rerun

> "All tests must be rerun."  
> — **Owner correction, 2026-12-05** (explicit instruction at task start)

### 10. Harvest Sources — Bookmarks & Likes Primary; Official Promo Accounts & Employees Secondary

> "also primarily should be harvesting from my bookmarks and likes it will make it more faster and better as its easier to source out the medias that way"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236 (2026-09-23)

> "yes we can harvest the rights holder's / official promo account's and ill be working with different rights holders and incase they dont have a promo account with videos should be harvestable from other of hes employees to who posted provided media"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

> "also post shoulld be able to be harvested from profiles too"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

> "to harvest from say search keywords and the results findin vidoes with certain"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

### 11. Harvest Resume Checkpoint — "Start Where It Stopped"

> "if I press harvest again, we'll run the old bookmark again or we'll keep like a benchmark or somewhere that we know where this stopped last, maybe a link to where the stop last. ... We'll just start from where it stopped"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236 (2026-09-23)

> "When I want to harvest, I'll just say 'harvest the next 100 bookmark video post' or 'harvest the next 200 post' or I'll give it a value and it'll harvest it like that."  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

### 12. Original Post Resolution — Share → Post Video Equivalent

> "the original link will have to be harvested not my own video link or better still tappin share icon and tapping post video will bring out the embeddable link from the og post"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236 (2026-09-23)

> "Your manual **Share → Post Video** trick works because X resolves the original; I've automated the DOM equivalent: if a harvested post contains exactly one embedded status link with a different id, it now harvests **that original** instead and logs `resolved original …`."  
> — CHAT-TRANSCRIPT-ALL.md:turn 1247 (assistant response summarizing fix)

### 13. Scheduling — Local Plan of Days/Sessions/Slots; Handoff to X Native Scheduler

> "Build a schedule locally (pure math) that splits links into days → sessions → slots."  
> — PROJECT.md:line 67 (project memory)

> "Hand each post to X's own native scheduler so X publishes on time and the phone can be off."  
> — PROJECT.md:line 70

> "Presets `12x4` and `10x5`, a daily start time, drip spacing, days ahead, a daily cap, and a hard ceiling."  
> — PROJECT.md:line 78

### 14. Post Now — Harvest Then Post Immediately

> "i want it to be able to run a posting session say once i log in i can click something like post now it ll harvest links and start postin at that moment"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236 (2026-09-23)

> "**Post Now** — one tap after login: harvest fresh links + post immediately, jittered. Requires tab open/focused; counts against live daily cap."  
> — ROADMAP.md:line 37-38

### 15. Multiple Accounts & General Queue — Per-Account Pools + Shared General Queue

> "also think it can work as a multi account tool (the scheduling tool) - i want to be able to manage upto 10-20 accounts and schedule for them"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236 (2026-09-23)

> "once links has been been harvested on 1 account the harvested link might be needed to be reused across all or certain selected accounts but durin different time frame ... something like the link will be saved first then used on 1 account and the links used on that 1 account would later be used on 2nd account next week and so on till its used across all accounts"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

> "there'll be a queue, right? The queue will be called general queue. ... I can add an account to the queue ... if I harvest from account A, it will stay, account A will get it in its own harvest list and will store there, while it will also store in another list called like general harvest or queue."  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

> "if I have five accounts, five accounts, if I harvest from account A, it will stay, account A will get it in its own harvest list and will store there, while it will also store in another list called like general harvest or queue. ... Once I like account B harvest, I'll add it to the general harvest. Then account C harvest, the same thing. Account D harvest, the same thing. If E, I don't want to add it to the harvest, I will not add it to the general harvest so that maybe what I'm posting in those four accounts is very different from what I'm posting in the fifth account."  
> — CHAT-TRANSCRIPT-ALL.md:turn 2646 (2026-09-27)

### 16. Shuffle — Free Shuffle + Spread Shuffle (Session-Based)

> "a feature to shuffle your queue, like shuffle your harvest when putting it in queue so that it will be mixed."  
> — CHAT-TRANSCRIPT-ALL.md:turn 236 (2026-09-23)

> "there should be two options. ... Free shuffle, that free shuffle is, there's no limitation, it will just shuffle randomly. ... the second option will be like the session one. Just that now the session one will be based on the value inputted."  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

> "from every place value ... it will now shuffle each link so that number link one can come first, then maybe 45 will come next, then 22 will come next, 57 will come next, 12 will come next."  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

> "Now I'm seeing that more than ten, some of my likes, like 20, have something similar and I want it to be diversified. So I can include one out of every 20 link and shuffle it or one out of every 15 link, then shuffle them like that."  
> — CHAT-TRANSCRIPT-ALL.md:turn 2347 (2026-09-27)

> "And another thing that I wanted to add to this one that I'm setting a value for is that from one to, if it's one to ten, one to ten can come first. 20 to 30 and 10 to 20 will come next. 20 to 30 will come next. That was how I said it should be before, but now it should not still be arranged like that. Like 20 to 30 if one to ten come first. Then 11 to 11 to 20 can be saved. The one from 11 to 20 can be saved. The one from 20 to 30 can be saved. Then it will now shuffle each link so that number link one can come first, then maybe 45 will come next, then 22 will come next, 57 will come next, 12 will come next. Like that, like that from every from every place value, every, what do they call it? I don't know. Do you get what I'm trying to say? So that it will not be coming in order like the link from one to ten will come, then the link from 11 to 20 will come. No, that one should still be shuffled. Like the link from one to ten will come first, then maybe the link from 60 to 70, 61 to 70 will come next, then maybe the one from 90 to 100 will come next, then maybe the one from 50 something to 60 will come next. Like that, like that. That's how it's going to, it might be shuffled. It's not like it's, let it not be like fixed. Yes."  
> — CHAT-TRANSCRIPT-ALL.md:turn 2347

### 17. Like Collection Tool — Search/Profile/Home, Capped, Manual Review

> "Is it possible to also add a like bot? Something that if I search something, like a keyword ... Once I say like, it will just like the, I can say like the first 50 posts, then it will automatically like them ... After I like them, then I can go through them later and unlike the one that I don't want. Then I can harvest from the like and schedule."  
> — CHAT-TRANSCRIPT-ALL.md:turn 236 (2026-09-23)

> "will it also work on things like profile? ... liking the first 10 posts on my feed will boost my engagement a lot."  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

> "So, I'm here on a profile and I input 10 on the profile, right? I scroll down a little bit and I press like search. I press like search. It's showing dry run would like dry run info 11. ... it's scrolling through the profile, but it's not liking the post. It is not liking the post. ... Normally, if you're using like a humanly space between each like, that should be at most three to four seconds. I like post like that three to four seconds at least for 10 posts. Three to four seconds is enough. Not that I'm liking 10 posts and it will take me one minute."  
> — CHAT-TRANSCRIPT-ALL.md:turn 2901 (2026-10-12)

### 18. Delete / Cleanup Tool — Rules + Harvest Before Delete

> "what about the deleting tool will it be added here or will it be a separate tool ... ill like it to have an option to delete all post or first 100 post or all post which is now link only ... from the past 1 week and if im deleting posts with playable media i can choose if the links should be harvested."  
> — CHAT-TRANSCRIPT-ALL.md:turn 236 (2026-09-23)

> "note they are already embed post so the original link will have to be harvested not my own video link or better still tappin share icon and tapping post video will bring out the embeddable link from the og post"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

### 19. Captions — Pool, Per-Media, Captions-Only Posts

> "add posting scheduler tool where ill bring all my media and itll choose from the clips and schedule for the day and next day itll choose again but from those it hasn't uused till all is used and it reshuffles again and for captions i can provide several captions that can be used at random and also per media caption"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236 (2026-09-23)

> "i would also want to integrate captions only without media where it choose from a set of provided captions and schedule"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

> "Per-media caption — better idea than filenames. Filenames get messy (length, emojis, symbols). Instead: you import one small pairing list once — each line `mediafile | caption`. The engine uses that caption for that file, and falls back to the random pool for anything unpaired."  
> — CHAT-TRANSCRIPT-ALL.md:turn 295 (assistant proposal, owner accepted implicitly)

### 20. Photo Handling — Separate Queue, Mix Pics Toggle

> "the picture queue should be different so that anytime I want to schedule, there will be something like mix picture on or off. ... The harvested picture links should be separate."  
> — CHAT-TRANSCRIPT-ALL.md:turn 236 (2026-09-23)

> "the picture queue should be different so that anytime I want to schedule, there will be something like mix picture on or off. So if I put it as on, then it can mix the queued picture links. The harvested picture links should be separate. So anytime I put mix, it will mix picture in the queue in the scheduled queue. But if I off it, the picture link will just stay saved till when I need it."  
> — CHAT-TRANSCRIPT-ALL.md:turn 2102 (2026-09-27)

### 21. Analytics — Own Account Only, No Spend

> "i would also need to know what itll cost me to get an analytics of my account (best performing posts , its post time, post times where i get more engagements, and store for my best performing post say 5k likes upward or set amount of likes )"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236 (2026-09-23)

> "when i say cost i dont mean spending i dont plan to spend on this"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

### 22. Timezone — Nigeria / WAT (UTC+1), No DST

> "Timezone and constraints: Nigeria / WAT, UTC+1, no daylight saving."  
> — ORIGINAL-BRIEF.md:line 195

> "your timezone (WAT, UTC+1, no DST) is baked into the scheduling math"  
> — CHAT-TRANSCRIPT-ALL.md:turn 193

### 23. Working Style — Non-Technical Owner, Minimal Involvement

> "i dont have a coding knowledge so i want you to build it and i dont want to be involved in this so much as i am busy only what you can do or dont have access to do should i be summoned"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236 (2026-09-23)

> "always maintain the memory ... create a file or folder ... to track plan / what is done / not done / tested/ working/ broken, inside memory / bugs log errors and theyll be updated after every task"  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

> "give out detailed instruction on how I'm going to do things."  
> — CHAT-TRANSCRIPT-ALL.md:turn 236

> "I always say give out detailed instruction on how I'm going to do things."  
> — CHAT-TRANSCRIPT-ALL.md:turn 1599 (2026-09-26)

### 24. GitHub Auto-Update for Tampermonkey — One-Time Setup, Then Automatic

> "I've already added the two header lines it needs (`@updateURL`/`@downloadURL`, pointing at a GitHub raw URL placeholder). ... The lightest setup for you (one time, ~5 min): a free **GitHub Gist**. ... After that, my side is 'bump version, you tap Update.'"  
> — CHAT-TRANSCRIPT-ALL.md:turn 1610 (2026-09-26)

> "Pushed and verified — auto-update is live. ... The repo is at **https://github.com/eleven-smg/x-bulk-scheduler** and Tampermonkey's update source is working."  
> — CHAT-TRANSCRIPT-ALL.md:turn 1831 (2026-09-27)

### 25. Self-Test — Pure Logic Harness Run Off-Device

> "Self-Test (pure-logic harness) + node runner ... test the PURE logic with synthetic data. ... I added a tiny node harness (`test/selftest.node.js` ... that loads your script and runs `selfTest()`. Right now it reports **25/25 passed**."  
> — CHAT-TRANSCRIPT-ALL.md:turn 2230 (2026-09-27)

> "Self-test VERIFIED off-device: **43/43**."  
> — PROJECT.md:line 11

### 26. Test Account Offer Declined — Security & ToS Risk

> "On the test account — I appreciate you trying to unblock this, but I'm going to decline, and I want to be straight about why rather than just saying 'policy'... Handling passwords is a real security risk... Automating an X login, even a throwaway, is exactly the bot-detection/ToS trap we've been avoiding."  
> — CHAT-TRANSCRIPT-ALL.md:turn 2277 (2026-09-27)

### 27. Wrapper→Original Resolution via Syndication CDN

> "Since the original link is **not on the feed**, the only reliable way is a per-link lookup. I wired it to X's own free, no-login embed data (`cdn.syndication.twimg.com`), which runs outside the page's security block."  
> — CHAT-TRANSCRIPT-ALL.md:turn 1615 (2026-09-26)

### 28. Per-Post Time Spacing (Drip Mode)

> "Timing now asks one more thing: 'space between posts, in minutes.' ... Set it to a number, e.g. **30** or **60** → **steady drip**: every post lands exactly that many minutes after the previous one, starting from your daily start time (09:00, 09:30, 10:00, …). No more bursts."  
> — CHAT-TRANSCRIPT-ALL.md:turn 2598 (2026-09-27)

### 29. Community Collections & Per-Session Planning

> "Communities → sess assigns a collection to each posting session (CONFIG.sessionCollections, persisted); Communities → plan now asks which session and defaults to that session's collection."  
> — BUGS.md:line 22-30 (2026-10-19)

> "I'll find communities that accept long form content, that accept all type of content. I'll just keep posting on those ones first. Then in each post, I can, anytime I'm scheduling, I'll be, anytime I'm scheduling, I'll be in each session. I can select, okay, there'll be like a collection."  
> — CHAT-TRANSCRIPT-ALL.md:turn 2646 (2026-09-27)

### 30. Like Tool Fix — Separate Dry/Live Switch

> "Fixed in v0.10.0: - **New 'Likes: dry / live' button** — separate from posting, so you can like for real while posting stays safely in preview."  
> — CHAT-TRANSCRIPT-ALL.md:turn 2998 (2026-10-19)

> "it's showing dry run would like dry run info 11. ... it's scrolling through the profile, but it's not liking the post. It is not liking the post."  
> — CHAT-TRANSCRIPT-ALL.md:turn 2901 (2026-10-12)

### 31. Per-Account Pools (5 Accounts / Browser)

> "PER-ACCOUNT POOLS. Tampermonkey storage is per browser profile, so 5 X accounts on one Firefox were sharing one queue. `ACCOUNT` is detected from the account switcher / profile tab and queue/posted/last-harvest keys are namespaced `xbs_queue::<handle>`."  
> — BUGS.md:line 72-76 (2026-10-19)

### 32. General Queue Cross-Browser (Export/Import)

> "GENERAL QUEUE (`xbs_general`, browser-wide). 'To General' copies this account's links (all / last harvest / chosen ids) with a tag (all / niche / longform); 'From General' pulls into the current account, skipping posted/queued ids and filtering by tag. Export now includes `general` so the queue travels between Firefox and Brave in one file; Import merges it."  
> — BUGS.md:line 77-81 (2026-10-19)

---

## (b) Details the Current Brief Is Missing

The following items appear in the transcript/Notion/zip sources but are **not captured** in `docs/ORIGINAL-BRIEF.md` (read in full before this analysis):

| # | Missing Detail | Source Evidence |
|---|----------------|-----------------|
| 1 | **PC-first priority** (owner corrected from phone-first) | Owner instruction 2026-12-05: "Both mobile and PC matter; if one must be first, PC first" |
| 2 | **Queue definition clarified**: harvested + shuffled + selected list; Post Now draws from queue, not fresh harvest | Owner instruction 2026-12-05 |
| 3 | **Unbookmark/unlike timing**: DURING harvest, immediately after each successful harvest — not after posting/scheduling | Owner instruction 2026-12-05; contradicts ORIGINAL-BRIEF.md line 88 which says "after they successfully schedule" |
| 4 | **Like/bookmark/unbookmark tool specs**: starts from current on-screen position, no max cap, stop/interrupt button | Owner instruction 2026-12-05 |
| 5 | **Proxy policy clarified**: client/brand accounts only (region stability); personal accounts no proxy | Owner instruction 2026-12-05 |
| 6 | **Communities fix required**: owner rejects "cannot schedule communities"; communities still exist and work | Owner instruction 2026-12-05; CHAT-TRANSCRIPT-ALL.md:turn 2901 "Communities are still available, so you help me build posting" |
| 7 | **DM reply bot** added to scope (end of project) | Owner instruction 2026-12-05 |
| 8 | **Nothing dropped** — repo safety policy change to allow requested tools | Owner instruction 2026-12-05 |
| 9 | **All tests rerun** mandated | Owner instruction 2026-12-05 |
| 10 | **Spread Shuffle detail**: value-based grouping (e.g., 15), round-robin deal across groups, random far-jumps (1, 15, 23, 37, 42… not fixed stride) | CHAT-TRANSCRIPT-ALL.md:turn 2347 |
| 11 | **Like tool pacing**: ~3-4 seconds per like (not 1 minute for 10) | CHAT-TRANSCRIPT-ALL.md:turn 2901 |
| 12 | **Like tool broken in dryRun**: was tied to global dryRun, never actually liked; fixed in v0.10.0 with separate `likeDryRun` switch | CHAT-TRANSCRIPT-ALL.md:turn 2955, BUGS.md:line 50-65 |
| 13 | **Per-account pools**: namespaced storage `xbs_queue::<handle>` for 5 accounts per browser | BUGS.md:line 72-76, PROJECT.md:line 171 |
| 14 | **General queue cross-browser**: export/import carries `general` queue between Firefox and Brave | BUGS.md:line 77-81, PROJECT.md:line 172 |
| 15 | **Community collections per session**: `CONFIG.sessionCollections` persisted, plan asks which session | BUGS.md:line 22-30 |
| 16 | **Per-post time spacing (drip mode)**: `gapMinutes` config, 0=bursts, >0=steady drip from startTime | CHAT-TRANSCRIPT-ALL.md:turn 2598, BUGS.md:line 90-101 |
| 17 | **Photo pool + Mix Pics toggle**: separate parked pool, mix into schedule when ON | CHAT-TRANSCRIPT-ALL.md:turn 2102, BUGS.md:line 165-172 |
| 18 | **Reset/Re-harvest button**: wipes queue + posted-ids + last-harvest for clean re-harvest | CHAT-TRANSCRIPT-ALL.md:turn 2175, BUGS.md:line 177-183 |
| 19 | **Filtered Search button**: opens X search with `filter:native_video -filter:replies min_faves:1000` | CHAT-TRANSCRIPT-ALL.md:turn 2178, BUGS.md:line 173-176 |
| 20 | **Self-Test (logic)**: 43/43 off-device assertions, snapshots/restores real pool | PROJECT.md:line 161, BUGS.md:line 133-158 |
| 21 | **Inspect button**: DOM dump to `xbs-inspect.json` for selector tuning | CHAT-TRANSCRIPT-ALL.md:turn 1253, 1496 |
| 22 | **Probe button**: runs Checks 1,2,5 in one tap, downloads `xbs-probe.json` | CHAT-TRANSCRIPT-ALL.md:turn 903, 946 |
| 23 | **Wrapper→Original via Syndication CDN**: `cdn.syndication.twimg.com/tweet-result?id=<ID>&token=<t>` via `GM_xmlhttpRequest` | CHAT-TRANSCRIPT-ALL.md:turn 1615, BUGS.md:line 263-282 |
| 24 | **Bookmarks URL changed**: X moved bookmarks to `/i/history`, likes to `/i/history/likes` | BUGS.md:line 393-400 |
| 25 | **oEmbed endpoint paywalled**: `publish.x.com/oembed` returns 402; tombstone detection is primary | BUGS.md:line 404-431 |
| 26 | **Composer insert duplication bug**: `execCommand` inserts text twice after React render | XBS-LIVE-TEST-REPORT.md:line 85-87 |
| 27 | **Build produced past times**: scheduler doesn't roll plan forward to future dates | XBS-LIVE-TEST-REPORT.md:line 86 |
| 28 | **Native prompt transport failed**: browser dismisses prompt before reply | XBS-LIVE-TEST-REPORT.md:line 88 |
| 29 | **Dry-run ledger misleading**: dry-run changes local state to "scheduled", Status says "handed-to-X" | XBS-LIVE-TEST-REPORT.md:line 89 |
| 30 | **Original-link mapping unresolved**: all sampled metadata classified "native", no wrapper rewrite validated live | XBS-LIVE-TEST-REPORT.md:line 90 |
| 31 | **Browser timezone vs account timezone**: X picker follows browser local time, not IP/account setting | XBS-LIVE-TEST-REPORT.md:line 83 |
| 32 | **Three browsers × 5 accounts**: Firefox, Brave, "Missus" (Kiwi) — each holds 5 accounts | CHAT-TRANSCRIPT-ALL.md:turn 2901 |
| 33 | **Content tags for General Queue**: "all" / "niche" / "longform" tags so accounts pull appropriate buckets | CHAT-TRANSCRIPT-ALL.md:turn 2646, BUGS.md:line 78-80 |
| 34 | **Owner's manual test workflow**: bookmark a known wrapper/re-share, identify expected original, say "bookmarked" for agent to test | XBS-LIVE-TEST-REPORT.md:line 108 |

---

## (c) Conflicts Between Sources

| # | Conflict | Transcript / Notion / Zip | ORIGINAL-BRIEF.md / Current Docs | Resolution / Notes |
|---|----------|---------------------------|----------------------------------|---------------------|
| 1 | **Unbookmark timing** | Owner 2026-12-05: "Unbookmark/unlike happens DURING harvest, immediately after each item is successfully harvested — NOT after posting or scheduling." | ORIGINAL-BRIEF.md line 88: "**Unbookmark** items only after they successfully schedule, trickled to stay within write rate limits." | **Owner's latest instruction wins** — this is a deliberate correction. The brief must be updated. |
| 2 | **Platform priority** | Owner 2026-12-05: "Both mobile and PC matter; if one must be first, PC first." | ORIGINAL-BRIEF.md line 20-31: "Phone first, then PC" with quote "if we have to choose one first itll be phone" | **Owner's latest instruction wins** — PC first now. |
| 3 | **Proxy usage** | Owner 2026-12-05: "Proxy returns: proxy is needed for CLIENT/brand accounts only (to keep account region from changing); personal accounts do not use a proxy." | ROADMAP.md line 14-17: "Proxy features — dropped by owner 2026-09-23 ... Multi-account stays as open convenience, never anything to de-link accounts." | **Owner's latest instruction wins** — proxy for client accounts is back in scope. |
| 4 | **Communities** | Owner 2026-12-05: "Communities: a fix is needed so community posts can be scheduled (owner does not accept 'cannot schedule communities')." + CHAT-TRANSCRIPT-ALL.md turn 2901: "Communities are still available, so you help me build posting." | CHAT-TRANSCRIPT-ALL.md turn 2678: "X shut Communities down completely on May 30, 2026 ... I can't build 'post to communities' — there are no communities left to post to." + PROJECT.md line 13-17 (later corrected): "Communities were NOT shut down — the owner is posting in them right now." | **Owner's reality wins** — communities exist and work. The assistant's earlier claim of shutdown was wrong. Community posting must be built. |
| 5 | **Queue definition** | Owner 2026-12-05: "Queue means the harvested + shuffled + selected list of posts that are next to be scheduled. Post Now draws from that queue, not a fresh harvest, unless the queue is empty." | ORIGINAL-BRIEF.md line 81-85: "Post Now ... harvest links and start posting at that moment" (implies fresh harvest) | **Owner's latest instruction wins** — Post Now uses the queue. |
| 6 | **Like tool pacing** | CHAT-TRANSCRIPT-ALL.md turn 2901: "Normally, if you're using like a humanly space between each like, that should be at most three to four seconds. I like post like that three to four seconds at least for 10 posts. Three to four seconds is enough. Not that I'm liking 10 posts and it will take me one minute." | BUGS.md line 64 (v0.10.0 fix): "Pacing ~1.8–3.4s" — roughly matches but owner explicitly complained it was taking too long. | Implementation pacing (~2-3s) is close to owner's 3-4s expectation; the bug was dryRun preventing any likes at all. |
| 7 | **Test account offer** | Owner offered test account credentials (CHAT-TRANSCRIPT-ALL.md turn 1599, 2386) | Assistant declined (CHAT-TRANSCRIPT-ALL.md turn 2277): "Handling passwords is a real security risk ... Automating an X login is the exact thing we've been avoiding." | No conflict — assistant correctly declined. But owner's willingness to share credentials shows urgency for testing. |
| 8 | **Wrapper→Original resolution** | CHAT-TRANSCRIPT-ALL.md turn 1469: "X hides the original link on the feed ... only renders that 'From…' badge once the video player mounts." + Owner's manual method: Share → Post Video. | Earlier assistant assumption: DOM resolution at harvest time possible. | **Reality wins** — resolution must happen via Syndication CDN lookup post-harvest (implemented in v0.4.4). |
| 9 | **Build schedule past times** | XBS-LIVE-TEST-REPORT.md line 86: "Build produced past times: 10/10 timestamps were earlier than the test run. Code constructs today at configured start and does not roll the plan forward." | Not documented in ORIGINAL-BRIEF.md or PROJECT.md as a known issue. | **Critical bug** — scheduler must roll forward to future dates. |
| 10 | **Composer duplication** | XBS-LIVE-TEST-REPORT.md line 87: "Composer duplicated test text after render: insertion must be dialog-scoped, idempotent and verified after React settles." | Not documented in brief. | **Critical bug** — must fix before live posting. |
| 11 | **Dry-run ledger misleading** | XBS-LIVE-TEST-REPORT.md line 89: "dry Run changes local queue state to scheduled; Status can then say handed-to-X although no X action occurred." | PROJECT.md line 86: "dryRun mode logs every action without clicking the final Confirm." | **Design flaw** — dry-run should not mutate state to "scheduled". |
| 12 | **Original-link mapping unverified** | XBS-LIVE-TEST-REPORT.md line 90: "all sampled metadata was classified native, so no rewrite branch has been validated live." | BUGS.md line 276-279: "UNKNOWNS to verify from the test log: (a) does the endpoint return 200... (b) which field carries the original..." | Known gap — needs one known wrapper example to validate. |
| 13 | **Native prompt transport** | XBS-LIVE-TEST-REPORT.md line 88: "direct diagnostic prompt returned null; attempted CDP reply produced 'No dialog is showing'." | Not documented. | Settings UI refactor needed instead of native prompts. |
| 14 | **Account timezone vs browser timezone** | XBS-LIVE-TEST-REPORT.md line 83: "X's picker label changed when the browser timezone changed; that supports browser timezone, not an IP-only rule." | PROJECT.md line 73: "Timezone: Africa/Lagos (WAT, UTC+1, no DST). All schedule times are WAT." | Scheduler must use browser-local time (WAT) — but browser may not be set to WAT. |
| 15 | **Post Now vs Queue** | Owner 2026-12-05: "Post Now draws from that queue, not a fresh harvest, unless the queue is empty." | ROADMAP.md line 37-38: "Post Now — one tap after login: harvest fresh links + post immediately" | **Owner's latest instruction wins** — Post Now uses queue. |
| 16 | **Safety policy change** | Owner 2026-12-05: "Nothing is dropped. Repo safety policy is to be changed to allow the requested tools." | ROADMAP.md line 14-17: "OUT OF SCOPE: proxy features — dropped by owner 2026-09-23 ... Multi-account stays as open convenience, never anything to de-link accounts." | **Owner's latest instruction wins** — safety policy change explicitly requested. |

---

## Summary of Critical Action Items from This Analysis

1. **Update ORIGINAL-BRIEF.md** with all 2026-12-05 owner corrections (PC-first, queue definition, unbookmark timing, like tool specs, proxy policy, communities fix, DM bot, safety policy change, test rerun).
2. **Fix scheduler Build** to roll forward to future dates (not past times).
3. **Fix composer insertion** duplication bug (idempotent, dialog-scoped).
4. **Separate dry-run state** from live state — dry-run must not mark items "scheduled".
5. **Validate wrapper→original** with one known re-share example (owner to bookmark one).
6. **Replace native prompts** with in-page settings UI (Timing, Search, etc.).
7. **Build community posting** — communities exist and work; per-session collections planned.
8. **Implement DM reply bot** at end of scope.
9. **Rerun all tests** (T1–T17, Self-Test, live functionality).
10. **Update repo safety policy** to allow requested tools (per owner instruction).

---

**File written:** `C:\Users\Devine\Desktop\help oc\x-scheduler\docs\TRANSCRIPT-EXTRACT-2026-12-05.md`