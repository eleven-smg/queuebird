# Owner decisions — 2026-12-06

The owner answered the six open questions from `DECISIONS-NEEDED-2026-12-06.md`.
These are recorded verbatim in intent, with what each one changes. Where an
answer supersedes an earlier decision, it wins.

## The six answers

### 1. Harvest sources — YES to all six

Bookmarks, Likes, profiles, Search results and Communities are all harvest
surfaces, plus a **saved account list** (a rights holder and their employees)
harvested one by one. Confirms the Stage 1 brief. The current "open tab" mode
stays; these named sources are added around it.

### 2. Like/save tool — ALL pages, including Home

The owner's words: "all including home". The tool runs from the **current
scroll position** on Home, Search results and profile pages, takes the next N
with **no cap**, and has a stop button. Home is wanted after all; the
collection surface is the owner's choice wherever they are.

### 3. Proxy — owner asked for alternatives; researched

Chrome profiles do **not** have per-profile proxies: by default every Chrome
profile uses the system proxy, and a proxy extension in one profile can affect
other running instances of the same browser install. The workable options:

| Option | How | Fit |
| --- | --- | --- |
| **Separate Chrome instance per brand** (recommended) | Each brand gets its own `--user-data-dir`, launched with `--proxy-server=<brand proxy>`; Queuebird is installed in that instance | True isolation, no third-party software, proxy applies to the whole brand instance only |
| **Proxy SwitchyOmega per brand instance** | Same separate instances, proxy set inside the extension so it can be toggled | Same isolation; easier to change without editing a shortcut |
| Anti-detect browser (Dolphin Anty, Incogniton, AdsPower) | Purpose-built per-profile proxies and fingerprints | Built for this, but third-party software with its own cost and trust surface |

Recommendation stands, refined: **one Chrome instance per brand with its own
user-data-dir**, proxy via `--proxy-server` (or SwitchyOmega when a toggle is
wanted). Personal accounts stay in normal Chrome with no proxy. Queuebird is
installed only in the brand instances.

### 4. DM bot — replies to ALL incoming DMs, not an allow-list

The owner's words: "all dms, it'll reply all dms probably with a set message,
these are for when there's a cta, like I'm posting and ask dm for guide and on
their dm guide is sent plus a request to join group for further or more or
similar tools access."

So: a post says "DM me for the guide"; when anyone DMs the account, the bot
replies with a set message (the guide link + an invite to a group). It never
sends a first message.

X's automation rules as researched (2026-12): automated **replies to
conversations a human started** are the permitted pattern (customer-service
auto-replies); **unsolicited automated DMs are banned**; X expects automated
accounts to identify themselves as automated. The reply-to-incoming-DM design
is the allowed shape; the account should be labelled automated, and the
message must not be sent to people who never messaged first. Recorded as the
governing constraint for that build (still last in scope).

### 5. Post Now — owner deferred to the design; must match their description

Original wording stands: the **queue** is the harvested + shuffled + selected
list next to be scheduled; **Post Now** draws from the top of the queue and
schedules immediately, and harvests only when the queue is empty. Implementation
choice (recommended and accepted): one Post Now click schedules exactly the top
queue item, marks it used, and shows the result; nothing is batched, so a
silent failure can never hide.

### 6. Daily cap replaced by SESSIONS

The owner's words: "no cap works with sessions 12 post per session 4 sessions
per day or anyhow edited, to fit x schedule limit, also check the limit to
schedule on x on the text you'll run, i.e the max no of schedule allowed."

So the 48/day cap is replaced by a **session model**: posts per session
(default 12) × sessions per day (default 4), both editable — which lands on the
same 48/day by default. The hard limit is X's, not ours.

Researched X limits (2026-12, to be verified on live X during acceptance):

- **Posting** (unverified accounts, May 2026 X Help Center): ~50 original posts
  and 200 replies per day; verified accounts have higher limits. 48/day sits
  just under the 50 unverified ceiling.
- **Scheduled storage ceiling**: X's interfaces indicate roughly **1,000
  combined drafts + scheduled posts** per account; Media Studio refuses past
  1,000 with a rate-limit error. Not published as a single fixed quota, so the
  plan builder must treat 1,000 as the practical ceiling and refuse plans that
  would exceed what the account can hold.

Design consequence for `core/plan.js` / batch: a "no cap" mode removes our own
daily cap, and the plan builder instead refuses when a plan would (a) exceed
the account's posting limit for unverified accounts, or (b) push the account's
stored scheduled count past ~1,000. The live check must read X's actual
behaviour before "no cap" ships.

## Source notes

- X posting limits (50/200 unverified, May 2026): X Help Center via
  opentweet.io/help/twitter-posting-limits-2026.
- ~1,000 drafts + scheduled ceiling: futuretweets.com, postmesh.app
  (Media Studio 1,000 rate-limit error).
- Chrome profiles share the system proxy; per-instance proxy is the reliable
  isolation: support.google.com, superuser.com, aliasmode.com, donutbrowser.com.
- DM automation rules: planifyapps.com summary of X automation rules — replies
  to initiated conversations allowed; unsolicited automated DMs banned; bot
  must identify as automated.
