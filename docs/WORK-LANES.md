# Parallel work lanes

Queuebird is developed in parallel by the maintainer and several AI sessions.
This file keeps them from colliding. Lanes are **coordination, not permission**:
anyone can claim any `status: ready` issue.

## Rules

1. **One issue per lane at a time.** Finish or release before taking another.
2. **Claim before starting.** Comment `/claim` on the issue. A maintainer adds
   `status: claimed`. No draft PR within 7 days releases the claim.
3. **New files only.** Create `core/<module>.js` and `tests/<module>.test.js`.
   Do not edit `src/x-bulk-scheduler.user.js` unless the issue says
   “integration”. The maintainer integrates.
4. **Branch from `main`.** Use `feat/<issue>-<slug>`, `fix/...`, `docs/...`.
5. **Open a draft PR after the first commit.** Link it on the issue so the other
   lanes can see the files you own.
6. **Rebase before ready.** Do not force-push after review starts.
7. **If two lanes need the same file, stop.** Split the module first or ask the
   maintainer to sequence them.
8. **Every PR:** `npm run verify` green, one maintainer approval, squash merge.

## Current lanes

| Lane | Who | Issue | Branch | Files owned | State |
|---|---|---|---|---|---|
| **O** | OpenCode (this session) | #96 selector refresh from live X | `feat/96-selectors` | `core/`, `tests/`, `docs/` | active |
| **T** | Terminal OpenCode, DeepSeek free | - (idle) | - | `core/`, `tests/` | idle |
| **B** | Browser AI | — (idle) | — | `core/`, `tests/` | idle |
| **X** | External contributors | #106 group | per issue | per issue | open |

Lane O owns integration and review. It does not take a second code module while
reviewing. Lanes T and B are deliberately disjoint: availability and URL parsing
share no file.

## Handoff prompt — terminal lane

Paste this into the terminal session, or run it with `opencode run`:

```
You are contributing to Queuebird at https://github.com/eleven-smg/queuebird.

Read first:
- CONTRIBUTING.md
- core/README.md
- docs/FEATURE-INVENTORY.md (sections 4 and 11)
- docs/SAFETY-POLICY.md

Lane T is idle. No task is claimed.

Candidates for the next terminal brief:
- #93: build one dashboard workspace against the merged `core/` modules
- #97: wire `core/cleanup.js` into a dry-run preview in the adapter
- #91 phase 3b: wire `core/sync.js` and the userscript storage adapter into the shipped script (needs a browser check)

The maintainer pastes the chosen brief here before the lane starts.
```

## Handoff prompt — browser lane

Send the issue link plus this brief. The browser AI may not have repository
access, so ask for complete file contents, not a diff against unseen code.

```
Lane B is idle. No task is claimed.

Candidates for the next browser brief:
- #93: verify the integrated dashboard visually and with keyboard-only navigation
- #104: exercise the MV3 extension page once the scaffold exists
- #58 follow-up: check the URL parser against public examples in the browser, read-only

The maintainer pastes the chosen brief here before the lane starts.
```

## Handoff prompt — external contributor

Point them at the issue and `CONTRIBUTING.md`. Do not send a private brief. The
issue body, acceptance criteria and templates are enough. If they need a
starting point, suggest #89 or #91 phase 3.

## Rate-limit strategy

- **Lane O** is the coordinator and integrator. It avoids long code generation
  and spends its budget on review, integration and unblocking.
- **Lane T** runs one pure module at a time in its own worktree. It can run
  tests locally and iterate without using the hosted session.
- **Lane B** produces one self-contained patch at a time. It does not need the
  repo or a test run; Lane O validates.
- **Lane X** takes independent issues. No lane duplicates a `status: claimed`
  issue.

## Merge order

1. Pure module + tests (Lane T or B).
2. Maintainer review and squash merge.
3. Integration PR by Lane O, only if the module must ship in the userscript.
4. Update `docs/FEATURE-INVENTORY.md` in the same integration PR.

## Claim log

Keep this table current. Add a row when an issue is claimed; remove it when the
PR merges or the claim is released.

| Issue | Lane | Claimed | Branch / PR | Notes |
|---|---|---|---|---|
| #97 | O | 2026-11-30 | `feat/97-cleanup-preview` | Cleanup workspace dry-run preview from core/cleanup.js; merged 7accbfd (#166), execution still open |
| #93 | O | 2026-11-30 | `feat/93-workspaces` | Plan workspace preview and Settings diagnostics; merged 9fb56c1/f4371dd, Sources and Library still need harvest |
| #93 | O | 2026-11-30 | `feat/93-audit` | Local activity log via core/log.js, Settings viewer and clear, value-free log summary in diagnostics |
| #93 | O | 2026-11-30 | `feat/93-backup` | Settings backup export and all-or-nothing-validated restore |
| #96 | O | 2026-12-01 | `feat/96-selectors` | Refresh core/selectors.js from a read-only live X probe |
| #95 | O | 2026-11-30 | `feat/95-checkoff` | Manual warm-up check-off through core/warmup.js recordAction; merged 19de11a (#169) |
| #95 | O | 2026-11-30 | `feat/95-guardrails` | Guardrails panel: policy, breaker and checkAction preview |
| #94 | O | 2026-11-30 | `feat/94-profile-settings` | Accounts profile settings editor (zone/limits) and all-or-nothing import of a pasted export |
| #94 | O | 2026-11-30 | `feat/94-identity` | Publish identity check against the active profile through core/profiles.js |
