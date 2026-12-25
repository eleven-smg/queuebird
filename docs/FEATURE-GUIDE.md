# Queuebird feature guide

**Applies to:** extension `v0.18.2` · updated 2026-12-25
**Written for:** the owner, with no coding knowledge assumed.

This guide covers **every control in the extension dashboard**: what it is, what
it actually does, exactly how to use it, and what happens if you skip it. It is
written from the shipped dashboard (`extension/dashboard/index.html`) and the
code behind it, not from the older userscript and not from the plan.

> **Read this first.** This build is a **partial rebuild**. It is not yet the
> full product you asked for. Every section below is marked with one of these
> labels so nothing is oversold:
>
> | Label | Meaning |
> |---|---|
> | **LIVE** | Works in this build, including on real X where stated. |
> | **PREVIEW** | Computes and shows a result locally; it changes nothing on X. |
> | **READ-ONLY** | Reads the open X page; never clicks, likes or follows. |
> | **NOT BUILT** | The control exists but is deliberately disabled, or the feature is missing. |
>
> The agreed target, the missing features and the build order are in
> [`REBUILD-PLAN.md`](REBUILD-PLAN.md). Plain definitions of the words are in
> [`GLOSSARY.md`](GLOSSARY.md). The owner's corrections are in
> [`OWNER-CORRECTIONS-2026-12-05.md`](OWNER-CORRECTIONS-2026-12-05.md).

---

## 1. What Queuebird is

Queuebird is a Chrome extension that adds a dashboard beside X. In **this
build** it can:

- keep a local profile book, one entry per X handle;
- read the open X tab into a per-profile Library, scrolling for up to 200 new
  posts per run and skipping what is already saved;
- plan a timetable preview from post ids, locally;
- preview the exact caption, link and time of a post;
- **schedule one real post at a time** through X's own composer and native
  scheduler, after a tick-box confirmation;
- **publish immediately** with **Post Now** — several posts, one after another,
  refilling from your Bookmarks when the queue runs dry;
- **schedule a whole preview in one go** with **Schedule all** — each slot is
  handed to X's native scheduler with a caption from the weighted pool plus the
  post's link;
- **like or save posts from the page you are on** (including Home), stopping
  when you press Stop;
- **unlike or unbookmark what a harvest just collected**, only if you tick the
  box and only after the posts are safely saved;
- **harvest a saved list of accounts one by one** with **Harvest each account**;
- **resolve a quote or repost wrapper to the original post** during harvest — the
  Library stores the original with a `via wrapper …` note (local, verified
  2026-12-22; live on X is pending — see 5.12);
- **plan community posts locally** — collections of communities, sessions
  mapped to collections, and a spread plan (live community posting is blocked
  in this build; see section 8);
- **park a photo pool and mix it in** — tick **Collect photos (parked pool)** in
  Sources, then switch on **Mix Pics** in Library so parked photos are folded
  between links in **Send available to Plan** and **Post Now**, and photo posts
  scheduled through **Schedule all** use the photo link (a link to the photo
  post, not an image upload; local, verified 2026-12-21; live on X is pending —
  see 5.7);
- **scan the open Likes or Bookmarks tab** in Cleanup, filter with five retention rules, see which posts have a proven save, and run paced unlike/unbookmark batches with Stop and resume (built and verified locally; live on X pending — see section 11);
- **share posts between accounts with the General Queue** — one browser-wide queue every profile can add to and pull from, tagged `all` / `niche` / `longform`, skipping posts the pulling account already holds, with JSON export/import, a two-step clear and a read-only cross-account stagger guide (built and verified locally 2026-12-25; live on X pending — see 5.13);
- export diagnostics, a profile book, and a private backup.

It cannot yet do the things that made the original product a *bulk* scheduler:
live profile analytics or a live DM inbox — and live community posting is blocked
on X until a member account is available. Those are staged in the rebuild plan.
(A shared General Queue across profiles is built locally — see 5.13 — but
planning on real X accounts is live pending, and the cross-account stagger is
guidance only: nothing is scheduled automatically for another account.
Per-media captions, caption-only posts and own-media rotation are built locally
— see 6.5–6.7; uploading a media file to X is **not** built.)

### The two surfaces

| Surface | Where it is | What it does |
|---|---|---|
| **Dashboard** | Click the Queuebird toolbar button, or the small Queuebird chip at the bottom-right of any `x.com` page | Ten workspaces: Accounts, Sources, Library, Plan, Publish, Communities, DM Bot, Analytics, Cleanup, Settings |
| **Queuebird chip** | Bottom-right of `x.com` and `twitter.com` pages | Opens the dashboard in a tab. It never touches the composer, the queue or the account |

### Quick start, click by click

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top-right).
3. Click **Load unpacked**.
4. Select the `extension` folder (or the unzipped release folder).
5. Open `x.com` and sign in.
6. Click the Queuebird toolbar button, or the chip at the bottom-right of X.
7. Go to **Accounts**.
8. Type your handle in **Add profile** and click **Add profile**.
9. Type the same handle into **Handle shown on the X tab**.
10. Go to **Sources**, open your Bookmarks page on X, then click **Harvest open
    X tab**.
11. Go to **Library** and check what was collected.
12. Go to **Plan**, click **Send available to Plan** if you want the timetable
    preview, or go straight to **Publish**.
13. In **Publish**, fill **Caption**, **Link** and **When**, then click **Build
    preview**.
14. Only when the preview is exactly right: tick the confirmation box and click
    **Schedule live**.

Nothing on X changes until step 14, and step 14 schedules **one** post.

---

## 2. The header and status strip

**What it is:** the row at the top of the dashboard. It is a readout, not a set
of controls.

**What it shows:**

| Item | Meaning | How to read it |
|---|---|---|
| **Account** | The handle of the active profile | `@example` or `not connected` means no profile is selected |
| **Dry-run: on** | Build-wide safety label | Always on and locked. Live publishing is a separate per-run decision inside Publish, not a global switch |
| **Queued** | Number of entries in the shared General Queue record (`general::shared`) | Counts every profile's tagged entries (5.13); reads `0` when the queue is empty, missing or unreadable |
| **Next slot** | Earliest planned time in that record | Stays `not planned`: General Queue entries carry no scheduled time, and the Plan/Publish timetable is not written to that record |
| **N stored keys** (under the brand) | How many local storage records the dashboard can see | A health readout; more keys mean more saved data |

**How to use it:** read it before acting. If **Account** is wrong, nothing live
will run.

**If you skip it:** you may try to publish while the dashboard is pointed at the
wrong profile, and the identity gate will refuse you with a message you did not
expect.

---

## 3. Accounts

One profile is active at a time. The Library, warm-up plan and previews all
belong to the active profile.

### 3.1 Refresh profile — **LIVE**

**What it is:** a re-read of the locally stored profile book.

**What it does:** reloads profiles, the active selection and status from local
storage. It reads **nothing** from X and writes nothing to X.

**How to use it:** Accounts → **Refresh profile**. Use it after changing
something in another dashboard tab.

**If you skip it:** the dashboard may show an old profile name or old limits
until you reload the page.

### 3.2 Acting as — **LIVE**

**What it is:** the profile selector.

**What it does:** changes which Library, warm-up plan, limits and previews the
dashboard shows. It does **not** switch accounts on X; you do that in X.

**How to use it:** Accounts → **Acting as** → pick a handle.

**If you skip it:** you will harvest, plan and publish against the wrong
profile's Library, even though X is signed in as someone else.

### 3.3 Add profile — **LIVE**

**What it is:** a local address-book entry for an X handle.

**What it does:** stores the handle in this browser profile. A handle is 1–15
letters, digits or underscores; a leading `@` is accepted and removed. It does
not verify that the account exists, and it does not touch X.

**How to use it:** Accounts → type the handle under **Add profile** → click
**Add profile**.

**If you skip it:** Sources refuses to harvest (`Choose a profile first.`) and
Publish/Cleanup cannot be armed.

### 3.4 Handle shown on the X tab — **LIVE (safety gate)**

**What it is:** the identity check that stops you posting from the wrong
account.

**What it does:** compares the handle you type here with the handle the open X
page reports. Publish and Cleanup stay blocked until they match. It does not
read cookies or passwords.

**How to use it:** Accounts → **Handle shown on the X tab** → type exactly the
handle visible on the X tab (for example `winniegoonx`).

**Messages you may see, and what they mean:**

| Message | What to do |
|---|---|
| `Choose a profile first.` | Add or select a profile |
| `Enter the handle shown on the X tab before acting.` | Type the handle into the box |
| `The X tab shows a different account. Confirm it before acting.` | You are signed in as someone else on X, or typed the wrong handle |
| `The active profile status is unknown. Confirm it first.` | Refresh the profile, then check again |

**If you skip it:** live publishing is impossible by design — this is the guard
that prevents posting to the wrong client account.

### 3.5 Profile stats — **LIVE**

**What it is:** four readouts for the active profile: **Warm-up stage**,
**Status**, **Timezone**, **Daily cap**.

**What it does:** shows stored values. `0` in a limit means "not configured",
not "block everything".

**How to use it:** read them before a live run, especially **Timezone**.

**If you skip it:** a profile left on `UTC` will make X's picker show a time one
hour off for a Nigerian account, and the live run will be refused with
`instant-mismatch`.

### 3.6 Warm-up plan — **PREVIEW**

**What it is:** a local plan for ramping a new or client account up slowly.

**What it does:** stores a target per day in the form `posts,replies,follows`,
computes what remains, and grades risk. It posts and follows nothing.

**How to use it:**

1. Accounts → open **Warm-up plan**.
2. In **Days**, type one line per day, for example:

   ```
   5,3,1
   8,5,2
   12,8,3
   ```

3. Click **Save plan**.
4. After you do an action on X by hand, click **Record post**, **Record reply**
   or **Record follow** so the tool's count matches reality.
5. Click **Export warm-up CSV** if you want a spreadsheet copy.

**What you will see:** **Day**, **Risk level**, and **Posts / Replies / Follows
remaining**. Risk is `ok` below 60% used, `watch` from 60%, `high` from 90%, and
`over` above target.

**Limits:** check-offs are cumulative and are **not** reset each day; check the
**Day** readout before trusting "remaining". A malformed line refuses the whole
save.

**If you skip it:** you get no pacing guidance for a fresh account, which is
where mistakes are most expensive.

### 3.7 Guardrails — **PREVIEW**

**What it is:** a calculator for the rate-limit policy.

**What it does:** shows the per-day, per-run, hard-ceiling and spacing numbers
for `posts`, `likes`, `cleanup` and `harvest`, then answers "may I do one more?"
for a scenario you type in. It records nothing and cannot raise a cap.

**How to use it:** Accounts → **Guardrails** → pick an **Action** → enter **Used
today**, **Used this run**, **Last action (minutes ago)** and **Recent
failures** → click **Check one more**.

**What you will see:** allow or deny, with the reason. **Circuit breaker:
closed** means no breaker is open.

**If you skip it:** you are guessing at safe volumes. It is a preview, so it
does not enforce anything for you.

### 3.8 Profile settings — **LIVE**

**What it is:** the editable limits for the active profile.

**What it does:** stores **Timezone** (an IANA name such as `Africa/Lagos`),
**Posts per day**, **Replies per day** and **Follows per day** locally.

**How to use it:** Accounts → **Profile settings** → edit → **Save profile**.

**If you skip it:** the account stays on the default zone (`UTC`), which breaks
live scheduling for a WAT account.

### 3.9 Import profiles — **LIVE**

**What it is:** a bulk way to restore handles from a Queuebird export.

**What it does:** validates the whole paste, then stores it. All-or-nothing: one
bad entry, one duplicate handle, or more than 50 profiles refuses the whole
import.

**How to use it:** Accounts → **Import profiles** → paste the JSON → **Import**.

**If you skip it:** you retype handles by hand.

### 3.10 Export profile data — **LIVE**

**What it is:** a download of the profile book.

**What it does:** downloads `queuebird-profiles.json`. It does **not** include
the Library, captions or the activity log.

**How to use it:** Accounts → **Advanced** → **Export profile data**.

**If you skip it:** you have no portable copy of the profile book.

### 3.11 Brand proxy (one browser per brand) — **LIVE (guard verified on X 2026-12-20)**

**What it is:** an optional proxy record on each profile, plus a check that
refuses to touch X when the browser you are using is not on that proxy.

**Why it is built this way:** Chrome cannot give a different proxy to one tab
or to one extension profile. The honest model is **one Chrome window per
brand**: its own `--user-data-dir` (own logins, own Queuebird data) and its own
`--proxy-server`. Queuebird cannot change that setting for you, so instead it
**reads** the browser's proxy and refuses live actions that would leave
through the wrong exit.

