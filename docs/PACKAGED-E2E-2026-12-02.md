# Packaged end-to-end check — 2026-12-02

**Build:** extension `v0.18.2` (`8387131`, release assets)
**Browser:** Chrome 158 (branded), separate temporary profile
**Result:** passed the packaged dashboard → worker → content-script path on a
fixture. Nothing was published to X.

This check closes the gap between the fixture test (`browser-smoke/publish-fixture.cjs`,
which loads the source files) and a real unpacked extension: it proves the
**packaged** extension loads, renders every workspace, and completes a guarded
live attempt end to end. It does **not** claim live acceptance on X.

---

## 1. Why a separate Chrome

Chrome 158 branded builds ignore `--load-extension`. Unpacked loading works
through CDP `Extensions.loadUnpacked` when Chrome is started with
`--enable-unsafe-extension-debugging`.

The user's own Chrome cannot be used for an automated run: its cookie store is
locked while Chrome is running and it has no remote-debugging port. A separate
Chrome instance was started with a temporary profile:

```
chrome.exe --user-data-dir=%TEMP%\opencode\qb-chrome-profile ^
  --enable-unsafe-extension-debugging --remote-debugging-port=9333
```

The extension was loaded from
`C:\Users\Devine\Desktop\help oc\x-scheduler\extension`. Its extension ID for
that path is stable: `dlpckecgcdchmfekohkfmahbmbojfkhe`.

No profile data was copied from the user's Chrome.

## 2. The fixture

The live path needs a signed-in-looking X page with a composer and a native
scheduler. The run served a local fixture at `https://x.com/home` by intercepting
the request through CDP `Fetch` and fulfilling it with the fixture HTML. The
page reports itself as `Queuebird X fixture`.

The fixture models the parts the adapter touches:

- the composer textarea;
- the schedule dialog with a day grid, a time input and a `[role="option"]` list;
- the `Will send on …` chip as button text;
- one scheduled-entry list;
- `__qbLateSubmit`, which paints the chip 300 ms before the submit button
  re-renders (the 0.18.2 race).

Because the URL is `https://x.com/home`, the packaged content script injects
through the normal `content_scripts` match. The dashboard, worker and content
script are the packaged files, not source modules loaded into the page.

## 3. What was exercised

1. Load the unpacked packaged extension.
2. Open the dashboard at
   `chrome-extension://dlpckecgcdchmfekohkfmahbmbojfkhe/dashboard/index.html`.
3. Seed a local demo profile (`@alice`) and select it.
4. Confirm every workspace renders: Accounts, Sources, Library, Plan, Publish,
   Cleanup, Settings.
5. Open the fixture at `https://x.com/home`; confirm the Queuebird chip is
   injected.
6. In Publish, enter the caption
   `Queuebird packaged run: dashboard to worker to content script.`, a link and
   `2026-12-03T10:15`, then **Build preview**.
7. Tick the live confirmation and press **Schedule live**.
8. Read back the live note, the composer state and the fixture's scheduled list.

## 4. Result

Dashboard preview:

```json
{
  "badge": "preview",
  "body": "Queuebird packaged run: dashboard to worker to content script.",
  "when": "3 Dec 2026, 10:15",
  "liveDisabled": true
}
```

After the confirmation, the live button enabled. The live note read:

```
Live attempt submitted once for @alice. Will send on Thu, Dec 3, 2026 at 10:15 AM.
Reload the X tab before another attempt.
```

The fixture ended with exactly one scheduled entry:

```json
{
  "scheduled": [
    {
      "text": "Queuebird packaged run: dashboard to worker to content script.",
      "chip": "Will send on Thu, Dec 3, 2026 at 10:15 AM"
    }
  ],
  "editor": "",
  "chip": ""
}
```

So: one insertion, one schedule, the chip verified, the editor and chip cleared,
and the button locked against a second attempt. The requested `10:15` was
already on a 15-minute boundary, so no rounding was needed in this run.

The content script was also confirmed on the real `https://x.com/` while signed
out: the launcher chip was present and the page was otherwise untouched.

## 5. Safety check observed

During the same session, leaving an unrelated `x.com` tab open made the worker
select it instead of the fixture tab. The dashboard reported
`identity-unconfirmed` and refused the run; nothing was inserted or scheduled.
That refusal was observed in the dashboard and is not captured in the JSON
above. It matches the intended gate: the worker picks the active X tab, else the
first X tab, and the content script refuses when the page does not show the
confirmed handle.

## 6. What this does and does not prove

**Proves**

- the packaged extension loads in a real Chrome 158;
- the packaged dashboard reaches its worker and the content script on a page
  matched by `content_scripts`;
- every workspace renders with real stored records;
- the guarded live path completes against the documented composer/picker
  contract, including the late-submit re-render;
- the identity gate refuses a mismatched tab.

**Does not prove**

- live acceptance on the real X site with a signed-in account (the page was a
  fixture); this was covered separately on 2026-12-04
  (`docs/LIVE-PUBLISH-CHECK-2026-12-04.md`);
- account switching on X;
- harvest against live X;
- cleanup execution (disabled by design);
- behaviour under X UI changes beyond the selectors and contract already
  covered by `core/selectors.js` and the fixture.

A live signed-in run through the packaged extension was recorded on 2026-12-04:
[`docs/LIVE-PUBLISH-CHECK-2026-12-04.md`](LIVE-PUBLISH-CHECK-2026-12-04.md).
It scheduled a real post that X's own scheduled list confirmed, and it found a
false success on short-lead times that is still open.

## 7. Screenshots

The 13 images in [`docs/tour/img/`](tour/img/) were captured from this packaged
build in the same Chrome session. Their element boxes are in
`docs/tour/img/rects.json`; the walkthrough is
[`docs/tour/onboarding.html`](tour/onboarding.html). Nothing in the screenshots
posted to X.
