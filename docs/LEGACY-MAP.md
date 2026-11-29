# Legacy backlog map - issue #99

The pre-rewrite backlog used P-IDs in `docs/ISSUE-QUEUE.md`. That file is frozen
as a historical record. This table is the one-time disposition of every open
legacy issue, and it is the reason attached to each closure.

Rules used here:

- **Superseded** - the behaviour is tracked in the new issue, with acceptance
  criteria and tests. The legacy panel is not patched directly.
- **Kept open** - still has unshipped work that is not covered elsewhere.
- Live X, browser and device verification is part of the new issue's acceptance,
  not a separate legacy ticket. Those checks cannot be claimed from CI.
- The new issue and the GitHub project board are the single source of truth.
  `docs/ISSUE-QUEUE.md` is not updated again.

All 16 legacy draft PRs were already closed before this triage; `gh pr list
--state open` returned no pull requests on 2026-11-29.

| Legacy | P-ID | Disposition | New home |
|---|---|---|---|
| #1 | P20 | Superseded | #91 - revision-safe writes; sync landed in #136 |
| #2 | P14 | Superseded | #90 - original resolution is core work |
| #3 | P15 | Superseded | #90 - ambiguous attribution stays unconfirmed in the core |
| #4 | P16 | Superseded | #94 - identity guard blocks an unknown account |
| #5 | P17 | Superseded | #94 - per-handle key scoping, no shared fallback |
| #6 | P18 | Superseded | #90 - malformed and duplicate records in the queue model |
| #7 | P19 | Superseded | #91 - stale results cannot overwrite newer revisions |
| #8 | P21 | Superseded | #91 - missed and reordered events; sync landed in #136 |
| #10 | P38 | Superseded | #96 - stop responsiveness in a publish run |
| #11 | P40 | Superseded | #96 - composer duplication |
| #12 | P43 | Superseded | #96 - picker timezone and selected instant |
| #13 | P45 | Superseded | #93 - in-page search form replaces the prompt |
| #14 | P46 | Superseded | #93 - in-page caption form replaces the prompt |
| #15 | P47 | Superseded | #93 - in-page settings form replaces the prompts |
| #16 | P49 | Superseded | #93 - keyboard and screen-reader acceptance |
| #17 | P51 | Superseded | #104 - unpacked extension load is the remaining check |
| #18 | P52 | Superseded | #104 - userscript install check; no credential handling |
| #19 | P58 | Superseded | #97 - selected Like cleanup with durable proof |
| #20 | P59 | Superseded | #97 - selected bookmark cleanup with durable proof |
| #21 | P60 | Superseded | #97 - verify the save before Like cleanup |
| #22 | P61 | Superseded | #97 - verify the save before bookmark cleanup |
| #23 | P62 | Superseded | #97 - dedupe survives a partial cleanup |
| #24 | P05 | Superseded | #93 - workspace navigation replaces the fixed panel |
| #25 | P06 | Superseded | #90 - harvest model and adapters |
| #26 | P07 | Superseded | #90 - harvest model and adapters |
| #27 | P08 | Superseded | #90 - queue dedupe, landed in #115 |
| #28 | P09 | Superseded | #90 - storage round-trip, landed in #112 |
| #29 | P10 | Superseded | #90 - queue ordering, landed in #115 |
| #30 | P11 | Kept open | `core/spread.js` merged in #132; userscript integration pending |
| #31 | P12 | Superseded | #90 - photo parking belongs to the harvest model |
| #32 | P13 | Superseded | #96 - photo parking in a preview plan |
| #33 | P22 | Superseded | #91 - unknown settings preserved by the store |
| #34 | P23 | Superseded | #91 - failed and pending saves |
| #35 | P24 | Superseded | #96 - legacy scheduled records |
| #36 | P26 | Superseded | #96 - future-only times and timezone |
| #37 | P27 | Superseded | #96 - multi-day caps; planner invariants in #133 |
| #38 | P28 | Superseded | #96 - invalid times rejected; landed in #128 |
| #39 | P29 | Superseded | #96 - stale photo times on rebuild |
| #40 | P30 | Superseded | #96 - revalidate after queue or settings changes |
| #41 | P31 | Superseded | #96 - conflicting plan counts |
| #42 | P32 | Superseded | #96 - expired previews |
| #43 | P33 | Superseded | #96 - parked photos in preview counts |
| #44 | P34 | Superseded | #96 - next eligible preview time |
| #45 | P35 | Superseded | #96 - preview accounting vs delivery |
| #46 | P36 | Superseded | #96 - invalidate proof after shuffling |
| #47 | P37 | Superseded | #96 - stop a preview safely |
| #48 | P39 | Superseded | #96 - late callbacks after stop |
| #49 | P41 | Superseded | #96 - preserve drafts in the composer |
| #50 | P42 | Superseded | #96 - unambiguous picker targets |
| #51 | P44 | Superseded | #93 - in-page timing form |
| #52 | P48 | Superseded | #96 - preview-only safety locks |
| #53 | P50 | Superseded | #93 - responsive layout at 360 px and 1440 px |
| #54 | P53 | Superseded | #104 - supported environments |
| #55 | P54 | Superseded | #89 - release checklist and tagged releases |
| #57 | P57 | Superseded | #90 - attribution in the core resolver |
| #58 | P66 | Superseded | #106 - port the experimental safeguards |
| #59 | P67 | Superseded | #90 - availability state machine, landed in #110 |
| #60 | P68 | Superseded | #90 - skip only confirmed-dead items |
| #61 | P69 | Superseded | #90 - recheck queued originals without data loss |
| #62 | P70 | Superseded | #97 - remove only confirmed-dead selected items |