**How to use it:**

1. Make the brand's window. Run
   `node scripts/brand-launcher.js --name "Acme" --proxy http=proxy.example.com:8080 --dir "C:\qb-brands\acme"`
   and paste the printed line into the Run box, or add `--write` to get a
   double-clickable `Brand-Acme.cmd`. Omit `--proxy` for a direct connection.
2. In **that** window install Queuebird (`chrome://extensions` → Load unpacked
   → the `extension` folder) and sign in to the brand's X account.
3. Accounts → select the brand profile → **Proxy** = HTTP or SOCKS5, **Proxy
   host** = hostname or IP (no `http://`, no `user:pass@`), **Proxy port** =
   1–65535 → **Save profile**.
4. The Accounts card shows two rows: **Proxy** (what you configured: `direct`
   or `http proxy.example.com:8080`) and **Browser proxy** (what Chrome
   actually reports: `system`, `direct`, or the fixed rule).

**When it refuses** (a note appears and the button does nothing):

| Note | Meaning | Fix |
| --- | --- | --- |
| *The browser's proxy could not be proven for this profile…* | Profile has a proxy, but Chrome reports `system`, `auto_detect`, `pac_script`, or a rule it cannot read | Launch that brand's window with `--proxy-server` (step 1) and reload the dashboard |
| *This browser is not on the proxy set for @handle…* | Chrome is on a different proxy (or direct) than the profile says | Use the brand's own window, or correct the profile |
| *This build cannot read the browser's proxy…* | The `proxy` permission is missing (old build) | Reload the unpacked extension |

A profile with **no proxy** always runs: no proxy means no promise to verify.

**Limits:** proxy username/password is deliberately unsupported and never
stored (use an IP-allowlisted proxy). The guard checks the browser setting, not
the exit IP — a proxy that is configured but dead will still be allowed
through the check and then fail at X itself. Install prompt now includes a
proxy-settings warning because of the `proxy` permission.

**If you skip it:** every brand shares one IP, which is exactly the setup that
gets accounts linked.

---

## 4. Sources

Harvesting is **READ-ONLY by default**. It reads and, when asked, scrolls the
page for you; it never clicks a post, likes or follows — unless you explicitly
tick an unlike/unbookmark box (see 4.1).

### 4.1b Like or save from here — **LIVE (verified on X, 2026-12-07)**

**What it is:** the one write tool besides publishing. It likes and/or saves
real posts on the open X tab.

**What it does:** starting at the **current scroll position**, on any page that
renders posts (Home included), it walks the posts, clicks Like and/or Save on
each it has not already actioned, and scrolls for more until it has acted on
the number you set or the page runs out. Every action is verified by reading
the button state back; three unverified actions in a row stop the run. Already
done posts are skipped and do not use up the count.

**How to use it:**

1. On X, scroll to where you want to start.
2. Dashboard → **Sources** → the **Like or save from here** card.
3. Set **Posts to act on** (no maximum; the safety rails below still apply).
4. Tick **Like**, **Save (bookmark)**, or both.
5. Leave **Safety rails (50 per run)** ticked to cap one run at 50 posts;
   untick to remove that cap (the pace never changes).
6. Tick the confirmation, then **Start run**. **Stop run** ends it after the
   current post.

**What you will see:** a summary — posts acted on, liked, saved, skipped as
already done, elapsed seconds, and whether you stopped it.

**Limits:** the pace is 1.8–3 seconds between posts and is not adjustable.
Likes and saves count toward X's automation limits; roughly 50 likes a run and
a much smaller number per day are the safe zone — the rails cap the run at 50
when ticked. There is **no day ceiling counter yet**.

### 4.1 Harvest open X tab — **VERIFIED LIVE 2026-12-18**; photo collection **LOCAL, VERIFIED 2026-12-21 — LIVE PENDING**

**What it is:** the collector.

**What it does:** reads the open X tab, **scrolls for more posts when asked**,
up to the number you set, parses each status link, classifies whether media is
visible, and stores the result in the active profile's Library. With
**Continue after saved posts** ticked it skips everything the Library already
holds, so the next run resumes instead of reading the top of the page again.

**How to use it:**

1. On X, open the page you want: **Home**, **Bookmarks**, **Likes**, a
   **profile**, a **search result** or a **list**.
2. Click the Queuebird chip to open the dashboard (keep the X tab open).
3. Go to **Sources**.
4. Set **Posts this run** (1–200; default 50).
5. Leave **Scroll for more** ticked if you want posts below the fold.
6. Leave **Continue after saved posts** ticked for the normal "keep going"
   behaviour; untick it to re-read from the top.
7. Leave **Allow any page** unticked. Harvest only reads pages you chose:
   Home, Bookmarks, Likes, a profile, Search, a List or a Community. On any
   other page — Settings, Explore, a single post — it refuses and says so, so
   X's injected recommendations never sneak into your Library. Tick it only
   when you deliberately want "whatever this page renders".
8. **Optional cleanup** — three more boxes, all off by default:
   - **Unlike after harvest (Likes page only)** — after the posts are safely
     stored, unlike the ones this harvest just collected. Only works when the
     open tab is your Likes page; on any other page the plan comes back empty
     and nothing is clicked.
   - **Unbookmark after harvest (Bookmarks page only)** — the same, for
     bookmarks, only on the Bookmarks page.
   - **Dry run (collect only, never click)** — reports how many posts it
     *would* touch and clicks nothing.

   Safety: cleanup runs **only after** the Library write succeeded (a failed
   save never costs you a like or a bookmark), only on posts that were newly
   added (older Library entries are never touched), with the same human pace
   and the same three-failures-then-stop rule as Like/save.

   **Verified on live X (2026-12-18):** on the Likes page a dry run collected
   2 posts and clicked nothing (`Dry run: would touch 2 post(s), nothing was
   clicked.`); a following real run collected 4 more and unliked exactly those
   4 (`Cleanup: 4 changed.`), while the 2 dry-run posts stayed liked. One
   unliked post was re-opened directly and read `Likes. Like`,
   `aria-pressed="false"`. Full record: `LIVE-CHECK-HARVEST-CLEANUP.md`.
9. **Optional — Collect photos (parked pool)** — a checkbox in the harvest
   options row next to **Dry run**, **off by default** and **not remembered**:
   every fresh dashboard load starts with it unticked.

   - **Unticked (default):** photo-only posts (a post whose media is a photo,
     not a video) are skipped and counted. The harvest note adds
     `Skipped N photo post(s) (Collect photos is off).` Each skipped photo post
     is counted once per run, even when scrolling passes over it again. Link
     and video harvest is unchanged.
   - **Ticked:** photo posts are collected too (a post with a video still
     counts as a video). Collected photo rows are saved in the Library with
     media `photo`, each with an optional cosmetic thumbnail picture when one
     was captured (only an `https` address up to 500 characters is kept;
     anything else is dropped to "no image"). After every successful harvest
     save, the Library's photo rows are merged into the active profile's
     separate **parked photo pool** (see 5.7): duplicates by status id are
     ignored, up to **500** photos. The note adds
     `Photos: parked N photo(s).` when new photos were parked, or
     `Photos: the parked photo pool is full (500).` when it is full. A pool
     problem never costs you the Library save — the note only reports it, for
     example `Photos: the parked photo pool is unreadable, so no photos were
     parked.`

   The parked pool is a separate record from the Library. It is what
   **Mix Pics** reads (section 5.7 onward); the Library table still shows and
   filters every harvested item, and a pool action never deletes a Library row
   — the one thing pool actions change there is the used flag (5.10).
10. Click **Harvest open X tab**.

**What you will see:** **Collected**, **Duplicates skipped**, **Unresolved** and
**Captured**, plus a note saying how many scrolls it took. If it stopped at your
run limit, the note tells you to run again to continue. When cleanup ran, the
note ends with something like `Cleanup: 12 changed, 1 already done.` With
**Collect photos** unticked, the note also carries
`Skipped N photo post(s) (Collect photos is off).` when photo posts were seen;
ticked, it carries `Photos: parked N photo(s).` or
`Photos: the parked photo pool is full (500).`; if the pool could not be
written, the note says so instead (for example
`Photos: the parked photo pool is unreadable, so no photos were parked.`) —
the Library save itself still went through.

**Limits:** 200 new posts per run. The Library holds at most 500 posts; the
parked photo pool holds at most 500 photos per profile. Quote/repost wrappers
are resolved to the original post (see 5.12) — **local, verified 2026-12-22;
live pending**.

**Photo collection — LOCAL, VERIFIED 2026-12-21; LIVE PENDING.** The checkbox,
the skipped-photo count, photo rows with thumbnails and the harvest-to-pool
merge are verified in the built dashboard (browser smoke test and unit tests,
918 tests, 0 failures). Collecting real photo posts from live X is **live
pending** because the test account is suspended.

**If you skip it:** the Library stays empty and Plan has nothing to schedule.

**What is still missing here (rebuild plan Stage 1):** source lists for a
rights holder or their employees, and a **verified live run** of both the
harvest and the new cleanup path. The code is in place and unit-tested
(`core/harvest-action.js`, 8 tests), but it has **not** been accepted against
live X yet.

---

## 5. Library

The Library is per profile and is **not** included in the Settings backup.

### 5.1 Summary — **LIVE**

**What it is:** five counters: **Collected**, **Available**, **Unknown**,
**Used**, **Parked photos**.

**What it does:** counts the active profile's stored posts, plus **Parked
photos** — how many photos are in the separate parked photo pool (see 5.7).

**How to use it:** read it after a harvest to see whether the run added anything.

**If you skip it:** you cannot tell a failed harvest from an empty page.

### 5.2 Filters — **LIVE**

**What it is:** four ways to narrow the table.

**What it does:**

- **Availability** — all, available, unavailable, unknown.
- **Media** — all, video, photo, none.
- **Used** — all, used, unused.
- **Search** — author, text, status id or wrapper handle/id.

Filters apply immediately. Up to 100 matching rows render; the note says how
many matched in total.

**How to use it:** Library → set the dropdowns or type in **Search**.

**If you skip it:** you scroll a long table looking for one post.

### 5.3 The table — **LIVE**

**What it is:** one row per collected post: **Author**, **Post** (first 80
characters or the id), **Media**, **Availability**, **Used**. A row that was
stored from a quote/repost wrapper shows `via wrapper @handle` after the author
(5.12).

**What it does:** each row can be marked **used/unused** locally or **removed**
from the Library. Neither action touches X. The Library still shows and filters
photos (it stores every harvested item). For a **photo** row, the two actions
also reach into the parked photo pool so the two never disagree:

- **Mark used / Mark unused** on a photo row also sets the same photo's used
  flag in the parked pool — a photo marked used here can no longer be mixed in.
- **Remove** on a photo row also removes that photo from the parked pool.

**How to use it:** Library → click **Mark used** / **Mark unused** / **Remove**
on the row.

**If you skip it:** the same post can be scheduled repeatedly because nothing
marks it used.

### 5.4 Send available to Plan — **LIVE (local handoff)**; photo mix **LOCAL, VERIFIED 2026-12-21 — LIVE PENDING**

**What it is:** the bridge from collected posts to the timetable preview. It now
composes through the parked photo pool (5.7).

**What it does:** fills the Plan textarea with the next batch of post ids and
switches to Plan. It schedules nothing, and the Plan workspace itself is
unchanged (no changes to the timetable preview).

What goes into the textarea depends on **Mix Pics** in the Parked photos panel:

| Mix Pics | What is sent | Note added to the handoff |
|---|---|---|
| **Off** (default) | Links only: unused, non-unavailable, non-photo Library items. Parked photos stay out | `N parked photo(s) kept out (Mix Pics is off)` |
| **On** | Links in Library order with parked photos folded in between them by the ratio and rotation (5.9); leftover photos are appended after the last link | `N parked photo(s) mixed in` |
| **On, pool unreadable** | Links only; the broken pool is left untouched | `parked photo pool unreadable, so no photos were mixed` |

If there is nothing it can send, it says
`No unused, non-dead ids to send. Harvest again or clear the library.` and sends
nothing.

**How to use it:** Library → **Send available to Plan**.

**If you skip it:** you copy ids by hand.

**Photo mix — LOCAL, VERIFIED 2026-12-21; LIVE PENDING.** The composed list
(with Mix Pics off and on) and the note messages are verified in the built
dashboard (browser smoke test and 918 unit tests, 0 failures). The only thing
this handoff writes to the pool is the rotation cursor when photos were mixed
(5.9). Whether the mixed photo links really schedule and render as photos on
live X is **live pending** because the test account is suspended.

### 5.5 Clear library — **LIVE (two-step)**

