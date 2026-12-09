# Decisions needed — 2026-12-09

The like/save tool and the saved-accounts list are built and (mostly) verified
on live X. Before Post Now and the queue are wired, two decisions are needed.
Each has the option I recommend and why.

## 1. What Post Now actually posts

Your definition: the queue is harvested + shuffled + selected, and Post Now
draws from the top. A queue item needs a **caption** — what goes in the post?

**Recommend: the post's own link as the caption, with an optional caption
typed per run** (a small caption box next to Post Now; empty = link only).
Reason: your X posts are link reposts, the Library stores the link, and a
typed caption covers the cases where you want words on top; the userscript's
separate caption pool can be wired later if you want automatic rotating
captions.

## 2. Post Now timing

**Recommend: Post Now schedules the top queue item 10 minutes ahead** (X's
composer minimum safety margin) rather than posting literally now, with the
time shown in the confirmation before you click.
Reason: it uses the same verified scheduling path as Publish (the composer's
native scheduler), keeps the false-success check, and 10 minutes is still
"now" for your purposes; literal instant posting would need the composer's
Post button path verified separately.

## 3. Walk stall diagnosis (needs you at the machine, 5 minutes)

The saved-accounts walk (Harvest each) stalls on the first account on this
machine; the watchdog now reports it and keeps your data, but the root cause
is unknown. **Recommend: when you're back, we open the dashboard's DevTools
console, start a walk, and read the error together** — five minutes.
Reason: it's the last unexplained defect; everything else in Stage 1–2 is
verified.

## Already decided and shipped (no action needed)

- Harvest surface guard with an "Allow any page" escape hatch (live-verified).
- Session mode 12 × 4 = 48/day replacing the daily cap (verified in UI).
- Like/save tool with stop, pace and rails (live-verified).
- Day counter for likes (80/day default, gates runs with rails on).
- Saved accounts list with the walk + stall watchdog (list verified; walk beta).
- X limits recorded: ~50 posts/day unverified; ~1,000 stored scheduled ceiling.
