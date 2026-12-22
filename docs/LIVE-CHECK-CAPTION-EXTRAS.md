# Caption extras live check — local VERIFIED (2026-12-23)

Feature: **Caption extras** (Stage 6) — per-media captions, clip-pinned
captions, caption-only posts and own-media rotation on top of the weighted
caption pool that Post Now and Schedule all already used. Every check below ran
locally with no X contact; the live rows stay **LIVE PENDING** while the test
account is suspended.

## Verdict

| Part | Result | Evidence |
| --- | --- | --- |
| `core/caption-pool.js`: captions gain `media` (`any`/`photo`/`video`/`text`) and `mediaKey`; `buildPlan({ ..., items })` resolves each slot (pinned clip → media group → general → whole pool), draws without repeating inside a group and reshuffles when it is spent; `captionOnly` slots come back with `link: false`; the legacy weighted call (no `items`) is byte-identical to before | **VERIFIED (unit)** | `tests/caption-pool.test.js` — 8 new tests, 15/15 pass |
| `core/caption-pool.js` `rotateOwnMedia({ entries, count, seed })`: unused entries first in seeded order, picked entries marked used in the returned list (input never mutated), whole list reshuffles when every entry is used, `reshuffled` flag for the caller | **VERIFIED (unit)** | same file — 2 rotation tests |
| `extension/dashboard/caption-model.js` (new): pool text parsing (`text`, `text|7`, `text|photo`, `text|7|photo`, `text||clip-42`, `text|7|clip-42`), formatting that round-trips, own-media text parsing (`clip name`, `clip name|link`), stored record read/write (`{ version, pool, ownMedia }`, legacy records still read, junk refused), slot builders (`slotForItem`, `captionOnlySlots`, `ownMediaSlots`) | **VERIFIED (unit)** | `tests/caption-model.test.js` — 8/8 pass |
| Plan workspace UI: **Caption-only posts (no link)** input, **Take links from own media rotation instead of the Library** checkbox, **Own media rotation** panel (save, reset, `N of M used` line), caption pool panel with the new syntax note | **VERIFIED** in local headless Chromium (no X contact) | browser smoke test below |
| Post Now: media-aware captions per Library row, caption-only posts posted with no link, own-media rotation marked used before the first post, clips without a link skipped and counted, reshuffle reported, Library/pool used-sync untouched for caption-only and own-media posts | **BUILT**; the posting loop itself needs a real X tab | code in `extension/dashboard/live.js`; the loop only runs against an open X page |
| Schedule all: each slot asks for the caption group of the Library row it posts (photo slot → photo caption, video slot → video caption) | **BUILT**; live run pending | code in `extension/dashboard/live.js` |
| Not built: uploading a media file to X's composer (own media schedules the saved link), caption-only posts inside **Schedule all** (its rows are status ids) | **NOT BUILT** | recorded in `docs/REMAINING-WORK.md` §6 |
| A real run on X where media captions, a caption-only post and an own-media clip all appear | **LIVE PENDING** | test account `@winniegoonx` suspended |

Full suite: **961 tests, 0 failures** (`npm run verify` green, manifest `0.18.2`,
core bundle 33 modules, extension bundle current, userscript current). Browser
smoke suite: **15 tests, 15 pass, 0 fail, 0 skipped**.

## Built extension check (local Chromium, unpacked `extension/`)

Command:

```
node --test --test-name-pattern="caption pool files" browser-smoke/extension.cjs
```

Result: `✔ the caption pool files captions per media, queues caption-only posts
and rotates own media` — 1 test, 1 pass, 0 fail.

What the test does, only through the dashboard's own controls (seeded `alice`
profile book, no X contact):

1. Opens the dashboard, goes to **Plan**, and checks the new controls start
   neutral: **Caption-only posts** is `0`, the own-media checkbox is unticked.
2. Opens **Caption pool (weighted, per media)**, saves
   `general line|2`, `photo line|photo`, `video line|video`,
   `clip-42 line||clip-42` → note `Saved 4 caption(s) for @alice.`