**What it is:** the reset for the active profile's collected posts.

**What it does:** first click changes the button to **Confirm clear**; the
second empties the stored Library. Profiles, plans and the activity log are
untouched.

**How to use it:** Library → **Clear library** → **Confirm clear**.

**If you skip it:** old posts accumulate and clutter the table.

### 5.6 Availability rules — **LIVE**

**What it is:** the rule that decides whether a post counts as alive.

**What it does:** a rendered photo or video proves the post is available. A
text-only post stays **unknown**; the word "deleted" is never treated as proof.

**How to use it:** nothing to click — it affects the filters and what **Send
available to Plan** includes.

**If you skip it:** you may treat an unknown post as dead and lose a good clip,
or treat it as alive and schedule nothing usable.

### 5.7 Parked photos panel — **LOCAL, VERIFIED 2026-12-21; LIVE PENDING**

**What it is:** a new panel in Library, below the harvested-posts table. It
shows the active profile's **parked photo pool** — the photos that were set
aside by harvests (4.1) and may be mixed between links.

**What it shows:**

- A badge: **Mix Pics on** or **Mix Pics off** (or **no profile** when no
  profile is active, or **unreadable** when the stored pool is corrupt).
- Stats rows: **Parked photos** (count), **Pool limit** (`500`), **Updated**
  (the last capture time, formatted like the Library's captured-at time),
  **Mix Pics** (`on` / `off`).
- The controls in 5.8 (Mix Pics), 5.9 (ratio) and 5.10 (clear).
- A status note line under the controls, where messages about the pool appear.
- A table of parked photos, first **100** rendered:

| Column | Meaning |
|---|---|
| **Photo** | A 44-pixel thumbnail when a usable `https` thumbnail was captured (lazy loaded, no-referrer policy; it is a remote image and may not load, and the cell then reads `no image`); otherwise the text `no image` |
| **Author** | The handle from the harvested post |
| **Post** | The first 80 characters of the post text, or `status <id>` when there is none |
| **Availability** | The same badge the Library uses |
| **Used** | `used` / `unused` plus the button **Mark used** / **Mark unused** |
| **Actions** | The button **Remove** |

**Empty and broken pools:** an empty pool shows
`No parked photos yet. Tick Collect photos in Sources and harvest.` A corrupt
pool is refused as a whole: it shows `unreadable … left untouched.` with the
count reading `?`, and it is never overwritten or repaired.

**How to use it:** Library → scroll below the harvested-posts table to
**Parked photos**. Read the badge and stats, then use the Mix Pics checkbox, the
ratio box, or the row buttons.

**If you skip it:** the pool stays empty and Mix Pics has nothing to mix, even
when it is on.

**Photo pool — LOCAL, VERIFIED 2026-12-21; LIVE PENDING.** The panel, its
badges, stats, thumbnails and table are verified in the built dashboard (browser
smoke test and 918 unit tests, 0 failures). Harvesting real photo posts from
live X into this panel is **live pending** because the test account is
suspended.

### 5.8 Mix Pics — **LOCAL, VERIFIED 2026-12-21; LIVE PENDING**

**What it is:** the on/off checkbox **Mix Pics (fold parked photos into Plan
and Post Now)** (default **off**) that decides whether parked photos are mixed
into the queue.

**What it does:** saved immediately to the parked photo pool record.

- **Off (default):** parked photos stay out of **Send available to Plan** and
  **Post Now**. Only links are queued; the handoff note says how many parked
  photos were kept out.
- **On:** parked photos are folded into the queue **between links** by the ratio
  and rotation rules in 5.9. **Send available to Plan** and **Post Now** build
  their queue from the same composition, so both include the mixed photos.

**Who is eligible to be mixed:** a parked photo that is marked **used**, or
whose availability is **unavailable**, is **never** mixed — it stays parked.
Availability **unknown** is allowed to mix (availability is advisory only).

**How to use it:** Library → **Parked photos** panel → tick the **Mix Pics
(fold parked photos into Plan and Post Now)** checkbox. The badge flips between
**Mix Pics on** and **Mix Pics off**.

**If you skip it:** the pool stays parked and links-only behaviour is unchanged.

### 5.9 Mix ratio and rotation — **LOCAL, VERIFIED 2026-12-21**

**What it is:** the number box labelled **One photo after every N links** that
says how often a parked photo is dropped between links, plus the rotation that
varies which photo goes first.

**What it does:**

- **Ratio** (whole number **1–10**, default **1**): one photo after every N
  links. Leftover photos are appended after the last link. For example, with
  ratio `2`, five links and three eligible photos the queue is: link, link,
  photo, link, link, photo, link, then the third photo. Changing the ratio is
  saved immediately and resets the rotation cursor to the first parked photo.
- **Invalid ratio:** an out-of-range number or a non-whole number shows
  `The ratio must be a whole number from 1 to 10.` and is **not** saved.
- **Rotation:** after a mix that actually used photos, the pool's rotation
  cursor advances one step, so the next **Send available to Plan** or **Post
  Now** starts with a different photo first. The cursor is saved best-effort:
  if writing it fails, the send still goes through. A ratio change resets the
  cursor back to the first parked photo.

**How to use it:** Library → **Parked photos** → type the number into the ratio
box (the label explains "one photo after every N links"). Leave it at `1` for a
photo after every single link.

**If you skip it:** the ratio stays at `1`, and every mix starts from the same
first parked photo.

### 5.10 Clear parked photos, mark used and remove — **LOCAL, VERIFIED 2026-12-21**

**What it is:** the pool's cleanup controls, and how they stay in sync with the
Library.

**Clear parked photos (two-step):** the first click turns the button into
**Confirm clear parked photos**, with a note asking you to confirm; the second
click empties the pool (no photos, Updated cleared, rotation cursor back to 0).
Every photo that was in the pool is marked **used** in the Library (if it was
unused) so a later harvest merge does not park it again. Your **Mix Pics** and
**ratio** settings are kept.

**Row buttons in the Parked photos panel:**

- **Mark used / Mark unused** also updates the same photo's used flag in the
  Library.
- **Remove** deletes the entry from the pool and marks that post **used** in the
  Library, so the next harvest cannot park it again.

**Sync from the Library table (5.3):** **Mark used / Mark unused** on a photo
row also updates that photo in the parked pool (so a photo marked used in the
Library cannot be mixed). **Remove** on a photo row also removes it from the
parked pool. The Library table itself still shows and filters photos.

**How to use it:** Library → **Parked photos** → **Clear parked photos** →
**Confirm clear parked photos**; or use **Mark used** / **Mark unused** /
**Remove** on a pool row or a Library photo row.

**If you skip it:** old or used photos stay in the pool until you mark or
remove them.

### 5.11 What is stored, and where — **LOCAL, VERIFIED 2026-12-21**

- **Library:** record `library:<handle>` (worker storage key
  `qb:library:<handle>`) — unchanged.
- **Parked photo pool:** a separate record `photos:<handle>` (worker storage key
  `qb:photos:<handle>`), shape
  `{ version: 1, handle, capturedAt, mixPics, mixRatio, cursor, photos: [ …photo rows… ] }`.
- **General Queue:** a separate browser-wide record `general::shared` (worker
  storage key `qb:general::shared`), shape
  `{ version: 1, items: [ { statusId, tag, addedAt, source } ], savedAt }` —
  shared by every profile, not per profile (see 5.13).
- A **missing** pool is treated as empty. A **corrupt** pool is refused and
  never overwritten; the panel shows the unreadable/refused message.
- Nothing in this panel reads or writes X. See section 13.

### 5.12 Wrapper → original resolution — **LOCAL, VERIFIED 2026-12-22; LIVE PENDING**

**What it is:** during harvest, a bookmarked or liked post that is only a
**quote or repost wrapper** (it embeds someone else's post) is recognised and
the **original post it embeds** is what gets stored.

**What it does:**

- The harvest reads each article's status links, picks the article's own
  permalink (the link wrapping its `<time>`), and lists the other status links
  in it. If **exactly one distinct embedded status id** is present (and it is
  not the post's own id), that embedded post is the original. If there are
  none, or several different embedded ids (ambiguous), the post is stored as
  itself — it never guesses.
- The stored Library item is the original: `Author` is the original creator, and
  the row's stored link is `https://x.com/<original author>/status/<original
  id>` — the link **Send available to Plan**, **Post Now** and **Schedule all**
  all use. The original link has no `/photo/1` or `/video/1` suffix.
- The wrapper is kept as display-only provenance: the Library row's Author
  cell shows `via wrapper @handle` (or `via wrapper #id` when the wrapper's
  handle is unknown). **Search** also matches the wrapper handle or id.
- Duplicates are checked against the resolved original: if the original is
  already in the Library, a later quote/repost wrapper of it counts as
  **Duplicates skipped** and is not stored twice.
- If the embedded post's handle is unknown (an `/i/status/` style link), the
  wrapper's own handle is used for the link so the URL stays valid.
- A damaged provenance field in stored data degrades to "no wrapper shown"; it
  never makes the Library unreadable. Library records saved before this
  feature still read and show normally.
- **Scope:** resolution is **DOM-only** (the embedded link rendered in the
  page) and makes **no network call**. The syndication lookup
  (`core/wrapper.js` `originalFromSyndication`) is not wired into harvest.

**How to use it:** nothing to click — harvest as usual (section 4.1). A
resolved item simply appears with the original author, the original id and the
`via wrapper …` note.

**If you skip it:** the Library keeps the wrapper link, so scheduling posts a
link to the re-share rather than the original.

**Verified locally (no live X contact):** unit tests for `resolveWrapper`,
the harvest `wrappers` option and the Library merge/round-trip/search
(`tests/wrapper.test.js`, `tests/harvest.test.js`,
`tests/library-model.test.js`; full suite 945 tests, 0 failures) and a built
dashboard browser smoke test (14/14) showing `QueuebirdLibraryModel.mergeHarvest`
resolving a wrapper to the original, stored with `wrapperOf`, and the Library
row rendering `@creator` with `via wrapper @alice` while its buttons use the
original id. **Live pending:** harvesting a real quote/repost bookmark on X
(confirms the current X markup exposes the embedded link the way the tests
assume) — see [`LIVE-CHECK-WRAPPER.md`](LIVE-CHECK-WRAPPER.md). The test
account is suspended.

---

### 5.13 General queue panel — **LOCAL, VERIFIED 2026-12-25; LIVE PENDING**

**What it is:** a panel in Library, below **Parked photos** and above
**Availability rules**. It shows the shared, browser-wide General Queue: one
list every profile in the local profile book can add posts to and pull into
Plan.

**What it does**

- **Badge** — `empty` when the queue has no entries or has never been written,
  `shared` when it holds entries, `unreadable` when the stored record is
  corrupt. A corrupt record is refused whole and never silently overwritten;
  the note says `The General queue could not be read (corrupt-queue); it was
  left untouched.`
- **Summary** — **Queued** (total entries), **all**, **niche**, **longform**
  (counts per tag) and **Limit** (`2000`, the hard cap).
- **Tag to add** — chooses the tag stored with newly added entries: `all`
  (default), `niche` or `longform`. Tags are labels used when pulling; they do
  not change when a post can be scheduled.
- **Pull with tag** — chooses what **Pull from General Queue** takes: `Any tag`
  (default), or only `all`, `niche` or `longform`.
- **Add available to General Queue** — adds every Library post for the active
  profile that is **unused and not marked unavailable** (the same set **Send
  available to Plan** uses: unknown counts as available) under the chosen tag,
  recording the active profile as the source and the current time. Ids already
  in the queue are counted and skipped; anything beyond 2000 is counted as
  skipped — the queue never exceeds 2000. The note reports
  `Added N post(s) to the General queue under "…"` plus the counts (or
  `The General queue is unreadable (corrupt-queue); it was left untouched.`).
  Disabled when no profile is active, the Library is unreadable, or the Library
  has no unused posts. The Library itself is not changed.
- **Pull from General Queue** — copies the currently matching queue entries
  (see **Pull with tag**) into the Plan workspace's **Status ids** box, one id
  per line, and switches to Plan. Entries whose id is already in the active
  profile's Library (used or unused) are skipped and counted as already held;
  entries with a different tag are skipped and counted too. Pulling only
  copies: the General Queue keeps every entry, so the same post can still be
  planned on another account. Nothing is scheduled; you still build the
  timetable and schedule from Plan/Publish as usual. If nothing is left it says
  `Nothing to pull: every matching post is already in @<handle>'s Library, or the queue is empty.`
  and does not switch workspace. Disabled when no profile is active, the queue
  is unreadable, or the queue is empty. After a pull the note reads
  `Pulled N id(s) into Plan for @<handle> (E already held, F other tag(s) skipped). Nothing was scheduled.`
- **Export queue** — downloads `queuebird-general-queue.json` with the queue
  exactly as stored (`version`, `items`, `savedAt`). Disabled when the queue is
  empty or unreadable.
- **Clear queue** — two-step: the first click changes the button to **Confirm
  clear** and asks for a second click; the second writes an empty queue for
  every profile. Disabled when no profile is active or no queue record exists.
  A corrupt record can also be cleared this way, which is how you recover from
  `unreadable`.
- **Import queue JSON** (collapsed) — paste a Queuebird export (valid JSON,
  version 1, at most 1 MB) and click **Import and merge**. Existing local ids
  win and are counted as already present; new ids are appended with their tags,
  source and added time from the import; anything past 2000 is skipped and
  counted. A second import of the same file reports `0 new` and `already
  present`. Invalid JSON, a wrong shape or oversized text is refused with a
  note and changes nothing. A corrupt local queue is not overwritten by import:
  clear it first.
- **Stagger guide** — one read-only line built from the profile order in the
  local profile book: `Scheduling order: @alice from +0d, @bob from +7d.
  Guidance only; Plan each account in its own window.` Each later profile adds
  7 days. With fewer than two profiles it says to add a second profile. It
  changes no schedule and writes nothing.
- **Table** — **Post** (status id), **Tag**, **Added by** (source profile
  handle) and **Added time**. The first 100 entries render; the note says when
  more exist. An empty queue shows `The General queue is empty. Add posts from
  the Library above.`

**How to use it (two accounts):** Accounts → make sure both profiles exist (the
first one in the list is "from +0d"). Library with account A active → pick
**Tag to add** → **Add available to General Queue**. Switch to account B (the
profile selector is in Accounts) → Library → pick **Pull with tag** → **Pull
from General Queue** → Plan opens with B's ids filled in (posts B already holds
are left out) → build the preview and schedule from Plan/Publish as usual. Plan
account B's window 7 days after A's, per the stagger line (guidance; you set the
start time yourself).

**What is stored, and where:** `general::shared` (worker key
`qb:general::shared`), `{ version: 1, items: [ { statusId, tag, addedAt,
source } ], savedAt }`, cap 2000 entries. Every write is compare-and-swap on the
record revision; if another tab wrote first the note says `The queue changed
elsewhere; nothing was saved. Try again.` A missing record is treated as an
empty queue. A record that does not match the shape (wrong version, unknown
tag, duplicate id, bad timestamp) is refused whole as `corrupt-queue`.

**Cleanup save-proof:** the ids in this queue are the middle save-proof pool for
Cleanup (section 11.1): a liked or bookmarked post whose id is anywhere in the
queue counts as `verified (general-queue)`, whatever its tag. An unreadable
queue proves nothing.

**Limits:** pulling checks only the active profile's Library — there is no
separate posted ledger in this build, and the queue does not record which
account actually posted an entry on X (cross-account reuse is visible only
through each profile's own Library `used` flag). Scheduling pulled ids on a
second real X account is still done by hand through Plan/Publish and is **live
pending** (test account suspended); **nothing in this panel reads or writes X.**

**Verified locally (2026-12-25, no live X contact):** `tests/general-queue.test.js`
(16), `tests/general-queue-model.test.js` (9), the rewritten queue tests in
`tests/extension-dashboard-model.test.js` (7) and browser smoke test 17 of 17
(two seeded profiles: add, duplicate check, export, pull skipping the held id,
clear, import, re-import, and Cleanup save-proof from the General Queue on a
local fixture Likes page). Full suite 1036 tests, 0 failures. **Live pending:**
running the pull-and-schedule flow on two real X accounts — see
[`LIVE-CHECK-GENERAL-QUEUE.md`](LIVE-CHECK-GENERAL-QUEUE.md).

**If you skip it:** each account's Library stays separate, and every post to
schedule on a second account has to be copied by id by hand.

---

## 6. Plan

Plan builds a **preview timetable**. It does not create X schedules in this
build.

### 6.1 Status ids — **LIVE**

**What it is:** the input list for the timetable.

**What it does:** one status id per line. Append `,unavailable` to a known-dead
post so it is skipped rather than scheduled.

**How to use it:** Plan → paste ids, or arrive here from **Send available to
Plan**.

**If you skip it:** the preview has nothing to place.

### 6.2 Build preview / Shuffle ids / Clear preview — **PREVIEW**

**What it is:** the buttons that compute the timetable and reorder the input.

**What it does:** **Build preview** resolves the ids into day and time slots
using the timing settings. **Shuffle ids** reorders the lines with a seeded free
shuffle, then swaps neighbours from the same creator apart when the Library
knows the author; it only rewrites the text box and never schedules. **Clear
preview** empties the card. Changing a timing value or an id marks an existing
preview **stale** until you rebuild.

**How to use it:** Plan → **Build preview**. Read the card. To spread creators
out, set **Shuffle seed** under Timing, click **Shuffle ids**, then **Build
preview**. Shuffle uses the seed; if the seed is missing it uses the current
time and says which seed it used, so you can repeat it.

**If you skip it:** you are looking at an old timetable that no longer matches
your settings.

### 6.3 Timing — **PREVIEW**

**What it is:** the controls that shape the timetable.

**What it does:**

| Control | Meaning | Default |
|---|---|---|
| **Preset** | `Evening` = 18:30–23:00; `Morning` = 08:00–12:00; `Custom` leaves your values | Evening |
| **Window start / Window end** | The daily posting window in the chosen zone | 18:30 / 23:00 |
| **Gap (minutes)** | Minimum spacing between slots | 150 |
| **Daily cap** | Maximum slots per day — ignored while session mode is set | 48 |
| **Posts per session** | Session mode part 1; set it together with Sessions per day | empty |
| **Sessions per day** | Session mode part 2; together they replace the Daily cap (12 × 4 = 48) | empty |
| **Timezone** | IANA zone; should match the active profile | Profile zone |
| **Spread similar posts** | Deals one post from a different group at a time | Off |
| **Group size** | How many consecutive ids form a group | 3 |
| **Shuffle seed** | Same seed = same order | 1 |

**Session mode:** you asked for "no cap — sessions of 12 posts, 4 sessions a
day, editable". Set **Posts per session** and **Sessions per day** (both or
neither) and the Daily cap is replaced by their product, so the day limit is
your structure, not a stray number. X's own limits (about 50 original posts a
day for unverified accounts; roughly 1,000 stored scheduled posts) still apply
above this — see `docs/OWNER-DECISIONS-2026-12-06.md`.

