# Live check result — scrolling harvest and resume (2026-12-06)

**Build:** unpacked extension from `extension/` at commit `4f0b180` plus the
relative-href fix below, loaded through CDP `Extensions.loadUnpacked`
(id `dlpckecgcdchmfekohkfmahbmbojfkhe`) into a throwaway Chrome 158.0.8127.108
profile. Signed in as `@winniegoonx` on live `x.com`. Profile timezone
`Africa/Lagos`. Drive method: the dashboard's own controls, clicked through CDP
`Runtime.evaluate` (value setters + real `click()`), the same method as the
2026-12-04 publish check.

**Read-only:** the check only reads and scrolls X. The only writes were the
extension's local Library (which went from 0 to 138 posts during the check).

## Verdict

| Test | Result | Evidence |
| --- | --- | --- |
| 1 — scroll collects below the fold | **PASS** | 8 articles visible; run reported "Collected 33 … after 5 scroll(s)"; Library rose to 33 |
| 2 — resume skips what is saved | **PASS** | re-run on the same page: 0 added, Library stayed 33 |
| 3 — unticking Continue re-reads the top | **PASS** | 7 duplicates reported, Library stayed 33 |
| 4 — hard stop at the run limit | **PASS** | exactly 5 collected (33 → 38), "Stopped at the run limit; run again to continue." |
| 5 — a page with no posts | **OBSOLETE** | X's Settings page now embeds real post articles (14 found); see below |

## Defect found and fixed during the check

**The extension harvest collected 0 posts on live X before the fix.** The first
run reported "Collected 0 … 0 unresolved after 5 scroll(s)" on a page whose 7
articles all carried status links.

Cause: live X renders **relative** status links (`/user/status/123`), and
`core/url.js` deliberately only accepts absolute `https://x.com/...` literals,
so every observation failed to resolve to a status id. The legacy userscript
always handled relative hrefs; the extension adapter had never been run on live
X before.

Fix: `extension/src/content.js` now resolves a relative `href` against
`location.origin` before handing it to `parseStatusUrl` (the parser keeps its
strict literal-absolute contract). Verified live: the same probe went from
`unresolved: 7` to `collected: 5, unresolved: 0`.

This is why the live check exists: unit tests and fixtures passed while the
real path was 100% broken.

## Test 5 — premise obsolete on live X

The check expected `x.com/settings` to have no post articles. On live X,
2026-12-06, the Settings page embeds recommended posts as real `<article>`
elements (14 present, growing as the page scrolls), each with status links.
The collector read them as designed and added 50 posts from that page.

**Decision needed (recommendation recorded):** should harvest be guarded to the
supported surfaces (Home, Bookmarks `/i/history`, Likes `/i/history/likes`,
profiles, Search, Lists, Communities) and refuse other paths by default? The
rebuild plan's Stage 1 names the surfaces; a path guard would stop accidental
collection from pages the owner did not choose. Left as-is until the owner
answers; nothing was deleted, and the extra posts sit in the throwaway
profile's Library only.

**2026-12-06 update: the guard is now built and verified live.**
`core/surface.js` classifies the open path; the content script refuses
unsupported pages with a clear note, and the Sources workspace has an
**Allow any page** tick-box (off by default) as the escape hatch. Verified on
live X the same day: `/settings` now refuses ("This page is not a harvest
surface… Nothing was read"), and `/home` collects normally with the guard on
(6 new, 1 duplicate skipped, Library 138 → 144).

## Note wording gap (minor, not fixed)

The dashboard's "skipped N duplicate(s)" counts duplicates that **reached the
dashboard** (merge stage). Duplicates the content script skipped in-page via
**Continue after saved posts** are not shown: Test 2 reported "skipped 0"
while 33 stored posts were skipped in-page. Suggested improvement: report the
in-page skip count as its own number. Recorded as a note-text improvement.

## Harness notes

- The throwaway Chrome window is visible on the desktop; two runs were
  disturbed by the tab moving (one window close, one navigation away from
  Settings mid-run). Disturbed runs were re-run; only the final runs above
  count as evidence.
- Harness artifacts (driver, screenshots) live in
  `%TEMP%\opencode\xsched-live\` and are not part of the repository.
