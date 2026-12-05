# Safety policy

> **Owner decision, 2026-12-05.** The repository owner has approved the
> following capabilities that earlier versions of this policy prohibited or
> left deadlocked: **bulk/batch scheduling**, the **like / bookmark-save /
> unbookmark bot (with a stop button)**, **cleanup/deletion execution**,
> **community posting (schedulable)**, and the **DM reply bot** (scheduled last
> in the roadmap). This policy is revised to permit them explicitly; blanket
> prohibitions that contradicted that decision are removed. The rate guidance,
> pacing defaults, confirmation steps, audit logging and risk warnings below
> are **kept** — they are the limits and controls the permitted features run
> under, not vetoes. The decision record is
> [OWNER-CORRECTIONS-2026-12-05.md](OWNER-CORRECTIONS-2026-12-05.md) (items 3,
> 4, 5, 6, 7 and 8).

Queuebird is **assistive and owner-directed**. It automates the tedious parts,
keeps a human confirmation step exactly where the controls below require one,
and puts a stop control on every automated loop.

## Permitted under the owner decision (2026-12-05)

| Capability | Status | Controls that apply |
|---|---|---|
| Bulk/batch scheduling through X's native scheduler | **Permitted** | Plan caps respected; per-run confirmation; stop control; verified-save reporting |
| Like / bookmark-save / unbookmark bot | **Permitted** | Starts from the current on-screen position, for N items, **no maximum cap**; a visible stop/interrupt button is always required; pacing default on |
| Unbookmark / unlike during harvest | **Permitted** | Happens **during harvest**, immediately after each item is successfully harvested — not after posting or scheduling |
| Cleanup / deletion execution | **Permitted** | Preview + explicit confirmation + audit log; batch pacing; stop control |
| Community posting | **Permitted, schedulable** | A scheduling fix is required — "cannot schedule communities" is not accepted; manual posting is the fallback, not the spec |
| DM reply bot | **Permitted; scheduled last** | Built after the other approved features; same stop/pacing/audit controls from day one |
| Proxy for client/brand accounts | **Permitted, scoped** | Client/brand accounts only, to keep the account region from changing; personal accounts never use a proxy |

## Capability matrix

| Capability | Mode | Guardrail |
|---|---|---|
| Harvest bookmarks / Likes / search | Automatic | Read-only on the timeline; unbookmark/unlike of each item happens during harvest, immediately after that item is successfully harvested (owner decision) |
| Resolve wrapper to original | Automatic | Network read only |
| Availability check | Automatic | Classifies, never deletes on its own |
| Build a preview plan | Automatic | Local only |
| Schedule via native picker — single and **batch** | **Permitted (owner decision 2026-12-05)** | Dry-run for the first release of a changed code path; batch runs follow the plan's caps; per-run confirmation; stop control |
| Like / bookmark-save / unbookmark bot | **Permitted (owner decision 2026-12-05)** | Current on-screen position, N items, no maximum cap; stop/interrupt button always visible; pacing default on |
| Unbookmark during harvest | **Permitted** | Immediately after each successful harvest, per item |
| Unlike / unbookmark cleanup tool | **Permitted** | Preview + confirmation + audit log |
| Delete posts | **Permitted (owner decision 2026-12-05)** | Preview + confirmation + audit log; batch pacing; stop control |
| Community posting | **Permitted, schedulable (owner decision 2026-12-05)** | Scheduling fix required; dry-run for first release of the code path |
| DM reply bot | **Planned, permitted (owner decision 2026-12-05)** | Scheduled last; stop control, pacing and audit log from day one |

## Hard rules

1. **No account creation.** Ever. Not automated, not assisted.
2. **No automated follows.** Likes, bookmark saves, unbookmarks, unlikes,
   deletion and the DM reply bot are permitted under the owner's 2026-12-05
   decision and run under the controls in this policy. Public reply and
   repost automation is not in scope.
3. **No stealth.** No fingerprint spoofing, no anti-detection. A proxy is
   permitted **only** for client/brand accounts, to keep the account region
   stable (owner decision, 2026-12-05); personal accounts connect directly.
4. **No credential storage.** The browser session is the only authentication.
5. **A new capability ships dry-run first.** Live mode is unlocked after one
   verified run and an explicit confirmation. After that, live execution is
   the normal mode for approved capabilities — dry-run is a change-management
   control, not a permanent prohibition (owner decision, 2026-12-05).
6. **Destructive actions are previewed, confirmed and logged.** No silent
   cleanup.
7. **Unknown is not dead.** An unverified item is never auto-skipped or removed.
8. **Every automated loop has a stop/interrupt control** that halts
   immediately, and reports what it completed before it stopped.

## Limits

Defaults, enforced in `core/ratelimit` (#144). These are **limits and
controls, not prohibitions**:

| Action | Default | Notes |
|---|---|---|
| Scheduled posts | 48 / day default cap | Matches the plan's daily cap; configurable |
| Likes / saves / unbookmarks | **No maximum cap** (owner decision 2026-12-05) | Polite pacing on by default (≈1.8 s spacing as the starting default); stop button mandatory |
| Cleanup / deletion | 25 / run pacing default | Larger runs — including "delete all" — are permitted after preview + confirmation; every settled action is audited |
| Harvest | No cap | Read-only, but polite pacing; unbookmark/unlike of each harvested item happens during the harvest, right after that item succeeds |

Pacing defaults are configurable downward at any time. Raising a pacing
default requires an explicit confirmation and is recorded in the audit log.
Where this policy says "no maximum cap", the owner may run the capability
without a cap; pacing still applies by default.

## Risk

These rules are limits and controls, not prohibitions: the owner has accepted
the residual risk of automation (owner decision, 2026-12-05). Automating
actions on X can still lead to rate limits, forced logouts, shadow limits or
account suspension. Queuebird cannot remove that risk; the controls above —
pacing defaults, confirmation steps, audit logs, stop buttons and a small
blast radius by default — exist to keep failures recoverable. If an account
shows limits, stop, reduce caps, and wait.

## Enforcement

- `core/ratelimit` owns counters and cooldowns and applies the pacing defaults
  above.
- `core/availability` owns the available/unavailable/unknown state machine.
- `core/cleanup` requires a verified save proof and an explicit confirmation
  before any unlike, unbookmark or delete is authorized, and emits the audit
  entries for every settled action. Execution itself is permitted (owner
  decision, 2026-12-05).
- Every automated loop exposes a stop control; a PR that adds an automated
  loop without one is rejected.
- Adapters may not bypass these modules.
- A PR that adds an automated account mutation without the controls this
  policy requires (stop control, pacing default, audit log, confirmation step
  where listed) is rejected.