**How to use it:** Plan → open **Timing** → set the values → **Build preview**.

**If you skip it:** the timetable uses defaults that may not match when you
actually want to post.

**Honest note:** the two original presets (`12x4` and `10x5`), start time, drip
spacing and days-ahead are **not** in this build. They are Stage 3 of the
rebuild plan.

### 6.4 Preview card — **PREVIEW + VERIFIED LIVE BATCH**

**What it is:** the timetable readout.

**What it does:** shows **Slots**, **Days**, **Skipped**, **Conflicts**, the
table (Day, Time, Post, Status), and a line naming the first slot and its zone.
A conflict or skipped id is named, not hidden.

**How to use it:** read it, fix what it names, rebuild.

### 6.4b Schedule all — **BUILT, VERIFIED LIVE 2026-12-18**; photo links **LOCAL, VERIFIED 2026-12-21 — LIVE PENDING**

**What it is:** the one-click handoff from the preview to X's native scheduler.

**What it does:** schedules exactly the preview rows, in order. Each slot gets
a caption from your weighted pool plus the post's link, opens X's own schedule
picker, and verifies the chip before moving on. The X tab is reloaded between
slots (one scheduled post per page load), every success marks the Library id
used, and a failing or unclear slot **stops the batch** — remaining slots stay
pending, nothing is silently skipped, and a slot that may have reached X is
never retried automatically.

**Photo slots:** when the preview ids came from **Send available to Plan**, the
photo ids among them are remembered. During **Schedule all**, a slot whose id
is one of those remembered photos uses the link
`https://x.com/i/status/<id>/photo/1` instead of the plain status address, so
X renders the photo; plain links are unchanged. After a slot is verified
scheduled, its Library item is marked used — and a photo is also marked used in
the parked photo pool (5.10). The Plan preview and slot maths are unchanged.
**This is a link to the photo post, not a native image upload** — attaching the
actual image file to X's composer is not built (see 14). **LOCAL, VERIFIED
2026-12-21; LIVE PENDING:** the photo-link suffix and the parked-pool used-sync
are verified in the built dashboard (browser smoke test and 918 unit tests, 0
failures); scheduling a real photo slot on live X is pending because the test
account is suspended.

**How to use it:**

1. Plan → build the preview (set the Timing window start far enough out — the
   first slot lands about a minute after you build).
2. Tick **I understand this will hand every slot…**
3. Click **Schedule all**. **Stop after this slot** ends it cleanly.
4. Watch the note and the Status column: `pending` → `scheduling...` →
   `scheduled (Will send on <X's own chip text>)` or `failed: <reason>`.

**Verified on live X (2026-12-18):** a slot scheduled through this button with
X's chip read back, the Library id marked used, and a scheduled post that X
then published by itself at the exact slot time
(`/winniegoonx/status/2134030945623629962`). Full run records, including the
bugs the live runs caught (stale-tab start, timezone mismatch, the repeated-slot
bug) are in `LIVE-CHECK-SCHEDULE-ALL.md`.

**Limits:** roughly 20–40 s per slot (tab reload between slots). The batch
stops on the first failure or on a slot whose rounded time has drifted too
close — rebuild the preview to continue. X's own scheduled-post limits still
apply above this.

**Captions:** each slot draws its caption from the pool (6.5) and asks for the
caption group of the Library row it posts, so a photo slot gets a photo caption
and a video slot a video one.

### 6.5 Caption pool (weighted, per media) — **LOCAL, VERIFIED 2026-12-23; LIVE PENDING**

**What it is:** the deck of captions **Post Now** and **Schedule all** draw
from. It lives in the Plan workspace, in the **Caption pool (weighted, per
media)** panel under Post Now.

**What it does:**

- **Weights.** `text|7` means "this caption takes 7 of the run's slots".
  Unweighted captions share the leftover slots, shuffled. If the weights
  overshoot the run they are scaled down proportionally; if they undershoot the
  leftovers go to the unweighted captions. A run of 10 with `first|7` and
  `second|1` fills 7 slots with the first, 1 with the second, and shares the
  last 2 between the rest.
- **Media groups.** A last field of `photo`, `video` or `text` files the caption
  under that media: `text|photo`, `text|7|photo`. A photo post uses the photo
  captions, a video post the video ones, everything else the general (`any`)
  ones. A group with nothing filed falls back to the general captions, then to
  the whole pool, so a run never stops for a missing group.
- **Clip pins.** Any other last field pins the caption to a clip name:
  `text||clip-42`, `text|7|clip-42`. A slot that names that clip always uses
  the pinned caption, beating the media and general groups.
- **Non-repeating draws.** Inside the group a slot draws from, captions do not
  repeat until the group is exhausted; then the group reshuffles. The same seed
  gives the same plan.
- **Storage.** One record per profile, `captions::<handle>` (worker key
  `qb:captions::<handle>`), shape `{ version: 1, pool: [...], ownMedia: [...] }`.
  A record written before own media existed still reads. A record that is not a
  caption pool at all is refused and left untouched.

**How to use it:** Plan → open **Caption pool (weighted, per media)** → one
caption per line → **Save pool**. The note says how many were saved, or names
the bad line. The boxes are refilled from storage when you switch profile, so
you never type the same deck twice.

**If you skip it:** Post Now and Schedule all refuse to run ("Add captions to
the pool first"), because a post without a caption is not what you asked for.

**Verified locally (no live X contact):** `tests/caption-pool.test.js` (15),
`tests/caption-model.test.js` (8), full suite **961 tests, 0 failures**, and a
built-dashboard browser smoke test that saves a pool with a weight, two media
groups and a clip pin, reloads, and checks the built core resolves a photo
slot, a video slot, a pinned clip and a caption-only slot. **Live pending:**
posting a real run on X where the media captions actually appear (test account
suspended) — see [`LIVE-CHECK-CAPTION-EXTRAS.md`](LIVE-CHECK-CAPTION-EXTRAS.md).

### 6.6 Own media rotation — **LOCAL, VERIFIED 2026-12-23; LIVE PENDING**

**What it is:** your own clips, kept as a list, handed out one by one so none
is repeated until the whole list has been used.

**What it does:**

- One clip per line in the **Own media rotation** panel: `clip name` or
  `clip name|link`, where the link is the post's full address on x.com (or a
  path beginning with a slash). **Save own media** stores the list and starts
  the rotation over; **Reset rotation** marks every clip unused again.
