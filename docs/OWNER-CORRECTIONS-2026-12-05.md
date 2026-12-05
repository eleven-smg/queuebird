# Owner corrections — 2026-12-05

**Status:** final corrections from the repository owner, delivered on
2026-12-05. This file is the quotable record. Where anything earlier in this
repository (original brief, requirements audit, safety policy, roadmap, guides)
disagrees with a numbered item below, **the item below wins**.

**How to read each item:** the correction is stated so it can be quoted;
"Supersedes" names the earlier record it replaces; "What changes in the build"
states the consequence for the product. Nothing from the original brief is
dropped by these corrections — see item 8.

---

## 1. Platform: both mobile and PC; PC first if one must be first

**Correction:** the tool must be functional on **both mobile and PC**. If one
has to be prioritised, **PC comes first**.

**Supersedes:** the original brief's "phone first" ask
([ORIGINAL-BRIEF.md](ORIGINAL-BRIEF.md), section 1, "Platform: phone first,
then PC") and every audit row built on it (REQUIREMENTS-AUDIT.md C2 / D1).

**What changes in the build:** desktop remains the primary target, so no
platform rework is needed there — but mobile becomes a committed requirement of
the one product, not a legacy-userscript afterthought.

## 2. "Queue" has a fixed definition; Post Now draws from it

**Correction:** **"Queue" = the harvested + shuffled + selected list of posts
next to be scheduled.** **Post Now takes from the queue, not a fresh harvest,
unless the queue is empty.**

**Supersedes:** the earlier reading of Post Now as "harvest links and start
posting at that moment" (ORIGINAL-BRIEF.md, "Post Now") and any assumption that
Post Now and harvest are a single step.

**What changes in the build:** harvest → shuffle → select → queue → publish is
one pipeline. Post Now is a consumer of the queue with an empty-queue fallback
to harvest, not an independent harvester.

## 3. Unbookmark / unlike happens during harvest, not after scheduling

**Correction:** an item is unbookmarked / unliked **during the harvest**,
**immediately after each item is successfully harvested** — **not** after
posting or scheduling.

**Supersedes:** "Unbookmark items only after they successfully schedule,
trickled" (ORIGINAL-BRIEF.md, "Unbookmark after a successful schedule";
REQUIREMENTS-AUDIT.md C4 / D14) and the safety policy's "Unbookmark after
scheduling" capability row.

**What changes in the build:** the bookmark/Like cleanup step moves from the
publish loop into the harvest loop: harvest item → save to library/queue →
unbookmark/unlike that item → next item. Scheduling and posting no longer
trigger any bookmark or Like mutation.

## 4. New tool: like / bookmark-save / unbookmark from the current on-screen position

**Correction:** a new tool performs **like / bookmark-save / unbookmark
starting from the CURRENT on-screen position, for N items, with NO maximum
cap, and always a stop/interrupt button**.

**Supersedes:** the legacy like bot's cap framing (50/run, 80 hard ceiling in
the previous SAFETY-POLICY.md) as a product limit, and the audit rows that
treated the like bot as an unresolved "policy conflict".

**What changes in the build:** one position-based tool with three actions
(like a post, save it to bookmarks, unbookmark it), an N field, no ceiling on
N, and a permanently visible stop/interrupt button that halts mid-run. Pacing
stays on by default as a configurable courtesy, not a cap enforced against the
owner.

## 5. Proxy returns — for client/brand accounts only

**Correction:** a proxy is needed for **client/brand accounts only**, to keep
the account's **region from changing**. **Personal accounts do not use a
proxy.**

**Supersedes:** "we can drop the proxy feature since im not evasing detection"
(ORIGINAL-BRIEF.md, "Timezone and constraints") and REQUIREMENTS-AUDIT.md D26
("not wanted").

**What changes in the build:** per-account proxy configuration returns as a
feature, scoped to accounts flagged as client/brand; personal accounts connect
directly. The stated purpose is region stability, not stealth.

## 6. Communities: the scheduling limitation is not accepted

**Correction:** a **scheduling fix is required** for communities.
**"Cannot schedule communities" is not accepted.**

**Supersedes:** the original chat's fallback ("anytime I log in and post, that
is when it will run the community post stuff") and any document recording
community posting as manual-only or impossible to schedule.

**What changes in the build:** community collections and community posting are
in scope **with scheduling**, through whatever path X allows (native scheduler
where supported, otherwise a queued timed-publish fallback). Manual posting is
the fallback, not the spec.

## 7. DM reply bot is added to scope, scheduled last

**Correction:** a **DM reply bot** is added to the product scope. It is
**scheduled last** — after the other features.

**Supersedes:** the previous safety policy's blanket "No automated follows,
replies or mass likes" insofar as it prohibited automated DM replies for this
product.

**What changes in the build:** a DM reply bot joins the roadmap as the final
scheduled work item; nothing else is re-prioritised ahead of it. It ships with
the same controls as the other approved automations (stop control, pacing,
audit log).

## 8. No ask is dropped; former "policy conflict" features are approved

**Correction:** **no ask is dropped.** Features previously marked "policy
conflict" — including the **like bot** and **mass deletion** — are **approved
by the owner**. The repository's safety policy must be **revised to permit
them rather than silently omit them**.

**Supersedes:** every "build or drop" / "owner must re-decide" / "policy
conflict" deadlock in REQUIREMENTS-AUDIT.md, the dry-run-only prohibition on
deletion in SAFETY-POLICY.md, and the framing in ORIGINAL-BRIEF.md section 6
that the like bot and mass deletion could not be restored without blocking
approval.

**What changes in the build:** SAFETY-POLICY.md is revised on 2026-12-05 to
explicitly permit bulk/batch scheduling, the like/save/unbookmark bot with a
stop button, cleanup/deletion execution, community posting and the DM reply
bot under this owner decision. Risk text is kept as limits and controls, not
prohibitions. Every "build or drop" row in the audit resolves to **build**.

## 9. All tests must be rerun after changes

**Correction:** after any of these changes are implemented, **all tests must be
rerun** — the full suite, not a subset.

**Supersedes:** any practice of re-running only the test files touched by a
change.

**What changes in the build:** every work item derived from this file carries a
full-suite pass (`npm run verify` / full Node test run) as part of its
completion criteria, with results recorded before the item is called done.

---

## Where these corrections land in the repository

- [REQUIREMENTS-AUDIT.md](REQUIREMENTS-AUDIT.md) — affected rows in sections C
  and D re-annotated; new section F lists these nine decisions.
- [SAFETY-POLICY.md](SAFETY-POLICY.md) — revised 2026-12-05 under owner
  decision; blanket prohibitions that contradicted items 4, 6, 7 and 8
  removed; rate/safety guidance kept as limits and controls.
- [ORIGINAL-BRIEF.md](ORIGINAL-BRIEF.md) — unchanged as the historical source
  record; items 1, 3 and 5 above supersede the quoted asks inside it.

Nothing in this file changes product code by itself.
