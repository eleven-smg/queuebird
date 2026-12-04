# Queuebird feature guide

**Applies to:** extension `v0.18.2` · 2026-12-03

This is the practical guide to every control in the extension dashboard, what it
means, and how to use it. It is written from the shipped dashboard and adapter
code, not from the older userscript or the prototype notes.

The guided tour with screenshots is at
[`docs/tour/onboarding.html`](tour/onboarding.html). The packaged end-to-end run
is recorded in
[`PACKAGED-E2E-2026-12-02.md`](PACKAGED-E2E-2026-12-02.md).

---

## 1. What Queuebird is

Queuebird is a Chrome extension that adds a dashboard to X. It can:

- keep a local profile book per X handle;
- harvest the posts already rendered in an open X tab into a per-profile
  Library;
- preview a schedule from status ids;
- preview the exact text, link and time of a post;
- schedule one post through X's own composer and native scheduler after an
  explicit confirmation;
- preview a cleanup scan without removing anything;
- download diagnostics and a private backup.

It is assistive. It only works while an X tab is open, it never posts in the
background, and it never likes, follows or deletes on its own.

### The two surfaces

| Surface | Where it is | What it does |
|---|---|---|
| Dashboard | Click the Queuebird toolbar button, or the Queuebird chip on x.com | Seven workspaces: Accounts, Sources, Library, Plan, Publish, Cleanup, Settings |
| Queuebird chip | Bottom-right of every `x.com` / `twitter.com` page | Opens the dashboard in a tab. It never touches the composer, queue or account |

### Quick start

1. Open `chrome://extensions`, turn on **Developer mode**, choose **Load
   unpacked**, and select the `extension/` folder (or unzip the release asset
   and select that folder).
2. Open `x.com` and sign in.
3. Click the Queuebird toolbar button or the chip at the bottom-right.
4. In **Accounts**, add your handle and type the handle the X tab actually
   shows into **Handle shown on the X tab**.
5. Build a preview in **Publish** before doing anything live. Nothing is
   scheduled until you tick the confirmation and press **Schedule live**.

---

## 2. The header and status strip

The strip is a readout, not a set of controls.

| Item | Meaning |
|---|---|
| **Account** | The handle of the active profile. `@example` on a fresh install means no profile is selected. |
| **Dry-run: on** | Always on and locked. It is a build-wide statement. Live publishing is a separate, per-run decision in Publish, not a global switch. |
| **Queued** | Number of items in the shared queue record. The extension does not write that record, so this normally stays `0`. |
| **Next slot** | The earliest `scheduledAt` in that queue record. It normally reads `not planned`. |
| **N stored keys** (right side) | How many local storage records the dashboard can see. |

The small line under the brand (`Desktop shell`) is the build label.

---

## 3. Accounts

One profile is active at a time. Profiles, libraries and warm-up plans are kept
per handle.

### Refresh profile

Re-reads the stored profile book and status from local storage. Use it after
another tab or another part of the dashboard changed something. It reads
nothing from X.

### Acting as

The profile selector. Switching profiles changes which Library, warm-up plan
and previews the dashboard shows. It does not switch the account on X; you do
that in X yourself.

### Add profile

Stores a handle locally. A handle is 1–15 letters, digits or underscores; a
leading `@` is accepted and removed. Adding a profile does not touch X and does
not verify that the account exists.

### Handle shown on the X tab

The identity gate. Type the handle that the open X tab displays. Publish and
Cleanup refuse to run until this matches the active profile. The dashboard
compares this typed value with the handle the content script reports from the
page; it does not read cookies or credentials.

Reasons you may see:

- `Choose a profile first.`
- `Enter the handle shown on the X tab before acting.`
- `The X tab shows a different account. Confirm it before acting.`
- `The active profile status is unknown. Confirm it first.`

### Profile stats

**Warm-up stage**, **Status**, **Timezone** and **Daily cap** come from the
active profile. `0` in a limit means "not configured", not "block everything".

### Warm-up plan

A local plan for gradual account activity.

- **Days** — one line per day in the form `posts,replies,follows`, for example
  `5,3,1`. Blank lines are ignored. A malformed line refuses the whole save.
- **Save plan** — validates and stores the plan for the active profile. The plan
  starts on today's date (UTC). Nothing is posted.
- **Export warm-up CSV** — downloads
  `queuebird-warmup-<handle>.csv` with one row per day and action: target, used,
  remaining and risk level.
- **Record post / reply / follow** — adds one to the recorded total for that
  action. It warns when the total goes over the configured cap but does not
  block the record.
- **Day / Risk level / Posts remaining / Replies remaining / Follows
  remaining** — computed from the plan day and the profile caps. The risk level
  is `ok` below 60% used, `watch` from 60%, `high` from 90%, and `over` above
  the target.

The recorded totals are cumulative, not reset each day. Check the plan day
shown before relying on "remaining".

### Guardrails

A preview of the rate-limit policy. It records nothing and cannot raise a cap.