- A run with **Take links from own media rotation instead of the Library**
  ticked hands out the **unused** clips first, in random order, and marks each
  one used **before** it posts — a run that dies halfway does not hand out the
  same clips again. When every clip has been used the whole list reshuffles and
  starts again, and the run's note says so.
- A clip with a link posts that link. A clip with **no** link is skipped and
  counted in the note, because this build cannot upload a file.
- Each clip's caption comes from the pool: a caption pinned to the clip name
  wins, then the general captions.
- The rotation line under the panel reads `N of M used`, and says when the next
  run will reshuffle.

**What it is not:** an uploader. Queuebird **schedules the link**; it never
uploads media to X (the same decision as the photo pool, 5.7).

**How to use it:** Plan → open **Own media rotation** → paste your clips →
**Save own media** → tick **Take links from own media rotation instead of the
Library** → set **Posts to publish** → tick the confirmation → **Post now**.

**If you skip it:** Post Now takes its links from the Library instead, as
before.

**Verified locally:** unit tests for the rotation (`rotateOwnMedia` in
`tests/caption-pool.test.js`) and the built-dashboard smoke test (save, reload,
reset, and the reshuffle-when-spent behaviour in the built core). **Live
pending:** a real run posting your own clips on X.

### 6.7 Caption-only posts — **LOCAL, VERIFIED 2026-12-23; LIVE PENDING**

**What it is:** posts made of text alone — no link, no media.

**What it does:** **Caption-only posts (no link)** next to **Posts to publish**
says how many of the run are text-only. Those posts carry the caption and
nothing else; the rest of the run keeps its link (from the Library, or from own
media when that box is ticked). Caption-only posts cannot exceed **Posts to
publish**, and the run reports them in the note.

**How to use it:** Plan → Post Now → set **Caption-only posts** → tick the
confirmation → **Post now**.

**If you skip it:** every post in the run carries a link.

**Note:** **Schedule all** still schedules the preview rows, which are status
ids — caption-only posts are a **Post Now** feature in this build.

---

## 7. Publish

Publish has two layers: a local preview, and a separate guarded **live**
attempt that schedules **one** post.

### 7.1 Caption, Link, When — **PREVIEW**

**What it is:** the three fields of one post.

**What it does:**

- **Caption** — the text to post. This is what gets typed into X.
- **Link** — must be an absolute `http://` or `https://` URL. A bare
  `x.com/...` is refused.
- **When** — local date and time, read in the active profile's timezone. A time
  that does not exist in that zone (a DST gap) is refused rather than shifted.

**How to use it:** Publish → fill all three → **Build preview**.

**Important:** in this build only the **caption** is typed into the X post. The
**Link** is preview/link-out metadata. If you want the link inside the post
itself, paste it into the caption text. This is a real limitation, not a
setting.

**If you skip it:** there is nothing to preview, so the live button stays
disabled.

### 7.2 Build preview / Clear preview — **PREVIEW**

**What it is:** the exact-payload check.

**What it does:** resolves the caption, handle, formatted time and link into the
**Next post preview** card. It posts nothing. Editing the draft marks the
preview stale.

**How to use it:** Publish → **Build preview** → read every line.

**If you skip it:** you are trusting a draft you have not seen rendered.

### 7.3 Identity line — **LIVE (gate)**

**What it is:** the sentence that says which handle is acting and whether the X
tab agrees.

**What it does:** blocks live when there is **No active profile** or a mismatch.

**How to use it:** read it before ticking the confirmation.

**If you skip it:** the live button stays grey and the note tells you why.

### 7.4 Live panel — **LIVE**

**What it is:** the one place where a real post can be scheduled.

**What it does:** when **Schedule live** is pressed and all four conditions hold
(profile active, X tab matches, fresh preview, confirmation ticked), the
extension:

1. asks the worker to find an X tab (the active one, otherwise the first);
2. types the preview into the open composer, refusing a different existing
   draft;
3. opens X's native scheduler, picks the day, sets the time and confirms it;
4. reads X's own `Will send on …` chip;
5. clicks **Schedule** once and locks the attempt.

It never retries after a possible submit.

**How to use it:**

1. Publish → build the preview.
2. Confirm the **Identity line**.
3. Tick **"I understand this will schedule a post on X from the confirmed
   account."**
4. Click **Schedule live**.
5. Read the result note, then **open X's Scheduled posts** to confirm the post is
   really there.

**Refusals you may see:** `No X tab is open`, `The X tab shows a different
account`, `The composer already holds a different draft`, `Another live attempt
is already running`.

**If you skip it:** nothing is posted; that is the intended safe default.

### 7.5 15-minute rounding — **LIVE behaviour**

**What it is:** X's own scheduler limitation.

**What it does:** X's picker only offers 15-minute steps. A time like 10:07 is
scheduled at the nearest slot, and Queuebird reports the chip text rather than
claiming the minute you typed.

**How to use it:** choose times on a quarter hour if you care about the exact
minute.

**If you ignore it:** the post goes out up to ~7 minutes from what you typed.

### 7.6 Outcome list — **NOT BUILT**

**What it is:** three static example rows under the preview.

**What it does:** nothing. They are prototype examples, not your run history.

**How to use it:** ignore it in this build.

**If you rely on it:** you will believe a run was recorded when it was not.

### 7.7 Advanced → Stop run — **DISABLED**

**What it is:** the stop control for a long job.

**What it does:** nothing here, because live is a single guarded attempt with no
background loop to stop.

**How to use it:** you cannot. It is disabled on purpose in this build.

**If you need it:** the stop control becomes real in Stages 1, 3 and 9 of the
rebuild plan, where loops exist.

### 7.8 The false-success defect you must know about

On 2026-12-04 a short-lead live attempt reported **"submitted once"** while X's
Scheduled posts held nothing. The successful attempt on the same day was
confirmed in X. The lesson is simple and it is not optional:

> After every live run, open X → composer → Schedule → **View Scheduled Posts**
> and confirm the post is there. Do not trust the dashboard report alone.

Recorded in [`LIVE-PUBLISH-CHECK-2026-12-04.md`](LIVE-PUBLISH-CHECK-2026-12-04.md).

### 7.9 Post Now — **BUILT, VERIFIED LIVE 2026-12-18**; photo links **LOCAL, VERIFIED 2026-12-21 — LIVE PENDING**

**What it is:** the "publish right now, one after another" button, next to the
Schedule live panel.

**What it does:** takes the next **N** posts from the queue (default 5), and
publishes them **immediately** — not scheduled — one at a time. When the queue
runs dry it harvests your **Bookmarks** page to top up, then returns the X tab
to Home before continuing so the composer is always there. Each caption comes
from your weighted caption pool.

**Photos in the queue:** the queue is built from the same composition as
**Send available to Plan** (5.4) — with **Mix Pics on** parked photos are
interleaved between links; with it **off** only links are posted. Link posts
still post `https://x.com/i/status/<id>`. A photo post posts the photo link
`https://x.com/<author>/status/<id>/photo/1` (the author comes from the
harvested row, or `i` when it is missing, so X renders the photo). This is a
**link to the photo post, not a native image upload** — attaching the actual
image file to X's composer is not built (see 14). On a successful post the
item is marked used in the Library and, for a photo, also in the parked photo
pool. The Bookmarks refill during Post Now harvests links only (the photos
switch is off there), so it never adds photos to the pool.
**LOCAL, VERIFIED 2026-12-21; LIVE PENDING:** the photo link format and
used-sync are verified in the built dashboard (browser smoke test and 918 unit
tests, 0 failures); posting a real photo link on live X is pending because the
test account is suspended.

**How to use it:**

1. Publish → the **Post Now** card.
2. Set **Posts** (1 per run minimum; default 5).
3. Optionally fill **Caption pool**, one per line, `caption|weight` —
   `My first caption|7` then `My second caption|1` means the first caption is
   used about seven times as often. A line with no `|` is treated as weight 1.
   Click **Save pool**.
4. Tick the confirmation.
5. Click **Post now**. **Stop** ends it after the current post.

