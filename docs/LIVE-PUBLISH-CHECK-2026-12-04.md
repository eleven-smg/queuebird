# Live publish through the packaged extension — 2026-12-04

The packaged extension, driven from its own dashboard, scheduled a real post on
a real account: `@winniegoonx` on live `x.com`. X's own **Scheduled posts** panel
listed the entry with the same text and the same instant the dashboard reported.

This closes the gap left in [`PACKAGED-E2E-2026-12-02.md`](PACKAGED-E2E-2026-12-02.md)
(the dashboard → worker → content-script hop had only ever run against a
fixture) and in [`LIVE-PUBLISH-CHECK-2026-12-02.md`](LIVE-PUBLISH-CHECK-2026-12-02.md)
(that run injected the content-script files instead of loading the extension).

It also found a false success on short-lead times. That is recorded below rather
than glossed over.

## 1. Environment

| Item | Value |
| --- | --- |
| Chrome | `158.0.8127.89` (branded) |
| Profile | fresh throwaway `--user-data-dir`, signed in by hand as `@winniegoonx` |
| Extension | unpacked packaged build, `Extensions.loadUnpacked`, id `dlpckecgcdchmfekohkfmahbmbojfkhe` |
| Profile timezone | `Africa/Lagos` (browser and account both GMT+1) |
| Date | 2026-12-04, 08:13–09:50 UTC |

Chrome 158 ignores `--load-extension`; the extension was loaded through CDP
`Extensions.loadUnpacked` after starting Chrome with
`--enable-unsafe-extension-debugging`. Nothing was injected into the page: the
dashboard, the worker and the content script were the packaged files.

## 2. What was clicked

Every attempt used the dashboard's own controls, in the dashboard's own tab:

1. Accounts → add `winniegoonx` → select it.
2. Publish → fill **Caption**, **Link** and **When**.
3. **Build preview**.
4. Tick **I understand this will schedule a post on X**.
5. **Schedule live** once.

Driving was done with CDP `Runtime.evaluate` against the dashboard document
(value setters plus real `click()` calls), not by typing into the operating
system, so the page received genuine input and change events.

## 3. Attempts

| # | Requested | Dashboard said | X said |
| --- | --- | --- | --- |
| A | 08:45, profile timezone still `UTC` | `instant-mismatch` — "The picker selected a different time. Nothing was submitted." | nothing scheduled |
| B | 09:45 local (GMT+1) | "Live attempt submitted once for @winniegoonx. Will send on Fri, Dec 4, 2026 at 9:45 AM." | **no entry, no post** |
| C | 2026-12-05 14:20 local | "The schedule button was not found. Rebuild the preview before retrying." | nothing scheduled |
| D | 2026-12-05 14:20 local, retried after reloading the X tab | "Live attempt submitted once for @winniegoonx. Will send on Sat, Dec 5, 2026 at 2:15 PM (X's picker uses 15-minute steps; nearest slot to 5 Dec 2026, 14:20)." | **one entry, exact match** |

### Attempt A — timezone gate worked

The profile was created with the default `UTC` timezone while the account and
the browser are GMT+1. The picker showed 09:45 for a 08:45 request, the adapter
compared the selected and intended instants, and refused. Nothing was typed into
the composer beyond the draft, and nothing was scheduled. This is the intended
behaviour, but it is a sharp edge: a fresh profile silently defaults to UTC and
the live path then refuses until the timezone is edited in Accounts.

### Attempt B — reported a success that X never held

- Dashboard: `live sent`, "Will send on Fri, Dec 4, 2026 at 9:45 AM".
- X **Scheduled posts** at 09:42 and again at 09:50: only the attempt D entry.
- No post appeared at 09:45 and `x.com/search?q="Queuebird live check"&f=live`
  returned "No results" at 09:49.

So the adapter's chip check passed and the Schedule click was reported as
submitted, but no scheduled post existed afterwards. The tab was reloaded and
then closed a few minutes later, which would also drop a composer draft, so a
draft that never reached the server is the most likely explanation. Either way
the dashboard overstated the result, and that is the one defect worth opening an
issue for: a successful live report must be backed by something read back after
the submit, not only before it.

### Attempt C — schedule button not found

After reloading the X tab, the same request returned
`The schedule button was not found`. Nothing was submitted. A straight retry
(attempt D) worked, so this is a flake rather than a hard failure, but the dialog
state after the previous attempt was not clean.

### Attempt D — verified end to end

Dashboard, Publish workspace:

![Dashboard after the verified live attempt](live-2026-12-04/dashboard-publish.png)

X, the account's own Scheduled posts panel:

![X Scheduled posts panel with the Queuebird entry](live-2026-12-04/x-scheduled-posts.png)

- Requested 2026-12-05 14:20 local; X's grid only has quarter hours, so the app
  asked for the nearest slot, 14:15, and said so in the note.
- The panel shows the same caption and `Sat, Dec 5, 2026 at 2:15 PM`.
- Exactly one entry; no duplicate.
- The post was left in place at the owner's request. Deleting it is the owner's
  action, from the same panel.

## 4. Also observed

- The preview card keeps showing the **requested** time (`5 Dec 2026, 14:20`)
  after a round has happened, while the live note carries the applied slot
  (`2:15 PM`). Both are true, but the card alone is misleading.
- The dashboard's live note returns to "Build a preview first." once the preview
  is consumed, so the outcome lives in the paragraph above the button, not in the
  note under it. Reading only the lower line looks like a failure after a real
  success.

## 5. What this proves

- The packaged extension loads and runs in a real Chrome 158.
- The packaged dashboard reaches its worker and the content script on live
  `x.com`, not on a fixture.
- The identity gate, the confirmation tick and the one-shot latch all ran against
  the real site.
- A real scheduled post was created, with the text and the instant the dashboard
  reported, and it is visible in X's own scheduled list.
- The timezone guard refuses rather than scheduling at the wrong hour.

## 6. What this does not prove

- That every live attempt lands. Attempt B did not, and reported that it did.
- Account switching on X.
- Cleanup execution: still disabled by design.
- Behaviour under X UI changes beyond the selectors and the contract already
  covered by `core/selectors.js` and the fixture.