- **Policy table** — per action (`posts`, `likes`, `cleanup`, `harvest`): per
  day, per run, hard ceiling and spacing.
- **Circuit breaker** — `closed` means no breaker is open. The state is shown,
  not changed here.
- **Check one more** — choose an action, enter what you already used today and
  this run, minutes since the last action and recent failures. The answer is
  allow or deny with a reason.

### Profile settings

Edits the active profile's **Timezone** (IANA name such as `Africa/Lagos`),
**Posts per day**, **Replies per day** and **Follows per day**. Stored locally;
changing limits does not touch X.

### Import profiles

Paste a Queuebird profile export. The import is all-or-nothing: a bad entry, a
duplicate handle or more than 50 profiles refuses the whole import. Nothing is
sent to X.

### Export profile data

Downloads `queuebird-profiles.json` — the profile book only. It does not include
the Library, captions or the activity log.

---

## 4. Sources

Harvesting is read-only.

### Harvest open X tab

Reads the posts already rendered in the open X tab, up to **50 per run**, and
stores them in the Library for the active profile. It never clicks, likes,
follows or scrolls for you.

Use it on:

- **Home timeline** — open `x.com/home`, then harvest.
- **Bookmarks** — open your bookmarks page, then harvest.
- **Likes** — open your likes page first; this is an explicit opt-in.
- **Search or list** — any page that renders posts works.

The run reports:

- **Collected** — total posts now stored for the profile.
- **Duplicates skipped** — posts already in the Library.
- **Unresolved** — links that could not be turned into a status id.
- **Captured** — when the harvest was stored.

A harvest needs an active profile. Without one it refuses with
`Choose a profile first.`

---

## 5. Library

The Library is per profile and is not included in the Settings backup.

### Summary

**Collected**, **Available**, **Unknown** and **Used** counts for the active
profile.

### Filters

- **Availability** — all, available, unavailable, unknown.
- **Media** — all, video, photo, none.
- **Used** — all, used, unused.
- **Search** — author, text or status id.

Filters apply immediately. Up to 100 matching rows are rendered; the note says
how many matched in total.

### The table

Columns: **Author**, **Post** (first 80 characters, or the status id), **Media**,
**Availability** and **Used**.

Each row has:

- **Mark used / Mark unused** — toggles the local used flag. It does not post
  anything.
- **Remove** — removes that item from the Library.

### Send available to Plan

Fills the Plan textarea with the unused, non-dead status ids and switches to the
Plan workspace. It schedules nothing.

### Clear library

Two-step: the first click changes the button to **Confirm clear**, the second
click empties the stored Library for the active profile. Profiles, plans and the
activity log are untouched.

### Availability rules

A rendered photo or video proves a post is available. A text-only post stays
**unknown**; wording such as "deleted" is never treated as proof. Unavailable
items are skipped when sending to Plan.

---

## 6. Plan

Plan builds a preview schedule. It is not a commitment and it does not create X
schedules.

### Status ids

One status id per line. Append `,unavailable` to a known-dead post; it is
skipped, never scheduled.

### Build preview / Clear preview

**Build preview** resolves the ids into day and time slots using the timing
settings below. **Clear preview** empties the card. Any timing or id change marks
an existing preview **stale** until you build it again.

### Timing

- **Preset** — `Evening` sets the window to 18:30–23:00, `Morning` to
  08:00–12:00, `Custom` leaves your values alone.
- **Window start / Window end** — the daily window in the chosen zone.
- **Gap (minutes)** — minimum spacing between slots.
- **Daily cap** — maximum slots per day.
- **Timezone** — IANA zone; defaults to the active profile's zone.
- **Spread similar posts** — groups consecutive harvest-order ids and deals one
  from a different group at a time.
- **Group size** — how many consecutive ids form a group.
- **Shuffle seed** — the same seed gives the same order.

### Preview card

Shows **Slots**, **Days**, **Skipped** and **Conflicts**, the slot table (day,
time, post), and a line naming the first slot and its zone. A conflict or a
skipped id is named rather than hidden.

---

## 7. Publish

Publish has two layers: a local preview, and a separate guarded live attempt.

### Caption, Link, When

- **Caption** — the text to post.
- **Link** — must be an absolute `http://` or `https://` URL. A bare
  `x.com/...` is refused.
- **When** — a local date and time, interpreted in the active profile's
  timezone. A time that does not exist in that zone (a DST gap) is refused
  instead of being silently shifted.

### Build preview / Clear preview

**Build preview** resolves the payload and shows the exact text, handle,
formatted time and link in the **Next post preview** card. It posts nothing.
**Clear preview** empties the card. Editing the draft marks the preview stale.

### Identity line

Says which handle is acting and whether the X tab shows the same handle.
`No active profile` or a mismatch blocks live.

### Live panel

The live panel is a separate, per-run decision.

- **Confirmation checkbox** — *"I understand this will schedule a post on X
  from the confirmed account."* Unticked means the live button stays disabled.
- **Schedule live** — enabled only when four things are true: a profile is
  active, the X tab shows that handle, a fresh preview is built, and the
  confirmation is ticked.