**What you will see:** a live note (`Preparing N post(s)…`, then progress per
post), a badge that goes `running` → `idle`, and an audit entry per post (with
the post link when X's confirmation toast offers one) and for failures. If
anything goes wrong the note says `Post Now stopped: <reason>.` and Start is
re-enabled — it never freezes silently.

**Verified on live X (2026-12-18):** a real run posted through this button on
`@winniegoonx` — note `Preparing → Posting 1 of 1 → Posted 1 of 1 → 1 of 1
posted`, caption from the weighted pool, the harvested link reposted, and the
Library entry flipped to `used` automatically. Three test posts are listed with
their URLs in `LIVE-CHECK-POSTNOW-RESULT.md` (they are deletable test content).

**Limits:** one post at a time, paced; it does not retry after a possible
submit. A post is counted only once the composer really reacts (it closes, or
the inline Home box clears) — if X leaves your text sitting there the run stops
and tells you to check by hand rather than claiming success. The X tab must be
signed in and able to show the Home composer; if X redirects the tab elsewhere
the run stops with `composer-not-found`. `npm run verify` = 918 tests.

---

## 8. Communities

**What it is:** the workspace for planning posts into **X Communities**
(group-based feeds at `x.com/i/communities/<id>`). In this build it is a
**local planner** plus clearly disabled live buttons. Nothing in this workspace
posts to or changes X.

**Read this first — why live posting is disabled.** X only accepts a community
post from an account that is a **member** of that community. On 2026-12-19 the
test account `@winniegoonx` was refused a join on two different public
communities ("Sorry, you can't join right now — Your account state is not
valid."), and clicking **Post** inside a community without membership showed
"Posting in a Community — To post, you must first become a member." That is an
account-level block on X's side, not a Queuebird bug. The full record is in
`docs/LIVE-CHECK-COMMUNITIES-PROBE.md` and the dashboard check is in
`docs/LIVE-CHECK-COMMUNITIES.md`. Whether X's native scheduler even accepts
community posts is **not proven yet** — it can only be tested from a member
account. Until then the two live buttons in 8.6 stay disabled.

### 8.1 Summary and collections — **LIVE (local)**

**What it is:** the three counters (**Collections**, **Communities**,
**Sessions mapped**) and the **Collections** card.

**What it does:**

- **New collection name** (up to 40 characters) + **Create collection**: adds a
  named collection for the active profile. One profile can keep up to **5
  collections**. Names must be unique; a blank or too-long name is refused with
  a reason.
- **Add to collection** + **Community URL or id** + **Add community**: saves a
  community into the chosen collection. Accepted forms: the bare numeric id
  (`1840500894334603337`), `x.com/i/communities/<id>`, or
  `x.com/<handle>/communities/<id>` (with or without `https://`). A bare id is
  stored with the display name `Community <id>`. Junk such as `not-a-community`
  is refused with "That is not a community id or URL." A community already in
  that collection is refused as a duplicate; a collection holds at most **50
  communities**.
- The **Saved communities** table lists every saved community as
  Collection · Community (name and id) · **Open** (opens
  `x.com/i/communities/<id>` in a new tab) · **Remove**.

**How to use it:** choose your profile under Accounts, open **Communities**,
type a collection name and click **Create collection**. Pick the collection in
**Add to collection**, paste a community URL from X, and click **Add community**.
Repeat for each community. To drop one, click **Remove** on its row.

**If you skip it:** the plan has nothing to allocate and says "Create a
collection and add communities first."

### 8.2 Sessions — **LIVE (local)**

**What it is:** the mapping from a posting session (1 to 12) to one collection.

**What it does:** **Assign session** stores "Session N → *collection*" for the
active profile. Choosing **Not mapped** clears that session's mapping. Building
a plan for a session uses the collection mapped to it.

**How to use it:** pick **Session** (1–12) and **Collection**, click **Assign
session**, and read the confirmation under the button ("Session 1 → Tech.").

**If you skip it:** the plan says "Session N has no collection mapped."

### 8.3 Build community plan — **PREVIEW (local)**

**What it is:** the main button of the workspace and the **Community plan**
card below it.

**What it does:**

- **Plan for session** chooses which mapped session to plan (the collection
  comes from 8.2).
- **Posts per community** (1–10, default 3; capped at 10) is how many unused
  Library posts each community gets.
- Clicking **Build community plan** reads the active profile's **Library**
  (items that are not marked unavailable and not already marked `used`), then
  walks the communities in the chosen collection in order. Community 1 takes up
  to N posts from the top of the queue; community 2 takes up to N posts
  starting N further down, community 3 starts 2×N down, and so on — so each
  community gets a different slice of the queue.
- Ids recorded as already posted to a community (stored under
  `communities-done:<handle>`, up to 5,000 per community) are skipped for that
  community.
- The table shows **# · Community · Post (status id) · Link · Status
  (`planned`)**, and the badge flips from `not built` to `preview`. The note
  states the totals, e.g. "Ready: 6 row(s) across 2 community(s) for
  @winniegoonx — session 1 (Tech), up to 3 post(s) per community. Local only:
  nothing was posted or scheduled."
- If the queue is empty, every community already has all queued links recorded,
  or the saved record is corrupt, the plan is refused with a plain reason and
  nothing is written.

**How to use it:** save at least one unused post in **Library** (harvest
first), map a session to a collection, pick the session and number of posts per
community, and click **Build community plan**. Change the session or rebuild any
time; it never touches X.

**If you skip it:** no rows are produced.

### 8.4 What is stored, and where

- `communities:<handle>` — the collections, saved communities and
  session-to-collection map for that profile. Corrupt data is shown as `corrupt`
  and is never silently overwritten.
- `communities-done:<handle>` — the "already posted to community" memory. The
  planner reads it and the core module can record new entries, but because live
  posting is blocked the dashboard does not write it yet.
- Nothing in this workspace reads or writes X. See section 13.

### 8.5 Live posting to a community — **BLOCKED (not built/verified)**

**What it is:** the **Post to a community** card, marked `blocked`.

**What it does:** nothing. **Post first planned (disabled until verified)** and
**Stop** are disabled on purpose and will stay disabled until the live
acceptance run can be made from a member account (record in
`docs/LIVE-CHECK-COMMUNITIES-PROBE.md`). Do not treat the planner as proof that
community posts can be published or scheduled.

**How to unblock:** sign in with an X account that can successfully **Join** a
public community, then run the acceptance steps in `docs/REMAINING-WORK.md`
(section 1): open that community, click **Post**, check whether a **Schedule
post** control exists in the community composer, schedule one, and record
whether the chip appears and the post publishes. That result decides whether
live community posting hands off to X's scheduler or posts immediately.

---

## 9. DM Bot

Replies to **incoming** direct messages only. It never starts a conversation,
never messages a stranger first, and every reply ends with an automated label
so the person knows a bot answered. Rules, limits, dry runs and the replied log
work locally now; **live inbox scanning and sending are not wired yet** (see
9.6).

### 9.1 Rules — **LOCAL, VERIFIED in the built dashboard 2026-12-20**

**What it is:** up to 10 "when a message looks like this, reply with that"
rules, checked from top to bottom.

**How to use it:** DM Bot → fill **Rule name**, **When a message**
(contains a keyword / is exactly a keyword / any message), **Keywords** (comma
separated, used for contains and equals), **From** (anyone / people I follow
back) and **Reply text** → **Save rule**.

**Placeholders:** `{{sender}}` becomes their handle without the @, `{{time}}`
the time the dry run ran. Any other `{{...}}` is refused with a plain note, so
a typo can never be sent to a person.

**Automated label:** added automatically as `(Automated reply)` on a new line
unless your text already says "automated", "auto-reply" or "automatic reply".

**Each rule row:** **Edit** (loads it into the form; change and **Save rule**),
**Up** / **Down** (change which rule wins first), **Disable** / **Enable**,
**Remove**.

**Refusals:** empty name, missing keywords, keywords over 60 characters,
template over 400 characters, a duplicate rule name, an 11th rule — each names
the problem and saves nothing.

### 9.2 Limits — **LOCAL, VERIFIED 2026-12-20**

| Setting | Range | Default | Meaning |
| --- | --- | --- | --- |
| Max replies per hour | 1–30 | 20 | Total replies per rolling hour, counted from the replied log |
| Same person cooldown | 0–10080 min | 30 | No second reply to a thread inside this window after the last reply |
| Ignore messages older than | 1–720 h | 24 | Older messages are never answered |

Change them and click **Save limits**; out-of-range values are refused with a
note.

### 9.3 Dry run — **LOCAL, VERIFIED 2026-12-20**

**What it is:** shows exactly which replies *would* go out. Sends nothing and
saves nothing.

**How to use it:** DM Bot → **Dry run** → paste an inbox scan into **Inbox
scan (JSON)** → **Run dry run**. The badge changes to *N planned*, the table
lists **To / Rule / Reply** (reply text includes the automated label), and the
note counts every message that was not planned (already replied, in cooldown,
no rule, over the hourly cap, too old, superseded by a newer message in the
same thread).

**Scan format:** a JSON array (or `{"messages":[...]}`) of
`{"id","threadId","sender","text","at","inbound"}` plus optional `"followsMe"`.
`at` is milliseconds since 1970. `followsMe` missing counts as false, so a
"people I follow back" rule never matches on a guess.

**Decision rules (all enforced here):** incoming messages only; only the newest
inbound message per thread; never the same message twice (checked against the
replied log); per-thread cooldown; per-hour cap; messages older than the age
limit ignored; first enabled matching rule wins.

### 9.3b Scan an open tab — **CODE DONE 2026-12-22; browser smoke pending**

Instead of pasting JSON, open a conversation on `x.com/messages/<id>` and click
**Scan open X tab (read-only)** in the Dry run card. Queuebird reads that open
thread and feeds the same planner; nothing is sent or saved.

**How it works:** the content script reads the conversation with the `dm`
selector group, and a pure parser (`core/dm-scan.js`) keeps only messages it
can honestly consume. It fails closed everywhere:

- only an open conversation page is scanned (the inbox list is refused);
- group chats and threads without a proven partner handle are skipped;
- a message needs an id, text, an **absolute** time (from `<time datetime>`,
  never a relative "2m") and a proven direction — anything missing is counted
  and reported, never guessed;
- at most 500 messages are kept; duplicates collapse.

**Honest limits:** the `dm` selectors are **unprobed** — the DM page has never
been live-probed (the test account is suspended), so they are best-known
placeholders. If they do not match the real page, the scan says so
(`dm-conversation-missing`) instead of acting. **Sending stays off**: the Live
inbox buttons are disabled and `DM_REPLY` is refused with
`dm-send-not-verified` until a live check verifies the composer. A dedicated
browser smoke test for this button is still pending. See
`LIVE-CHECK-DM-BOT.md`.

### 9.4 Replied log — **LOCAL, VERIFIED 2026-12-20**

Every live reply would be recorded here by message id, newest first, so it is
never answered twice. **Dry runs never write here.** **Clear replied log**
empties it (the note says how many records were cleared and that cleared
messages can be answered again).

### 9.5 What is stored, and where

Record `dm:<handle>` (worker key `qb:dm:<handle>`):
`{ version: 1, rules, settings: { maxPerHour, cooldownMin, maxAgeHours }, log }`.
A corrupt record is refused and shown as an error; it is never overwritten.

### 9.6 Live inbox — **LIVE PENDING (buttons disabled)**

**Scan inbox & reply** and **Stop** are disabled. Scanning `x.com/messages`
and typing a reply in an open thread have not been verified on a real inbox;
that needs a second account that can send a DM in. Once a scan exists, it will
feed the same dry-run decision core proven above. Nothing can be sent from this
workspace today.

---

## 10. Analytics

Shows how **your own** posts perform: best posts above a likes threshold, the
best posting times by day and hour, and a CSV export. **Read-only** — it never
posts, likes, follows or messages. The report workspace works locally now;
fetching straight from your profile is **live pending** (see 10.5).

### 10.1 Build a report from a pasted scan — **LOCAL, VERIFIED in the built dashboard 2026-12-20**

**What it is:** reads a list of your own posts with their engagement counts,
saves it for the active profile, and fills Best posts, Best times and CSV.

**How to use it:** Analytics → paste a JSON list into **Posts scan (JSON)** →
set **Minimum likes for Best posts** (default `5000`) → **Build report**.

**Scan format:** a JSON array (or `{"posts":[...]}`) of
`{"id","at","likes","reposts","replies"}` plus optional `"views"` and
`"media"`. `id` is digits only, `at` is milliseconds since 1970, the counts are
whole numbers 0 or more. Up to 5000 posts. If the box is left empty, **Build
report** uses the last saved scan for that profile.

**What you see after it is saved:**

| Stat | Meaning |
| --- | --- |
| Posts | Number of posts in the scan |
| Engagement | Likes + reposts + replies across all posts |
| Avg / post | Engagement divided by posts, one decimal |
| Views | Sum of the views counts, or **not in scan** when no post has one |

A malformed post refuses the whole scan with a plain note — real counts are
never mixed with guessed zeros.

### 10.2 Best posts — **LOCAL, VERIFIED 2026-12-20**

The table lists posts with at least the threshold **likes**, highest engagement
first, ties broken by newer. Columns: **When, Post, Likes, Reposts, Replies,
Views, Engagement**. A post without a views count shows `-` in Views. The badge
reads *N of M* (qualifying of total), or *No post has at least N likes*.

**Changing the threshold:** edit **Minimum likes for Best posts** → **Apply
threshold**. It saves the new threshold for the profile and refreshes the
report without touching the saved posts.

### 10.3 Best times heatmap — **LOCAL, VERIFIED 2026-12-20**

**What it is:** a Sunday–Saturday × 00–23 table of **average engagement per
post** in each day and hour, using the profile's timezone (daylight saving
included; the badge top-right shows the offset, and an unknown timezone falls
back to `UTC (unknown zone)`). The number in a cell is the rounded average;
darker cells have a higher average; hover a cell for its full numbers. Cells
with no posts are blank.

Below it, **Top time slots** lists up to five slots by average engagement
(Day, Hour, Avg, Posts). A slot with one viral post can top the list, so check
its Posts count.

### 10.4 Export CSV — **LOCAL, VERIFIED 2026-12-20**

**How to use it:** Analytics → **Export CSV**. Downloads
`queuebird-analytics-<handle>.csv` with a header row and one row per post,
oldest first:
`id,posted_at,day,hour,likes,reposts,replies,views,media,engagement`.
`posted_at` is UTC ISO time; `day` and `hour` are in the profile timezone;
`views` is empty when the scan had no views count. With no posts saved it says
so and downloads nothing.

### 10.5 Fetch from profile — **LIVE PENDING (buttons disabled)**

**Fetch analytics** and **Stop** are disabled. Scrolling your own profile's
posts and reading the engagement labels needs a live check on a real account
and is not wired yet. The scan parser it will feed is `parsePosts` in
`core/analytics.js`, the same code the pasted-scan workspace above uses.
Nothing can be fetched from X today.

### 10.6 What is stored, and where

Record `analytics:<handle>` (worker key `qb:analytics:<handle>`):
`{ version: 1, handle, savedAt, threshold, posts }`. A corrupt record is refused
and shown as an error; it is never overwritten.

---

## 11. Cleanup

Cleanup has two parts: the **tab scan** (reads the open Likes or Bookmarks tab,
applies one retention rule, proves saves, and can run paced unlike/unbookmark
batches with Stop and resume) and the original **paste preview** (dry run only).
**All real-X behaviour in this section is live pending** — the tab scan was
verified only against a local fixture page and Execute was never clicked on real
X because the test account is suspended. See
[`LIVE-CHECK-CLEANUP.md`](LIVE-CHECK-CLEANUP.md).

Nothing here deletes a post. Delete is **NOT BUILT** (see 11.7).

### 11.1 Scan tab — **READ-ONLY** (local verified; live pending)

**What it is:** the primary button at the top of Cleanup.

**What it does:** reads the open X tab and nothing else — it never clicks.
Only two pages are accepted: your **Likes** tab (`x.com/i/history/likes`) and
your **Bookmarks** tab (`x.com/i/history`). Any other page is refused with
`surface-unsupported`. Before reading, it checks there is an active profile and
that the handle detected in the dashboard matches it; otherwise it blocks the
scan and shows the reason.

It uses the same harvest reader as Sources and collects up to the **Scan depth**
(see 11.3): post id, text snippet, whether a video or photo is rendered, and
the post time when the page shows one. Duplicate posts are dropped. When
**Scroll the tab while scanning** is ticked (the default) it scrolls until it
sees the same posts twice in a row or reaches 40 scrolls.

It then checks each row against your saved pools:
- **Library** (your saved Library posts, including their availability);
- **General Queue** (ids in the shared browser-wide queue, any tag);
- **Harvested** (ids in the parked photo pool).

A row saved in any of those is **verified** (the first matching pool is named:
`library`, `general-queue` or `harvested`). Anything else is **blocked** with
reason `unverified-save` and never enters the run. The selected rule (11.3)
only decides which scanned rows become candidates; it never authorises a
removal by itself.

**What you see:** the badge changes to `dry run`, the summary shows **Mode**
`dry-run`, **Actionable**, **Blocked** and **Next item**, the sentence under it
counts scanned / candidates / actionable / blocked / skipped, and the table
(11.4) lists the candidates. The note reads
`Scan complete: N actionable, M blocked. Nothing was removed.`

**If it fails:** no profile or wrong handle → the reason from the identity
guard; no X tab → "Open an X Likes or Bookmarks tab first"; unsupported page →
"Open your Likes or Bookmarks tab in X first"; other refusals show the reason
and the badge `blocked` (or `invalid` if the rules could not build a state).

**If you skip it:** the candidate table and Execute stay empty until you scan
or load a saved run (11.5).

### 11.2 Stop — **LIVE PENDING**

**What it is:** the Stop button beside **Scan tab**.

**What it does:** only enabled while a batch is running. It sends the existing
stop signal to the X tab; the run halts after the current post, keeps the
results already obtained and saves the run so the rest stays pending.

**If you skip it:** a long batch keeps going until it finishes or hits the
three-failure stop in the rail.

### 11.3 Rules and live execution panel

Collapsed under **Rules and live execution**.

#### Retention rule — five options

**What it is:** radio buttons that choose which scanned rows become
candidates. They filter the scanned rows only; they never unlock execution.

| Rule | What it keeps |
|---|---|
| **All collected** (`all`, default) | every scanned row |
| **First N** (`firstN`) | the first N rows in page order; N = **First N count** (1–200, default 25) — the rest are skipped `beyond-limit` |
| **Older than the window** (`pastWeek`) | rows whose post time is older than **Older than (days)** (1–365, default 7); rows with no visible post time are skipped `no-date`, and newer rows are skipped `too-recent` |
| **Confirmed dead** (`linkDeadEmbed`) | only rows the Library marks `unavailable`; `available`, `unknown` and rows not in the Library are skipped `not-confirmed-dead` |
| **Live media only** (`liveMedia`) | rows with a rendered video or photo that are not Library-marked `unavailable`; text-only rows are skipped `no-media`, dead ones `confirmed-dead` |

**If a rule is misconfigured** (e.g. an empty or invalid count) the scan is
refused and the badge shows `invalid`; nothing is actioned. The paste preview
does **not** use these rules.

#### Scan depth (posts) — 1 to 200, default 50

**What it does:** how many posts the read-only scan collects from the open tab.
Out-of-range or non-whole values fall back to 50.

#### Scroll the tab while scanning — default on

**What it is:** ticks the scan's slow scroll loop (about 1.2 s per pass). Untick
it to read only what is already rendered on the page.

#### Live: remove verified posts — off by default

**What it is:** the execution arming tick-box.

**What it does:** nothing by itself; it must be ticked together with the typed
confirmation below and the presence of a pending batch, or **Execute next
batch** stays disabled.

#### Type cleanup @handle — confirmation box

**What it is:** the typed confirmation. It must exactly read
`cleanup @<your active handle in lowercase>` (for example
`cleanup @alice`). Anything else keeps Execute disabled and shows a note.

#### Execute next batch — **LIVE PENDING**

**What it is:** the execution button (disabled until the live box, the exact
confirmation and a pending batch all line up).

**What it does (built, not yet exercised on real X):**
1. Re-checks the active profile and identity guard, and that the scanned or
   loaded run belongs to that handle.
2. On the first Execute after a scan, builds the saved run from the
   **actionable** (save-proven) candidates only; blocked rows never enter it.
3. Takes the next batch in ledger order: pending posts plus failed posts with
   fewer than 2 attempts, at most **25 per batch**.
4. Sends the existing, previously live-verified harvest cleanup rail to the X
   tab with the batch ids, `unlike` for a Likes scan or `unbookmark` for a
   Bookmarks scan, live mode on, and **1800 ms** between posts (the rail also
   stops after three failed readbacks).
5. Maps the rail's per-post answers into the ledger: `done` → done;
   `already` → skipped (already removed); `missing` → failed (`not-found`);
   `failed` → failed (`unverified`). A failed post can be retried once (2
   attempts total); skipped and done posts are never retried.
6. Saves the updated run under `cleanup:<handle>` (see 11.5) and shows the
   result note plus how many posts are left.

**When it refuses:** a missing X tab, a tab that is not the matching Likes or
Bookmarks surface (nothing is changed and the run is kept), a rail that is
already running, an unknown or already-settled post id (the whole result is
rejected and the stored run is left untouched), or a failed save (progress is
kept on the page only and the note says so).

**If you skip the live box or mistype the confirmation:** nothing runs.

### 11.4 Candidate table

**What it is:** the table under the rules panel.

**What it shows:** one row per candidate from the last scan — **Post** (id plus
the first 80 characters of its text), **Action** (`unlike` on Likes,
`unbookmark` on Bookmarks), **Save proof** (`verified (library)` /
`verified (general-queue)` / `verified (harvested)`, or `unverified (blocked)`),
**Availability** (`available`, `unavailable` or `unknown`) and **Rule**. Up to
100 rows are drawn; if there are more, a final row says
`Showing the first 100 of N candidates.` Before any scan it shows the
placeholder.

**If you skip it:** you cannot see which posts are save-proven or blocked.

### 11.5 Saved cleanup run card — resume and clear

**What it is:** the card that shows the per-profile run stored at
`cleanup:<handle>` (version 1: surface, canonical candidate list, per-post
ledger, save time). It is the per-post audit record: each entry keeps status,
attempts, time and error.

**What the badge means:** `not loaded` (storage not checked yet), `none`
(no saved run for this profile), `saved` (posts still pending or retryable in
the next batch) or `complete` (every entry settled or out of retries). The
detail sentence counts the next batch, pending, failed, done and skipped, and
shows when the run was saved (UTC).

**Resume next batch:** loads the saved run for the active profile, checks it
strictly (surface, handle, canonical order, kinds and attempts must match the
ledger), and fills the candidate table and pending count. It does **not**
execute by itself — an invalid, tampered, missing or other-handle record is
refused with its reason and left untouched. If the saved run is corrupt or has
no posts left, the note says so.

**Clear saved run:** only enabled when a run is loaded and nothing is running.
Writing it replaces the record with an empty run so Resume reports no saved
run.

**If you skip it:** an interrupted run is lost once the page is closed.

### 11.6 Paste path — Scan result, Preview affected items, Clear preview — **PREVIEW**

Unchanged from the earlier build; it never removes anything.

**Scan result:** expects one item per line:

```
id,kind,proof-date
```

`kind` is `unlike`, `unbookmark` or `delete`. Leave the proof date empty when
the save is unverified; that item is **blocked**, never actioned.

**Preview affected items:** splits the paste into actionable and blocked items
and shows **Mode**, **Actionable**, **Blocked** and **Next item** in the
**Cleanup preview** card (badge states: `not built`, `blocked`, `dry run`,
`invalid`). It names the line on a malformed row. **Clear preview** resets the
card to `not built`.

**If you skip it:** you can ignore this path entirely and use the tab scan.

### 11.7 Delete — **NOT BUILT**

There is no delete button in Cleanup and delete items never enter the scan
plan. The model-level gate (`prepareDeleteRun`) requires the exact typed
confirmation `cleanup @handle` and every item to be `unavailable` (never
`unknown` or `available`); even when all of that passes it returns
`executable: false`, `runnable: false`, reason `delete-not-verified`, because no
delete menu selector has been verified on a live account. No delete action is
attempted anywhere in this build.

### 11.8 What is local-verified vs live pending

- **Local verified (2026-12-24):** the five rules and save-proof verifier
  (unit tests); the scan against a local fixture Likes page in the built
  extension; candidate table, rule switching, save-proof from the Library and
  the Execute gating (live box + exact confirmation) in the browser smoke;
  saved-run read/write/validate/resume/clear and result mapping in unit tests.
- **Live pending (no real X contact):** scanning a real Likes or Bookmarks
  page; actual unlike/unbookmark execution, pacing, Stop and resume on real X;
  and the live DOM contract for delete. The smoke test never clicks Execute.

---

## 12. Settings

### 12.1 Download diagnostics — **LIVE**

**What it is:** a support file with no private values.

**What it does:** downloads `queuebird-diagnostics.json` with the version,
hydration state, storage key **names** and counts, profile count, active handle
and a value-free log summary. It never includes stored values, captions or
links.

**How to use it:** Settings → **Download diagnostics** → attach it to a bug
report.

**If you skip it:** a problem is harder to diagnose remotely.

### 12.2 Stats — **LIVE**

**What it is:** six readouts: **Version**, **Channel**, **Storage keys**,
**Dry run**, **Active profile**, **Timezone**.

**What it does:** reports state. **Dry run** reads `on (locked)`. **Version** reads
the version the worker reports from the installed manifest (`0.18.2` in this
build); if the worker has not answered yet, the dashboard itself falls back to
`chrome.runtime.getManifest().version`, so the row shows the real build version
rather than `unknown` (`-` only when the page is opened outside the extension).
The built-extension smoke test asserts the row equals the manifest version.

**How to use it:** read it before reporting a problem.

**If you skip it:** you may report the wrong version.

### 12.3 Recent activity — **LIVE**

**What it is:** a local audit log of dashboard changes.

**What it does:** records profile add/select/edit/import, warm-up save and
check-off, harvest completed, library cleared and backup restored. No captions,
links or credentials are stored. **Clear activity** empties the log without
touching profiles, plans or the Library.

**How to use it:** Settings → **Recent activity** → read or **Clear activity**.

**If you skip it:** you cannot tell what changed between two attempts.

### 12.4 Backup and restore — **LIVE**

**What it is:** a portable copy of the locally stored data.

**What it does:**

- **Download backup** — `queuebird-backup.json` with the profile book, warm-up
  plans and activity log. Unlike diagnostics, it **contains the values**, so
  keep it private. The **Library is not included**.
- **Restore backup** — validates the whole file before writing and replaces
  matching keys at their current revision. A bad file writes nothing.

**How to use it:** Settings → **Backup and restore** → **Download backup**, or
paste a backup and click **Restore backup**.

**If you skip it:** a browser-profile reset loses your profiles and plans.

### 12.5 About this build — **LIVE text**

**What it is:** a short statement of what this build is.

**What it does:** confirms the extension is unpacked, dry-run is the default,
live scheduling is a per-run opt-in, and the log and backup stay in this browser
profile. It also carries the **legacy build notice**: the Tampermonkey userscript
(`src/x-bulk-scheduler.user.js`) is the legacy build; sessions, Schedule all,
Post Now, caption extras, photo pool, the Communities planner, DM Bot and
Analytics are extension-only. The userscript still builds for basic harvest and
publishing and is not removed.

**How to use it:** read it when you are unsure whether something is live or
which build has the newer tools.

**If you skip it:** you may expect the full product instead of the partial
rebuild, or look for the new tools in the legacy userscript.

### 12.6 Stored-record upgrades — **LOCAL, VERIFIED 2026-12-24**

**What it is:** a small read-time upgrade for older stored records that do not
carry a `version` field yet.

**What it does:** when the extension reads one of the six profile-scoped record
families — caption pool (`captions::<handle>`), parked photos (`photos:<handle>`),
Library (`library:<handle>`), Communities (`communities:<handle>`), DM Bot
(`dm:<handle>`) or Analytics (`analytics:<handle>`) — an unversioned legacy
record is filled out to `version: 1`, with only its missing containers/defaults
added (for example `ownMedia: []` or an empty harvest counter). Current
`version: 1` records are left untouched. A non-plain record, a wrong explicit
version or an invalid required container fails the upgrade check and is not
rewritten; unknown keys are never touched. `wrapperOf` provenance is never
invented for old Library items.

The upgraded value is written back with the revision that was read
(best-effort). If another tab wrote first, the read still returns the upgraded
value and the next save uses the current revision. This is covered by
`tests/migrations.test.js` and `tests/extension-router.test.js`.

**How to use it:** automatic on read; there is no button. Existing library,
photo, caption, community, DM and analytics data keep working after upgrade.

**If you skip it:** nothing to do; older unversioned records in those six keys
would not normalise until read.

---

## 13. What is local and what touches X

| Operation | Local only | Touches X |
|---|---|---|
| Add / switch / edit / import profiles | Yes | No |
| Warm-up plan, check-offs, CSV | Yes | No |
| Guardrails preview | Yes | No |
| Library filters, used flag, remove, clear (and their sync with the parked photo pool) | Yes | No |
| Wrapper → original resolution (harvest) | Yes, from the open page already being read; no extra network call | No extra request (same harvest read); live check pending |
| Parked photos panel, Mix Pics, ratio, rotation, clear parked photos | Yes | No |
| Send available to Plan (links only, or links + parked photos when Mix Pics is on) | Yes | No |
| Plan preview | Yes | No |
| Caption pool, media groups, clip pins, own-media list, rotation | Yes | No |
| Caption-only posts | Yes (the post is typed into the composer when you run Post Now) | Yes — same as any Post Now post, minus the link |
| Publish preview | Yes | No |
| Harvest open X tab | Stores locally (photo posts only when **Collect photos** is ticked) | **Reads** the open page; live photo harvest is **LIVE PENDING** (test account suspended) |
| Like / save / unlike / unbookmark from the open page | Stores locally | **Clicks X's buttons** (likes, saves, removes) |
| Harvest cleanup (unlike/unbookmark) | Stores locally first | **Writes only after the save succeeds, opt-in** |
| Harvest each account (saved list) | Stores locally | **Reads** each saved profile's page |
| Schedule live | Stores the result locally | **Writes one scheduled post** |
| Schedule all | Stores the result locally | **Writes each previewed slot as a scheduled post, one per page load**; photo slots use the `/photo/1` link — a text link to the post, no image upload (**LIVE PENDING**) |
| Post Now | Stores locally | **Writes immediate posts, one after another**; photo items use the `/photo/1` link — a text link to the post, no image upload (**LIVE PENDING**) |
| Communities planning | Yes | No |
| Communities live posting | — | Disabled until verified (X refuses join for the test account) |
| Cleanup preview | Yes | No |
| Cleanup execution | — | Disabled (the real one is in Sources, during harvest) |
| Read-time legacy record upgrades (captions, photos, library, communities, DM, analytics) | Yes — on read, write-back at the revision read | No |
| Diagnostics, backup, restore | Yes | No |

The extension asks for `storage` plus host access to `x.com` and `twitter.com`.
It does not store credentials, and it does not run while the browser is closed.

---

## 14. Known limits and rough edges

- **Plan preview is paper.** Building or shuffling a preview never reaches X.
  Only **Schedule all** (one slot per page load), **Schedule live** and **Post
  Now** touch X, each after its own confirmation.
- **Schedule all posts one slot at a time** through X's composer. A large
  preview takes time; closing the tab mid-run leaves the remaining slots
  unposted (the finished ones stay scheduled on X).
- **Harvest is capped at 200 new posts** per run, and the Library at 500. Both
  the scrolling harvest/resume and the cleanup boxes were verified on live X
  (2026-12-06 and 2026-12-18).
- **Photo pool + Mix Pics is local, verified 2026-12-21; live pending.** The
  parked photo pool holds at most **500** photos per profile and the panel
  renders the first **100**. Still **not verified on live X** because the test
  account is suspended: a real harvest with **Collect photos (parked pool)**
  ticked, the **Send available to Plan** result with Mix Pics on and with it
  off, a **Schedule all** photo slot, and a **Post Now** photo post.
- **Wrapper resolution is local-verified 2026-12-22; live pending.** Quote and
  repost wrappers are stored as the original post with `via wrapper …`
  provenance (section 5.12). It is DOM-only — one distinct embedded status link
  in the article — with **no syndication fetch**, and it is **not yet checked
  on live X** because the test account is suspended. Ambiguous embeds (several
  different links) keep the wrapper rather than guess.
- **No native image-file attachment.** Photos are scheduled/posted as status
  links with the `/photo/1` suffix (the same approach as the legacy userscript),
  not attached as image files through a file input or X's native photo upload
  composer. The same goes for **own media**: the rotation schedules the link you
  saved for each clip — it never uploads a file (6.6).
- **Caption extras are local-verified 2026-12-23; live pending.** Media groups,
  clip pins, caption-only posts and own-media rotation are verified in unit
  tests and the built dashboard, but no real run on X has used them yet because
  the test account is suspended. **Schedule all** does not queue caption-only
  posts (its rows are status ids); caption-only is a **Post Now** feature.
- **Own media is a list, not a library.** Clips are whatever you paste; the
  rotation only ever hands out links you saved yourself.
- **Collect photos is off by default and not remembered.** Every fresh
  dashboard load starts with **Collect photos (parked pool)** unticked, so
  photo-only posts are skipped and counted until you tick it. A thumbnail in the
  pool is cosmetic: only an `https` address up to 500 characters is kept, and
  anything else becomes `no image`.
- **Mix eligibility:** a parked photo that is marked used or unavailable is
  never mixed (it stays parked); availability `unknown` is allowed because it is
  advisory only. A corrupt parked pool is refused, never overwritten, and links
  are sent without photos until it is fixed.
- **No unbookmark during harvest by default.** The Library keeps everything it
  collected unless you tick *Unlike after harvest* / *Unbookmark after harvest*
  on the matching page — and even then only posts this harvest just saved are
  touched, only after the save succeeds.
- **Communities live posting is blocked.** The collections, sessions and plan
  are local and verified; the live buttons are disabled because X refused the
  test account a community join (2026-12-19). Whether X's scheduler accepts
  community posts is still unproven.
- **The Publish Link field is not typed into the post.** In Publish's manual
  preview only the caption is typed; Schedule all and Post Now append the
  post's link to the caption from the weighted pool.
- **Queue strip** — **Queued** shows the number of entries in the shared General
  Queue record (`general::shared`, 5.13; `0` when the queue is empty, missing or
  unreadable). **Next slot** stays `not planned`: General Queue entries carry no
  scheduled time, so nothing reaches a timetable until Plan/Publish schedules it.
- **Outcome list** is static, not a history.
- **Guardrails** is a decision preview; it does not enforce caps automatically.
- **Cleanup limits**: the tab scan only reads the open Likes
  or Bookmarks tab (profile-page scanning is not built); save-proof is Library /
  General Queue (the shared `general::shared` record, 5.13) / parked photo pool
  only; delete is not built; the paste preview path is still dry-run only, and
  its rules panel does
  not apply to it. Unlike/unbookmark also still run **during harvest** in
  Sources (opt-in, post-save).
- **Warm-up totals** are cumulative, not reset per day.
- **Backup scope** is profiles, warm-up plans and the log; the Library is not
  included.
- **Live prerequisites:** a signed-in X tab showing the same handle, an open
  composer, a fresh preview and a ticked confirmation. Close unrelated x.com
  tabs first, or the worker may pick the wrong one.
- **Live timezone:** the profile zone must match the account/browser zone. A new
  profile starts on `UTC`; a WAT account is refused with `instant-mismatch`
  until Accounts holds `Africa/Lagos`.
- **Live rounding:** X rounds to 15 minutes; trust the chip text.
- **No unattended posting:** every live attempt needs a human click.
- **Account risk:** automation can still cause limits or bans. Caps reduce the
  risk; they do not remove it.

---

## 15. Where each original feature stands

This is the short version. The full staging, risks and live checks are in
[`REBUILD-PLAN.md`](REBUILD-PLAN.md).

| Original ask | Today | Stage |
|---|---|---|
| Harvest bookmarks/Likes with scrolling, next-N, resume | Scrolling harvest up to 200 with resume; **verified live 2026-12-06** (`LIVE-CHECK-HARVEST-RESULT.md`); saved-account walk verified 2026-12-18 (`LIVE-CHECK-WALK.md`) | 1 (done) |
| Unbookmark/unlike during harvest | Opt-in boxes in Sources, run only after the Library save; **verified live 2026-12-18, dry run + real** (`LIVE-CHECK-HARVEST-CLEANUP.md`) | 1 (done) |
| Free shuffle and session spread | Free shuffle (seed + creator spacing); preview spread for the chosen window; Communities has its own per-session collection mapping | 2 |
| General queue across accounts | **Local built + verified 2026-12-25** (`LIVE-CHECK-GENERAL-QUEUE.md`): one shared browser-wide record (`general::shared`), tags `all` / `niche` / `longform`, **Add available to General Queue** from Library, **Pull from General Queue** into Plan (copies; skips ids the account's Library already holds), JSON export/import with merge and dedupe, two-step clear, read-only stagger guide (7-day steps), Queue strip count, and the General Queue pool in Cleanup save-proof; 1036 unit tests, 0 failures, browser smoke 17/17; **real-X cross-account scheduling LIVE PENDING** | 5 (local done, live pending) |
| Timetable with presets, sessions, drip, days ahead | Window/gap/cap preview, no presets | 3 |
| Batch handoff to X's scheduler | **Built + verified live 2026-12-18** (Schedule all) | 3 (done) |
| Post Now from the queue | Built and **verified live 2026-12-18** (immediate posting, weighted captions, refill from Bookmarks, Library `used` marked) | 4 (done) |
| 10–20 accounts, cross-account reuse | Local profile book (add and switch profiles; no automated X account switching or warm-up across accounts). **Shared General Queue built locally 2026-12-25** — cross-account reuse through Library Add / Plan Pull, export/import and stagger guidance (5.13); real multi-account scheduling on X is **live pending** | 5 (local done, live pending) |
| Caption pool, per-media captions, caption-only | **Weighted caption pool** built and verified live 2026-12-18 (used by Schedule all / Post Now). **Per-media captions, clip pins, caption-only posts and own-media rotation built locally 2026-12-23** (6.5–6.7): media groups, pinned clip names, non-repeating draws, text-only posts in Post Now, rotated own clips; 961 unit tests, 0 failures, browser smoke 15/15; **LIVE PENDING** (test account suspended) | 6 (local done, live pending) |
| Own-media rotation | **Local built + verified 2026-12-23** (6.6): unused-first rotation, used-before-posting, reshuffle when spent, reset; **schedules the link, never uploads a file** | 6 (local done, live pending) |
| Photo pool + Mix Pics | **Local built + verified in the built dashboard 2026-12-21** (browser smoke test + 918 unit tests, 0 failures): opt-in **Collect photos (parked pool)** in Sources (skips photo-only posts and counts them when off), per-profile parked pool (max 500, separate `photos:<handle>` record), **Parked photos** panel, **Mix Pics** on/off, ratio 1–10 with rotation, two-step clear, Library/pool used-flag sync, `/photo/1` links in **Post Now** and **Schedule all**; **LIVE PENDING** (test account suspended); **no native image-file attachment** | 7 (local done, live pending) |
| Wrapper / quote / repost → original link | **Local built + verified 2026-12-22** (`LIVE-CHECK-WRAPPER.md`): harvest reads the article's embedded status links (`wrappers: true`), `core/wrapper.js` `resolveWrapper()` picks the single distinct non-own embedded status id, the Library stores the original post (`statusId`, `author`, `url`) with `wrapperOf` provenance, dedupes by the original, shows `via wrapper @handle` and searches by wrapper; 945 unit tests, 0 failures, browser smoke 14/14; **DOM-only, no syndication fetch**; **LIVE PENDING** (test account suspended) | 9 (local done, live pending) |
| Cleanup/delete execution | **Local built + verified 2026-12-24** (`LIVE-CHECK-CLEANUP.md`): open-tab Likes/Bookmarks scan (read-only, harvest reader), five retention rules (`all`, `firstN`, `pastWeek`, `linkDeadEmbed`, `liveMedia`), save-proof (Library → General Queue → parked photo pool), paced unlike/unbookmark batches of ≤25 via the live-proven harvest cleanup rail, Stop, saved run with resume/clear; delete stays closed (`delete-not-verified`); 1011 unit tests, 0 failures; browser smoke 16/16; **LIVE PENDING** for real X scan/execution and delete | 8 (local done, live pending; delete not built) |
| Like/save/unbookmark from current position, no cap, stop | **Built + verified live 2026-12-07** (`LIVE-CHECK-LIKE-RESULT.md`): like, save, unlike/unbookmark from the open page (incl. Home), Next-N and Stop | 9 (done) |
| Community posting and scheduling | Collections + sessions + spread planner built and verified in the dashboard 2026-12-19; **live posting blocked** (X refused join for the test account, `LIVE-CHECK-COMMUNITIES-PROBE.md`) | 10 (planner done, live blocked) |
| Analytics | **Local built + verified in the dashboard 2026-12-20** (`LIVE-CHECK-ANALYTICS.md`): pasted-scan report, best posts with threshold, day×hour heatmap in the profile timezone, CSV export; fetching from the profile is live pending | 11 (partial) |
| Client-account proxy | **Built + guard verified live 2026-12-20** (`LIVE-CHECK-PROXY.md`): optional proxy per profile, browser-proxy mismatch guard before every live action, per-brand launcher; matching fixed rule live pending | 12 (done) |
| DM reply bot | **Local built + verified in the dashboard 2026-12-20**: rules, limits, dry run, replied log (`LIVE-CHECK-DM-BOT.md`); live inbox scanning/sending pending a second account | 13 (partial) |
| Mobile userscript parity | Legacy userscript only | 14 |

Nothing in this table is dropped. Deferred items keep their stage and reason.
