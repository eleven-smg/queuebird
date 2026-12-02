# Live publish run — 2026-12-02

One scheduled post was created through the extension's own live publish path and
then deleted from the signed-in test account `@winniegoonx`. Nothing was
published. This note records the first live acceptance run of #191 and the race
it exposed.

## How the run was performed

The in-app browser cannot load an unpacked extension, so the run loaded the
extension's own content-script files into the signed-in page instead of the
packaged extension:

- `extension/vendor/queuebird-core.js`
- `extension/src/messages.js`
- `extension/src/launcher.js`
- `extension/src/publish-adapter.js`
- `extension/src/content.js`

They were injected unmodified, in manifest order, with a `chrome.runtime` stub
whose `onMessage.addListener` captured the real listener. The publish request
was then delivered to that listener exactly as the worker would deliver it
(`queuebird:publish`, `dryRun: false`, `confirm: "publish @winniegoonx"`).

This exercises the live decision layer, the DOM contract, the picker, the chip
check, the guard and the submit against real X. It does **not** exercise the
packaged dashboard → worker → content-script hop on live X; that hop is covered
by `browser-smoke/publish-fixture.cjs`, which loads the unpacked extension.

## Request and result

- Timezone `Africa/Lagos` (the browser and the account both show GMT+1).
- Requested instant `15:39:53` local, so the picker's 15-minute grid had to
  round.
- `roundedByMs` `+307000`, `appliedAt` `15:45`.
- Chip read back: `Will send on Wed, Dec 2, 2026 at 3:45 PM`.
- Response: `ok: true`, `mode: live`, `inserted: true`, `submitted: true`,
  `detectedHandle: winniegoonx`, `selectorVersion: 2026-12-01.1`.
- The editor held the text exactly once; the submit click closed the composer.
- **View Scheduled Posts** showed exactly one entry, with the same text and the
  same `3:45 PM` instant. No duplicate.
- The entry was selected, **Delete** confirmed with **Discard unsent posts**, and
  the panel returned to `Hold that thought`. No draft, chip or scheduled post
  remains.

## Failure found and fixed

The first attempt (same session, before the fix) returned
`submit-not-found` **after** inserting the text and confirming the picker: the
chip was already painted while the composer's submit button had not re-rendered
yet, so the single `findSubmit(editor)` query found nothing. The composer was
left with text and a chip and nothing scheduled; it was cleared with the
picker's `Clear` button.

`content.js` now waits up to 3 s for an enabled submit after the chip check
(`waitFor` around `findSubmit`), and still reports `submit-disabled` when a
disabled candidate is present. The fixture gained a `__qbLateSubmit` mode that
paints the chip 300 ms before the submit button re-renders, so the race is
covered by `browser-smoke/publish-fixture.cjs`.

## Evidence boundary

- Live: the real content script, real composer, real picker, real scheduled
  list, on `@winniegoonx`.
- Fixture: the packaged extension and the dashboard → worker hop.
- Not run: a live click through the packaged extension's own dashboard. That is
  the one difference from "with the extension installed" in #191, and it is
  recorded here rather than glossed over.
