# Queuebird guided tour

`onboarding.html` is a self-contained, static walkthrough of the extension
dashboard. Open it in any browser — no server, build step or extension install
is needed:

```
docs/tour/onboarding.html
```

It has 13 steps, one per workspace or surface, with a screenshot, a short
explanation, and numbered boxes over the exact controls. Use **Back / Next**,
click a step in the list at the top, or press the left and right arrow keys.
`Home` returns to the first step and `End` jumps to the last.

## Where the screenshots come from

All 13 images in `img/` were captured from the packaged extension **v0.18.2**
running in Chrome 158 on 2026-12-02, with a local demo profile (`@alice`) and
the X composer fixture served at `https://x.com/home`. Nothing in these
screenshots posted to X.

`img/rects.json` records the measured position of each highlighted element as a
percentage of its image, so the numbered boxes scale with the page. The pin
data (number, box, label, text, and optional badge placement) lives inline in
`onboarding.html`.

## What the tour is not

- It is not part of the shipped extension and does not change the dashboard.
- It is not a substitute for the [feature guide](../FEATURE-GUIDE.md).
- It does not prove live X behaviour. The packaged end-to-end run behind the
  screenshots is recorded in
  [PACKAGED-E2E-2026-12-02.md](../PACKAGED-E2E-2026-12-02.md).

## Adding or changing a step

1. Capture the workspace at 1440 px wide with the extension loaded.
2. Add the image under `img/` and its element boxes to `rects.json`.
3. Add a `STEPS` entry in `onboarding.html` with `img`, `kicker`, `title`,
   `lead`, `pins`, `caption` and optional `note`.
4. Each pin is `[number, left%, top%, width%, height%, label, text, placement?]`.
   `placement` is `below`, `left` or `in` when the default badge above the box
   would cover something.
5. Open the page and check every badge at 1440 px and at a narrow width.