3. Saves a bad line (`ok|not-a-number`) → the note names the line and the pool
   is unchanged.
4. Opens **Own media rotation**, saves `clip-a|/i/status/1` and
   `clip-b|/i/status/2` → note `Saved 2 clip(s) for @alice; the rotation starts
   over.`, rotation line `0 of 2 used`.
5. Reads the stored record through the worker: `qb:captions::alice` holds
   `version 1`, four pool entries (the second filed under `photo`, the third
   under `video`, the fourth pinned to `clip-42`) and two own-media clips.
6. Reloads the dashboard: both textareas are refilled from storage and the
   rotation line still reads `0 of 2 used`.
7. In the page, calls the built `QueuebirdCaptionModel.parsePoolText` +
   `QueuebirdCore['caption-pool'].buildPlan` with slots
   `{media:'photo'}`, `{media:'video'}`, `{mediaKey:'clip-42'}`,
   `{captionOnly:true}` and checks the captions: photo slot → `photo line`,
   video slot → `video line`, pinned slot → `clip-42 line`, and the last slot
   has `link: false` / `captionOnly: true`.
8. In the page, runs `rotateOwnMedia` three times: one clip used after the
   first call, a short request hands out only what is left without reshuffling,
   and once every clip is used the whole list reshuffles and hands out two.
9. Clicks **Reset rotation** → note `Rotation reset: all 2 clip(s) are unused
   again.`, rotation line back to `0 of 2 used`. No console or page errors.

## Live checklist for when a replacement account arrives

Live testing is paused while the test account is suspended, so the live row
above stays pending. None of this may be marked done before it runs.

1. **Media captions.** Save a pool with a general caption, a `photo` caption and
   a `video` caption. Harvest a few photo and video posts, then **Post now**
   with **Posts to publish** 3 and **Caption-only posts** 0. Check the published
   posts: the photo post carries the photo caption, the video post the video
   caption, the text post the general one.
2. **Caption-only.** Set **Caption-only posts** to 2 and **Posts to publish** to
   3. Check two posts carry a caption and **no link**, and the third carries a
   link.
3. **Own media.** Save two clips with links (and one without). Tick **Take links
   from own media rotation instead of the Library**, set **Posts to publish** 2,
   run, then run again: the first run uses two different clips, the second uses
   the remaining one and reports `own media ran out` or the reshuffle note, and
   the clip with no link is skipped and counted.
4. **Reset.** Click **Reset rotation** and confirm the note and the `0 of N
   used` line, then run again and confirm the same clips can come back.
5. **Schedule all with media captions.** Build a preview from photo and video
   ids, run **Schedule all**, and check the scheduled posts carry the matching
   media captions (this also re-checks the 6.4b photo-link behaviour).

Record in a new `docs/LIVE-CHECK-CAPTION-EXTRAS-RESULT.md`:

```
Date:
Browser + version:
Account handle (optional):
Extension build:
Media captions:    PASS / FAIL — which caption went on which post
Caption-only:      PASS / FAIL — post count, links present
Own media run 1:   PASS / FAIL — clips used, note text
Own media run 2:   PASS / FAIL — clips used, reshuffle/ran-out note
Reset rotation:    PASS / FAIL — note + rotation line
Schedule all:      PASS / FAIL — scheduled captions
Screenshots / post URLs:
Defects found (with step number):
```

## Known limits

- **No upload.** Own media schedules the link saved for each clip; Queuebird
  never attaches a media file to X's composer (same decision as the photo
  pool).
- **Schedule all has no caption-only slots.** Its rows come from the plan
  preview, which is a list of status ids.
- **Conservative fallbacks.** A media group with nothing filed falls back to the
  general captions, then to the whole pool, so a run never stops for a missing
  group; a slot with no matching pin uses the media or general captions.
- **Rotation is per profile.** The clip list and its used flags live in
  `captions::<handle>`, so two profiles never share a rotation.
- **Weights are per run.** A weight is "slots in this run", not a percentage
  across runs; the same pool can deal differently for different run sizes.
