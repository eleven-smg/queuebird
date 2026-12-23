'use strict';

// Optional: run explicitly with node --test browser-smoke/accessibility.cjs.
// The default Node suite does not load Playwright or axe-core.
//
// This is the recorded check for the #93 acceptance criteria that can be
// automated: axe-core finds no critical or serious WCAG 2 A/AA violations, the
// layout holds at 360 px and 1440 px, every workspace is reachable by keyboard
// from the rail, and no native dialog helper is left in the dashboard code.
// It loads the generated extension dashboard from file://, so no extension
// runtime or network is involved.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let chromium = null;
let axePath = null;
try {
  ({ chromium } = require('playwright'));
} catch (_) {
  // The suite is optional; the default `npm test` never loads this file.
}
try {
  axePath = require.resolve('axe-core/axe.min.js');
} catch (_) {
  // axe-core is optional too; without it the audit test skips.
}

const skip = chromium === null
  ? 'Playwright is not installed; see docs/TESTING.md'
  : false;

const root = path.resolve(__dirname, '..');
const dashboard = path.join(root, 'extension', 'dashboard', 'index.html');
const hrefs = [
  '#accounts',
  '#sources',
  '#library',
  '#plan',
  '#publish',
  '#communities',
  '#dm',
  '#analytics',
  '#cleanup',
  '#settings',
];

async function openDashboard(browser, width) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto(pathToFileURL(dashboard).href);
  return { context, page, errors };
}

test('axe-core finds no critical or serious WCAG A/AA violations', { skip: skip || (axePath === null ? 'axe-core is not installed' : false) }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [360, 1440]) {
      const { context, page } = await openDashboard(browser, width);
      try {
        await page.addScriptTag({ path: axePath });

        // Every workspace is audited while it is the visible one, so a hidden
        // panel cannot hide a violation from the audit.
        const targets = [{ label: 'landing', selector: null }].concat(
          hrefs.map((href) => ({ label: href, selector: href }))
        );
        for (const target of targets) {
          if (target.selector) {
            await page.locator(`[data-workspace-link][href="${target.selector}"]`).click();
            await page.waitForFunction(
              (href) => document.querySelector(href).classList.contains('is-active'),
              target.selector,
              { timeout: 10000 }
            );
          }
          const violations = await page.evaluate(async () => {
            const result = await window.axe.run(document, {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] },
            });
            return result.violations.map((violation) => ({
              id: violation.id,
              impact: violation.impact,
              help: violation.help,
              nodes: violation.nodes.map((node) => node.target.join(' ')),
            }));
          });

          const blocking = violations.filter(
            (violation) => violation.impact === 'critical' || violation.impact === 'serious'
          );
          assert.deepEqual(
            blocking,
            [],
            `${width}px ${target.label}: ${JSON.stringify(blocking)}`
          );
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});

test('the layout holds at 360 px and 1440 px without horizontal overflow', { skip }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [360, 1440]) {
      const { context, page, errors } = await openDashboard(browser, width);
      try {
        const metrics = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          innerWidth: window.innerWidth,
        }));
        assert.ok(
          metrics.scrollWidth <= metrics.innerWidth + 1,
          `${width}px overflows: ${JSON.stringify(metrics)}`
        );
        assert.deepEqual(errors, [], `${width}px`);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});

test('the rail reaches all ten workspaces without scrolling the page', { skip }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [360, 1440]) {
      const { context, page } = await openDashboard(browser, width);
      try {
        const links = page.locator('[data-workspace-link]');
        assert.equal(await links.count(), hrefs.length);

        const box = await page.locator('.rail').boundingBox();
        assert.ok(box !== null);
        assert.ok(box.y >= 0 && box.y + box.height <= 900, `${width}px rail is off-screen`);

        for (const href of hrefs) {
          await page.locator(`[data-workspace-link][href="${href}"]`).click();
          assert.equal(await page.locator(href).isVisible(), true, `${href} at ${width}px`);
          assert.equal(
            await page.locator(`[data-workspace-link][href="${href}"]`).getAttribute('aria-current'),
            'page'
          );
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
});

test('keyboard-only navigation reaches every workspace and does not trap focus', { skip }, async () => {
  const browser = await chromium.launch({ headless: true });
  const { context, page } = await openDashboard(browser, 360);
  try {
    const seen = [];
    await page.locator('body').click({ position: { x: 1, y: 1 } });
    for (let i = 0; i < 80; i += 1) {
      await page.keyboard.press('Tab');
      const focused = await page.evaluate(() => {
        const active = document.activeElement;
        return {
          tag: active ? active.tagName : null,
          href: active && active.getAttribute ? active.getAttribute('href') : null,
        };
      });
      if (focused.tag === 'A' && focused.href && hrefs.includes(focused.href)) {
        seen.push(focused.href);
      }
      if (hrefs.every((href) => seen.includes(href))) break;
    }

    assert.deepEqual([...new Set(seen)].sort(), [...hrefs].sort());

    // Enter on a rail link moves focus to the workspace heading.
    const plan = page.locator('[data-workspace-link][href="#plan"]');
    await plan.focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#plan').isVisible(), true);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'plan-heading');
  } finally {
    await context.close();
    await browser.close();
  }
});

test('the dashboard sources contain no prompt, alert or confirm', { skip }, async () => {
  const files = [
    path.join(root, 'extension', 'dashboard', 'live.js'),
    path.join(root, 'extension', 'dashboard', 'shell.js'),
    path.join(root, 'extension', 'src', 'content.js'),
    path.join(root, 'extension', 'src', 'launcher.js'),
  ];

  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    assert.equal(/\b(?:window\.)?(?:prompt|alert|confirm)\s*\(/.test(source), false, file);
  }
});