- **Live note** — reports the result, including the chip text and any rounding.

When you press **Schedule live**, the extension:

1. asks the worker to find an X tab (the active X tab, otherwise the first one);
2. types the preview into the open composer, refusing a different existing
   draft;
3. opens X's native scheduler, picks the day, sets the time and confirms it;
4. reads X's own `Will send on …` chip;
5. clicks Schedule **once** and locks the attempt.

It never retries after a possible submit. If a run may have submitted, reload
the X tab before another attempt. A refusal is reported with a reason such as
`No X tab is open`, `The X tab shows a different account`, `The composer already
holds a different draft` or `Another live attempt is already running`.

### 15-minute rounding

X's picker only offers 15-minute steps. A time like 10:07 is scheduled at the
nearest slot. Queuebird reads X's chip and reports the rounded time instead of
claiming the minute you typed.

### Outcome list

The three rows under the preview are **static examples**, not a record of your
runs. Per-post outcome history is not recorded yet.

### Advanced → Stop run

Disabled. Live is a single guarded attempt, so there is no long-running job to
stop from this button.

---

## 8. Cleanup

Cleanup is a preview only in this build. Nothing is unliked, unbookmarked or
deleted.

### Scan result

Paste one item per line:

```
id,kind,proof-date
```

`kind` is `unlike`, `unbookmark` or `delete`. Leave the proof date empty when
the save is unverified; that item is blocked, never actioned.

### Preview affected items / Clear preview

Splits the paste into actionable and blocked items and shows **Mode**,
**Actionable**, **Blocked** and **Next item**. It names the line on a malformed
row.

### Rules

The **Retention** radios (All collected, First 25, Past week, Confirmed dead,
Live media only) and the **Retention window** field are present but not wired to
the preview.

### Unlike / Unbookmark

Deliberately disabled. Execution is not wired, and unknown items are never
removed automatically.

---

## 9. Settings

### Download diagnostics

Downloads `queuebird-diagnostics.json` with the version, hydration state,
storage key **names** and counts, profile count, active handle and a value-free
log summary. It never includes stored values, captions or links.

### Stats

**Version**, **Channel** (`unpacked extension`), **Storage keys**, **Dry run**
(`on (locked)`), **Active profile** and **Timezone**.

### Recent activity

A local audit of dashboard changes: profile add/select/edit/import, warm-up
save and check-off, harvest completed, library cleared and backup restored. No
captions, links or credentials are stored. **Clear activity** empties the log
without touching profiles, plans or the Library.

### Backup and restore

- **Download backup** — `queuebird-backup.json` with the profile book, warm-up
  plans and activity log. Unlike diagnostics, this contains the stored values,
  so keep it private. The Library is **not** included.
- **Restore backup** — validates the whole file before writing and replaces
  matching keys at their current revision. A bad file writes nothing.

### About this build

States that the extension is unpacked, dry-run is the default, live scheduling
is a per-run opt-in, and the log and backup stay in the browser profile.

---

## 10. What is local and what touches X

| Operation | Local only | Touches X |
|---|---|---|
| Add / switch / edit / import profiles | Yes | No |
| Warm-up plan, check-offs, CSV | Yes | No |
| Guardrails preview | Yes | No |
| Library filters, used flag, remove, clear | Yes | No |
| Send available to Plan | Yes | No |
| Plan preview | Yes | No |
| Publish preview | Yes | No |
| Harvest open X tab | Stores locally | **Reads** the open page |
| Schedule live | Stores the result locally | **Writes** one scheduled post |
| Cleanup preview | Yes | No |
| Cleanup execution | — | Disabled |
| Diagnostics, backup, restore | Yes | No |

The extension asks for `storage` plus host access to `x.com` and `twitter.com`.
It does not store credentials, and it does not run while the browser is closed.

---

## 11. Known limits and rough edges

- **Queue strip** — Queued and Next slot read a shared queue record that this
  build does not write, so they normally stay `0` / `not planned`.
- **Outcome list** — static examples, not a run history.
- **Guardrails** — a decision preview; it does not enforce caps automatically.
- **Cleanup** — preview only; Unlike and Unbookmark are disabled.
- **Warm-up totals** — recorded check-offs are cumulative, not reset per day.
- **Backup scope** — profiles, warm-up plans and the log; the Library is not
  included.
- **Live prerequisites** — a signed-in X tab showing the same handle, an open
  composer, a fresh preview and a ticked confirmation. A stale or unrelated
  x.com tab can make the worker pick the wrong tab; close it first.
- **Live timezone** — the profile timezone must match the account and browser
  timezone. A new profile starts on `UTC`, so on a GMT+1 account the picker shows
  one hour later than requested and the run is refused with
  `instant-mismatch` until Accounts holds the right zone.
- **Live rounding** — X's picker rounds to 15 minutes; trust the chip text the
  dashboard reports.
- **No unattended posting** — every live attempt needs a human click.
- **Account risk** — automation can still cause limits or bans. The caps reduce
  risk; they do not remove it.
