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
- The schedule chip is a `button[data-slot="xds-button"]` inside the form whose
  **text** starts with `Will send on` (for example
  `Will send on Wed, Dec 2, 2026 at 9:18 AM`). It carries no `aria-label`.

Scheduler (a second `[role="dialog"]`):

- Month header button (`December 2026`), previous/next month buttons.
- Day grid: `[role="grid"]`, `[role="gridcell"][aria-selected="true"]`, and a
  button per day with an `aria-label` such as
  `Wednesday, December 2, 2026`. Days beyond the booking window are `disabled`.
- Time: `input[type="time"]` (value `09:18`), plus
  `[role="listbox"][aria-label="Time"]` with `[role="option"]` entries in
  **15-minute steps** (`12:00 AM`, `12:15 AM`, ...). The list also contains the
  currently selected odd value (for example `1:02 PM`) when one is set.
- Timezone: the dialog shows `GMT+1`. The browser offset at the time was `-60`.
  There is no IANA zone name in the picker; it uses the account's zone.
- Actions: `View Scheduled Posts`, `Clear` (removes the chip) and the primary
  button (`Schedule`, or `Update` when editing an existing chip).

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

## Adapter probe — 2026-12-01, later

A read-only DOM probe in the same signed-in session (no submit) found three
contract details the first run had recorded wrongly or not at all:

1. **The chip has no `aria-label`.** It is a plain button whose text starts with
   `Will send on`; the adapter now matches on the visible text and ignores
   hidden nodes. Matching only on `aria-label` made a correct chip read as
   `chip-not-found`.
2. **The time picker ignores a synthetic value change.** Writing `input.value`
   through the prototype setter and firing `input`/`change` moved the DOM value
   (`09:18` read back) but the confirmed chip kept the old time. The working
   path is to open the listbox and click the matching `[role="option"]`. After
   that click the input node may be replaced, so a cached reference can read
   stale; re-querying showed `09:15`.
3. **The picker only offers 15-minute steps.** A request for `09:18` cannot be
   selected. The adapter now rounds to the nearest quarter hour
   (`09:18 -> 09:15`, `16:38 -> 16:45`), selects that option, and verifies the
   chip against the *rounded* value. The response reports `appliedAt` and
   `roundedByMs` so the dashboard can say which slot was actually used.

Verified live without submitting, then cleared with the picker's `Clear` button
and emptied the editor:

- `09:18` on Thu, Dec 3, 2026 -> chip `Will send on Thu, Dec 3, 2026 at 9:15 AM`
- `16:38` on Fri, Dec 4, 2026 -> chip `Will send on Fri, Dec 4, 2026 at 4:45 PM`

Final composer state after both probes: no chip, empty editor, submit text
`Post`. Nothing was scheduled or posted.

The fixture (`browser-smoke/publish-fixture.cjs`) now models the real picker: it
keeps its own time state, ignores a synthetic `value` write, and exposes only
quarter-hour options with the chip as button text.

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
