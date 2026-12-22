# Wrapper → original resolution live check — local VERIFIED (2026-12-22)

Feature: **Wrapper → original resolution** (Stage 9) — when a bookmarked or
liked post is only a quote or repost wrapper around someone else's post, harvest
reads the status links in the article, resolves the single embedded original,
and stores **the original post** in the Library, with the wrapper kept as
display-only provenance. Every check below ran locally with no X contact; the
live rows stay **LIVE PENDING** while the test account is suspended.

## Verdict

| Part | Result | Evidence |
| --- | --- | --- |
| `core/wrapper.js` `resolveWrapper({ ownId, embedHrefs })`: parses raw relative/absolute status hrefs (foreign hosts refused), skips the post's own id, calls `pickOriginal` — exactly one distinct embedded status id wins; zero, own-only or several keep the wrapper; hostile input never throws | **VERIFIED (unit)** | `tests/wrapper.test.js` — 2 new tests, 17/17 pass |
| `core/harvest.js` opt-in `wrappers: true`: each observation gains `embedHrefs` (deduped, capped at `MAX_EMBED_HREFS = 8`) and `socialContext`; own permalink is the status anchor that wraps `<time>` (falls back to the first link when no `<time>`); default off keeps the legacy observation shape | **VERIFIED (unit)** | `tests/harvest.test.js` — 3 new tests, 13/13 pass |
| `extension/src/content.js`: the harvest pass now calls `collect(..., wrappers: true)` and forwards `embedHrefs` (relative hrefs absolutised against the page origin) plus `socialContext` to the dashboard | **BUILT into the extension bundle; not separately unit-tested** | code in `extension/src/content.js`; the pass only runs when harvesting an X page, so the live row below is the real proof |
| `extension/dashboard/library-model.js`: a resolved wrapper is stored as the original post (`statusId`, `author`, `url` from the original), `wrapperOf: { id, author }` keeps the wrapper; unknown original handle falls back to the wrapper handle; ambiguous/own-only/malformed embeds keep the wrapper with `wrapperOf: null`; duplicates checked against the resolved original; malformed stored `wrapperOf` degrades to null; older records still read; search also matches the wrapper handle/id | **VERIFIED (unit)** | `tests/library-model.test.js` — 6 new tests, 24/24 pass |
| Library table shows the original author and `via wrapper @handle` (or `via wrapper #id`), row action buttons carry the original status id; built dashboard's own `QueuebirdLibraryModel.mergeHarvest` resolves a wrapper end to end | **VERIFIED** in local headless Chromium (no X contact) | browser smoke test below |
| Harvesting a real quote/repost bookmark on X stores the original status id/author and shows `via wrapper …` | **LIVE PENDING** | test account `@winniegoonx` suspended; needs a replacement account |
| Syndication lookup (`originalFromSyndication` against `cdn.syndication.twimg.com`) wired into harvest as a fallback | **NOT BUILT** | resolution is DOM-only: no network call is made by this feature |

Full suite: **945 tests, 0 failures** (`npm run verify` green, manifest `0.18.2`,
core bundle 33 modules, extension bundle current, userscript current).

## Built extension check (local Chromium, unpacked `extension/`)

Command:

```
node --test --test-name-pattern="quote wrapper" browser-smoke/extension.cjs
```

Result: `✔ a quote wrapper is stored and shown as the original post with its
wrapper provenance` — passes in about 11 s; 1 test, 1 pass, 0 fail. Full smoke
suite: **14 tests, 14 pass, 0 fail** (the previous 13 plus this one).

What the test does (seeded `alice` profile book in `chrome.storage`, no X
contact):

1. Opens the built dashboard (`chrome-extension://<id>/dashboard/index.html`).
2. In the page, calls `QueuebirdLibraryModel.mergeHarvest` with one wrapper
   observation: own `href` `https://x.com/alice/status/100`, `embedHrefs`
   `['https://x.com/creator/status/200']`, video media. Asserts the stored item
   is `statusId '200'`, `author 'creator'`, `url
   'https://x.com/creator/status/200'` and `wrapperOf { id: '100', author:
   'alice' }` — the vendor core in the built bundle resolved it.
3. Seeds that library record in worker storage, reloads the dashboard, opens
   **Library**, and asserts one row containing `@creator` and `via wrapper
   @alice`, with the provenance element `[data-library-wrapper-of="100"]` and a
   row action button for the original id `200` (`[data-library-toggle-used="200"]`).
4. Asserts no console or page errors during the run.

## Live checklist for when a replacement account arrives

Live testing is paused while the test account is suspended, so the live row
above stays pending. None of this may be marked done before it runs.

1. On the replacement account, bookmark **one known quote post** and **one
   known repost wrapper** where the embedded original is clearly identifiable
   (note the original's author and status id from its own page; the original
   may be someone else's public post).
2. Open the Bookmarks page, open the Queuebird dashboard, go to **Sources**,
   tick **Collect photos (parked pool)** only if a fixture needs it (not needed
   for this check), and click **Harvest open X tab**.
3. Open **Library** and find the two rows:
   - each row's Author cell shows the **original author**, with a
     `via wrapper @<your handle>` (or `via wrapper #id`) note;
   - record the original status id shown by the row's Mark used / Remove button
     (`data-library-toggle-used` / `data-library-remove`) and open
     `https://x.com/<original author>/status/<original id>` in a new tab to
     confirm it is the embedded post, not the wrapper;
   - the stored `qb:library:<handle>` record's `items[]` entry for each has the
     original `statusId`, `author`, `url` and a `wrapperOf` object with the
     wrapper's id.
4. Harvest again on the same page: the two wrappers must be counted as
   **Duplicates skipped** and no second row of the original may appear.
5. Send available to Plan and confirm the Plan list carries the **original**
   ids, not the wrapper ids. (Do not post anything unless a normal live-post
   check is also being run.)
6. Bookmark a **native** (non-wrapper) post and harvest: it must appear as
   itself with no `via wrapper` note.
7. If a wrapper row shows the wrapper's own id instead of the embedded
   original, record the article's rendered status links (the `.r-1phboty`-style
   anchors inside its `<article>`, or the page HTML saved locally) and mark the
   live check FAIL; the DOM-only resolution needs the current X markup mapped
   before it can be accepted.

Record in a new `docs/LIVE-CHECK-WRAPPER-RESULT.md`:

```
Date:
Browser + version:
Account handle (optional):
Extension build:
Wrapper 1 (quote):    PASS / FAIL — wrapper id, original id expected, stored id, row text
Wrapper 2 (repost):   PASS / FAIL — wrapper id, original id expected, stored id, row text
Re-harvest duplicate: PASS / FAIL — duplicates counted, stored rows unchanged
Send to Plan ids:     PASS / FAIL — ids listed
Native post control:  PASS / FAIL — no via-wrapper note
Screenshots / record:
Defects found (with step number):
```

## Known limits

- **DOM-only.** The resolver reads the status links inside the rendered
  article. It makes no network request, and the syndication lookup
  (`originalFromSyndication`) is not wired into harvest.
- **Conservative.** Only exactly one distinct embedded status id (other than
  the post's own) resolves; several different embedded ids keep the wrapper.
  At most 8 embedded hrefs per article are kept.
- **Provenance is display/search only.** `wrapperOf` is not part of the queue
  or plan; the original is what gets scheduled.
- **Photo/video suffix.** The stored original link is the plain status URL
  (`https://x.com/<author>/status/<id>`), with no `/photo/1` or `/video/1`
  suffix; media is still recorded from the wrapper observation.
- **User-visible change only when wrappers appear.** Native posts look exactly
  as before (no `via wrapper` note).
