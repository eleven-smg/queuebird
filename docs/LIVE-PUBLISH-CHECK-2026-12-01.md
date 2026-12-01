# Live publish check — 2026-12-01

One scheduled post was created and then deleted from the signed-in test account
`@winniegoonx`. Nothing was published. This note records the live DOM contract
and the failures it exposed.

## What was done

1. Opened `https://x.com/compose/post` in the in-app browser (Chromium).
2. Inserted one text string through real input:
   `Queuebird live composer check 2026-12-01: inserted once, no publish. (test draft)`
3. Confirmed the editor held the string exactly once and the submit button
   became enabled.
4. Opened the native scheduler, selected **Wednesday, December 2, 2026 at
   9:18 AM**, and confirmed the composer chip:
   `Will send on Wed, Dec 2, 2026 at 9:18 AM`.
5. Clicked the composer's **Schedule** button once. The composer closed.
6. Opened **View Scheduled Posts**: exactly one entry, with the same text and
   time. No duplicate.
7. Selected that entry, chose **Delete**, confirmed **Discard unsent posts**, and
   re-opened the list. It read `Hold that thought` (empty).

## Live DOM contract

Composer:

- The editor is `textarea[aria-label="What's happening?"]`. It is no longer the
  Draft.js `[data-testid="tweetTextarea_0"]` contenteditable.
- The submit button has no `data-testid`; its text is `Post`, and it changes to
  `Schedule` after a time is chosen.
- The schedule chip is a button whose `aria-label` is
  `Will send on Wed, Dec 2, 2026 at 9:18 AM`.

Scheduler (a second `[role="dialog"]`):

- Month header button (`December 2026`), previous/next month buttons.
- Day grid: `[role="grid"]`, `[role="gridcell"][aria-selected="true"]`, and a
  button per day with an `aria-label` such as
  `Wednesday, December 2, 2026`.
- Time: `input[type="time"]` (value `09:18`), hours/minutes/AM-PM
  `[role="spinbutton"]`, and `[role="listbox"][aria-label="Time"]` with options
  such as `9:15 AM` and `aria-selected="true"`.
- Timezone: the dialog shows `GMT+1`. The browser offset at the time was `-60`.
  There is no IANA zone name in the picker; it uses the account's zone.
- Actions: `View Scheduled Posts` and `Schedule`.

## Failures found

- **The legacy userscript targets the old editor.** `composerBox` was
  `[data-testid="tweetTextarea_0"]`, and insertion verified `innerText`. On the
  current textarea, that check is always false, and the old `beforeinput` /
  `input` fallback could append a second copy. The userscript now selects the
  live textarea, refuses a non-empty different draft, and only uses the
  browser's `insertText` command.
- **Setting `.value` is not enough.** Assigning through the
  `HTMLTextAreaElement.prototype` setter and firing `input` displayed the text
  but left React's state empty: the `Post` button stayed disabled and the
  scheduler could not submit. Real input (typing or `execCommand('insertText')`)
  is required. The adapter must verify the enabled submit button, not only the
  visible text.
- **The legacy scheduler mapping is stale.** `#SELECTOR_1..6` are not the live
  controls. `SCHEDULER_MAPPED` is now `false`, so a live run is blocked instead
  of failing after inserting text. Dry-run is unchanged.
- **Opening the scheduled-posts view while the composer is open stacks a second
  dialog.** A click aimed at the composer's `Schedule` button hit the overlay and
  silently did nothing. An adapter must close or avoid the overlay and re-check
  which dialog is on top before each action.

## Conclusion

The live composer and picker contract is verified once, including timezone
display, the selected instant, submit detection and the absence of a duplicate.
The userscript remains dry-run by default and blocks live scheduling.

## Follow-up

The extension now has a guarded live path behind an explicit per-run opt-in
(#191): dashboard -> worker -> content script, with the identity gate, the
`core/composer.js` insert/verify/guard, picker day/time selection, chip
verification and a single submit. It is covered on a DOM fixture by
`browser-smoke/publish-fixture.cjs`, including a second-attempt lock, a
foreign-draft abort and a content-script identity refusal.

That is not a live acceptance run. This note records the contract the adapter
targets; a fresh signed-in extension run is still required before the live path
is called shipped.
