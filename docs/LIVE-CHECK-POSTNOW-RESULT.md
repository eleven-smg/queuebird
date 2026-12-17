# Post Now live check — interim status (2026-12-17)

The Post Now feature (commit `2d2bb5d`) is built. The live check on real X
(`@winniegoonx`) ran into this machine's repeated Chrome/driver instability
and could not complete a full end-to-end run. What is proven and what is still
open is recorded here so the next session can finish it without re-testing
what already works.

## Proven on live X during this check

1. **The immediate-post path works.** A direct `POST_NOW` message to the
   content script inserted the caption + link into the composer, clicked
   Post, and the post appeared on the Home timeline
   ("winie@winniegoonx Now test caption\nx.com/i/status/12345…"). The first
   version reported `composer-still-open` because the composer took longer
   than the 6-second verification window; the timeout is now 15 seconds
   (`0f26e36`).
2. **Harvest on the Bookmarks tab collects posts.** `harvestIntoLibrary`
   with the explicit tab returns absolute-URL observations and merges them
   into the Library (10 posts from `x.com/i/history` on 2026-12-17).
3. **Refill bug fixed.** The Post Now refill previously re-queried for the
   first X tab and harvested Home instead of the Bookmarks tab it had just
   navigated to. `harvestIntoLibrary` now accepts the tab it was given
   (`0f26e36`).
4. **Relative-href resolution on the X page** (content.js `observationId`)
   produces absolute URLs; the merge then parses them.

## Open (needs the next session)

- **The Post Now orchestration loop resets to "Tick the confirmation…" before
  it posts anything on this machine.** Each restart attempt shows the note
  flip to the harvest-refill message and then back to the initial note, with
  the Library still 0. Root cause is undiagnosed; the likely candidate is the
  composer-close verification on a tab that Chrome keeps reloading
  (`composer-still-open` → `failed++` → stop). The next session should open
  the dashboard's DevTools console (`chrome-extension://<id>/dashboard/index.html`),
  start a Post Now run, and read the error/note progression live.
- The dashboard and driver tabs are repeatedly killed on this machine
  (server restarts / window closes), which is the same environment issue
  that stalled the saved-accounts walk. Treat that as a known-hazard, not a
  product defect by itself.

## What to do next (no re-testing of the above)

1. Reload the unpacked extension in a fresh throwaway Chrome.
2. Open the dashboard's DevTools console and watch `onPostNow`'s step loop
   (`extension/dashboard/live.js`, the `step()` function): it builds the
   queue from the Library's available ids, calls `POST_NOW` for item 0, and
   stops on the first failure with `lastError`. Read that reason directly.
3. If it is `composer-still-open`, raise the composer-close timeout further
   or verify the post via X's scheduled-list instead of composer closure.
4. Commit the fix, then run the 5-case harvest live-check
   (`docs/LIVE-CHECK-HARVEST.md`) once to confirm nothing regressed.
