'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createSelectorSet,
  probeSelectors,
  describeSelectors,
  DEFAULT_SELECTORS,
  REQUIRED,
  GROUPS,
  SELECTOR_VERSION,
} = require('../core/selectors.js');

function fresh(input) {
  const result = createSelectorSet(input);
  assert.equal(result.ok, true, `${result.reason} ${result.path || ''}`);
  return result.set;
}

/** A root whose querySelector matches only the given selectors. */
function rootMatching(selectors, calls) {
  const allowed = new Set(selectors);
  return {
    querySelector(selector) {
      if (calls) calls.push({ selector, self: this });
      return allowed.has(selector) ? { node: selector } : null;
    },
  };
}

function allSelectors(set) {
  const list = [];
  for (const group of GROUPS) {
    for (const name of Object.keys(set.groups[group])) {
      list.push(set.groups[group][name]);
    }
  }
  return list;
}

test('the defaults are deep-frozen and complete', () => {
  assert.deepEqual([...GROUPS], ['harvest', 'composer', 'picker', 'account', 'cleanup', 'dm']);
  assert.equal(Object.isFrozen(DEFAULT_SELECTORS), true);
  for (const group of GROUPS) {
    assert.equal(Object.isFrozen(DEFAULT_SELECTORS[group]), true, group);
    assert.ok(Object.keys(DEFAULT_SELECTORS[group]).length > 0, group);
    for (const name of Object.keys(DEFAULT_SELECTORS[group])) {
      assert.equal(typeof DEFAULT_SELECTORS[group][name], 'string');
      assert.ok(DEFAULT_SELECTORS[group][name].trim().length > 0);
    }
  }
});

test('the required list points at real selectors and is frozen', () => {
  assert.equal(Object.isFrozen(REQUIRED), true);
  for (const path of REQUIRED) {
    const [group, name] = path.split('.');
    assert.ok(GROUPS.includes(group), path);
    assert.equal(typeof DEFAULT_SELECTORS[group][name], 'string', path);
  }
});

test('createSelectorSet returns the defaults and the shipped version', () => {
  const set = fresh();

  assert.equal(set.version, SELECTOR_VERSION);
  assert.deepEqual(set.groups, DEFAULT_SELECTORS);
  assert.equal(Object.isFrozen(set), true);
  assert.equal(Object.isFrozen(set.groups.harvest), true);
});

test('createSelectorSet accepts a partial leaf override', () => {
  const set = fresh({ overrides: { harvest: { article: 'main article' } } });

  assert.equal(set.groups.harvest.article, 'main article');
  assert.equal(set.groups.harvest.tweetText, DEFAULT_SELECTORS.harvest.tweetText);
  assert.equal(set.groups.composer.composerBox, DEFAULT_SELECTORS.composer.composerBox);
});

test('createSelectorSet accepts a whole group and a custom version', () => {
  const set = fresh({
    version: '2026-12-01.2',
    overrides: {
      picker: {
        dialog: '#dialog',
        monthTrigger: '#month',
        previousMonth: '#prev',
        nextMonth: '#next',
        day: '#day',
        timeInput: '#time',
        timeList: '#list',
        timeOption: '#option',
        confirm: '#confirm',
      },
    },
  });

  assert.equal(set.version, '2026-12-01.2');
  assert.deepEqual(set.groups.picker, {
    dialog: '#dialog',
    monthTrigger: '#month',
    previousMonth: '#prev',
    nextMonth: '#next',
    day: '#day',
    timeInput: '#time',
    timeList: '#list',
    timeOption: '#option',
    confirm: '#confirm',
  });
});

test('createSelectorSet trims overrides', () => {
  const set = fresh({ overrides: { harvest: { article: '  article  ' } } });

  assert.equal(set.groups.harvest.article, 'article');
});

test('createSelectorSet rejects an unknown group or name with a path', () => {
  const group = createSelectorSet({ overrides: { nope: { article: 'a' } } });
  assert.equal(group.reason, 'unknown-selector');
  assert.equal(group.path, 'nope');
  assert.equal(group.set, null);

  const name = createSelectorSet({ overrides: { harvest: { nope: 'a' } } });
  assert.equal(name.reason, 'unknown-selector');
  assert.equal(name.path, 'harvest.nope');
});

test('createSelectorSet rejects an invalid selector value with a path', () => {
  for (const value of ['', '   ', 5, null, true, 'a'.repeat(301), 'a\u0000b']) {
    const result = createSelectorSet({ overrides: { composer: { tweetButton: value } } });
    assert.equal(result.reason, 'invalid-selector', String(value));
    assert.equal(result.path, 'composer.tweetButton');
  }
});

test('createSelectorSet rejects a bad version', () => {
  for (const version of ['', '  ', 5, null, 'a'.repeat(41), 'a\u0001b']) {
    assert.equal(createSelectorSet({ version }).reason, 'invalid-version', String(version));
  }
});

test('createSelectorSet fails closed on hostile input', () => {
  assert.equal(createSelectorSet('set').reason, 'invalid-input');
  assert.equal(createSelectorSet([]).reason, 'invalid-input');
  assert.equal(
    createSelectorSet({
      get overrides() {
        throw new Error('nope');
      },
    }).reason,
    'invalid-input'
  );
  assert.equal(
    createSelectorSet({
      overrides: {
        get harvest() {
          throw new Error('nope');
        },
      },
    }).reason,
    'invalid-overrides'
  );
  assert.equal(
    createSelectorSet({
      overrides: {
        harvest: {
          get article() {
            throw new Error('nope');
          },
        },
      },
    }).reason,
    'invalid-overrides'
  );
});

test('a failed override applies nothing', () => {
  const result = createSelectorSet({
    overrides: { harvest: { article: 'changed', tweetText: '' } },
  });

  assert.equal(result.ok, false);
  assert.equal(result.set, null);
  assert.equal(DEFAULT_SELECTORS.harvest.article, 'article');
});

test('the defaults carry the 2026-12-01 live X probe', () => {
  // X dropped most data-testid attributes; these values were probed on a
  // signed-in home timeline and the schedule dialog on 2026-12-01.
  assert.equal(DEFAULT_SELECTORS.harvest.article, 'article');
  assert.equal(DEFAULT_SELECTORS.harvest.tweetText, 'div[lang][dir="auto"]');
  assert.equal(DEFAULT_SELECTORS.composer.scheduleButton, 'button[aria-label="Schedule post"], [data-testid="scheduleOption"]');
  assert.equal(DEFAULT_SELECTORS.picker.timeInput, '[role="dialog"] input[type="time"]');
  assert.equal(DEFAULT_SELECTORS.picker.timeOption, '[role="dialog"] [role="listbox"][aria-label="Time"] [role="option"]');
  assert.equal(DEFAULT_SELECTORS.account.profileLink, 'a[aria-label="Profile"], [data-testid="AppTabBar_Profile_Link"]');
  assert.equal(DEFAULT_SELECTORS.account.accountSwitcher, 'button[aria-label="Account menu"], [data-testid="SideNav_AccountSwitcher_Button"]');
  assert.equal(DEFAULT_SELECTORS.account.menu, '[role="menu"]');
  assert.equal(DEFAULT_SELECTORS.account.addAccount, 'a[role="menuitem"][href*="mode=login"]');
  assert.equal(DEFAULT_SELECTORS.account.logOut, 'a[role="menuitem"][href="/logout"]');
  assert.equal(DEFAULT_SELECTORS.composer.replyBox, 'textarea[aria-label="Post your reply"], [contenteditable="true"][role="textbox"]');
  assert.equal(DEFAULT_SELECTORS.cleanup.bookmarkButton, 'button[aria-label$="bookmark" i], [data-testid="bookmark"]');
  assert.equal(DEFAULT_SELECTORS.cleanup.likeButton, 'button[aria-label$=". Like" i], [data-testid="like"]');
  assert.equal(
    DEFAULT_SELECTORS.cleanup.unlikeButton,
    'button[aria-label$=". Liked" i], button[aria-label$=". Unlike" i], [data-testid="unlike"]'
  );
  assert.equal(SELECTOR_VERSION, '2026-12-22.1');
});

test('the dm group is unprobed, never required, and never blocks other probes', () => {
  // The DM page has never been live-probed; its selectors are placeholders
  // the live DM check must confirm or replace. They must not be REQUIRED,
  // so a harvest/composer/cleanup probe on a non-DM page stays green even
  // though no dm selector matches there.
  assert.ok(GROUPS.includes('dm'));
  const dmLeaves = Object.keys(DEFAULT_SELECTORS.dm);
  assert.ok(dmLeaves.length > 0);
  for (const name of dmLeaves) {
    assert.equal(typeof DEFAULT_SELECTORS.dm[name], 'string', name);
    assert.ok(!REQUIRED.includes('dm.' + name), 'dm.' + name + ' must not be required');
  }
  const set = fresh();
  // A root that matches every selector EXCEPT the dm group: the probe must
  // stay green (no required selector missing) while still reporting the dm
  // selectors as missing, proving they are optional placeholders.
  const nonDm = [];
  for (const group of GROUPS) {
    if (group === 'dm') continue;
    for (const name of Object.keys(set.groups[group])) nonDm.push(set.groups[group][name]);
  }
  const result = probeSelectors(rootMatching(nonDm, null), set);
  assert.equal(result.ok, true);
  assert.deepEqual(result.requiredMissing, []);
  assert.ok(
    result.missing.every((m) => m.group === 'dm'),
    'only dm selectors should be missing'
  );
  assert.ok(result.missing.length > 0, 'dm selectors should be reported missing');
});

test('probeSelectors reports a fully matched page', () => {
  const set = fresh();
  const calls = [];
  const result = probeSelectors(rootMatching(allSelectors(set), calls), set);

  assert.equal(result.ok, true);
  assert.equal(result.presenceOnly, true);
  assert.equal(result.version, SELECTOR_VERSION);
  assert.equal(result.reason, 'ok');
  assert.equal(result.checked, calls.length);
  assert.equal(result.found, result.checked);
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.requiredMissing, []);
  assert.deepEqual(result.errors, []);
});

test('probeSelectors calls querySelector with the set and binds the root', () => {
  const set = fresh();
  const calls = [];
  const root = rootMatching(allSelectors(set), calls);

  probeSelectors(root, set);

  assert.equal(calls.length, allSelectors(set).length);
  for (const call of calls) {
    assert.equal(call.self, root);
  }
  assert.deepEqual(
    calls.map((call) => call.selector),
    allSelectors(set)
  );
});

test('probeSelectors fails when a required selector is missing', () => {
  const set = fresh();
  const all = allSelectors(set).filter((selector) => selector !== set.groups.harvest.article);
  const result = probeSelectors(rootMatching(all), set);

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'missing-required');
  assert.equal(result.found, result.checked - 1);
  assert.deepEqual(
    result.requiredMissing.map((entry) => `${entry.group}.${entry.name}`),
    ['harvest.article']
  );
  assert.equal(result.missing.length, 1);
});

test('probeSelectors allows optional selectors to be missing', () => {
  const set = fresh();
  const optional = Object.entries(set.groups).flatMap(([group, leaves]) =>
    Object.entries(leaves)
      .filter(([name]) => !REQUIRED.includes(`${group}.${name}`))
      .map(([, selector]) => selector)
  );
  const all = allSelectors(set).filter((selector) => !optional.includes(selector));
  const result = probeSelectors(rootMatching(all), set);

  assert.equal(result.ok, true);
  assert.deepEqual(result.requiredMissing, []);
  assert.equal(result.missing.length, optional.length);
});

test('probeSelectors records a throwing lookup instead of throwing', () => {
  const set = fresh();
  const root = {
    querySelector(selector) {
      if (selector === set.groups.composer.tweetButton) throw new Error('bad selector');
      return { node: selector };
    },
  };

  const result = probeSelectors(root, set);

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'probe-error');
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].group, 'composer');
  assert.equal(result.errors[0].name, 'tweetButton');
  assert.deepEqual(
    result.requiredMissing.map((entry) => `${entry.group}.${entry.name}`),
    ['composer.tweetButton']
  );
});

test('probeSelectors fails closed without a usable root', () => {
  const set = fresh();

  for (const root of [null, undefined, {}, 'root', 5, { querySelector: 'nope' }]) {
    const result = probeSelectors(root, set);
    assert.equal(result.ok, false, String(root));
    assert.equal(result.reason, 'invalid-root');
  }

  assert.equal(
    probeSelectors(
      {
        get querySelector() {
          throw new Error('nope');
        },
      },
      set
    ).reason,
    'invalid-root'
  );
});

test('probeSelectors rejects a malformed set', () => {
  for (const set of [null, {}, { version: SELECTOR_VERSION }, { groups: {} }]) {
    const result = probeSelectors(rootMatching([]), set);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'invalid-set');
    assert.equal(result.presenceOnly, true);
  }
});

test('probeSelectors never mutates the set', () => {
  const set = fresh();
  const before = JSON.stringify(set);

  probeSelectors(rootMatching(allSelectors(set)), set);

  assert.equal(JSON.stringify(set), before);
});

test('describeSelectors lists every selector with its required flag', () => {
  const set = fresh();
  const result = describeSelectors(set);

  assert.equal(result.ok, true);
  assert.equal(result.version, SELECTOR_VERSION);
  assert.equal(result.entries.length, allSelectors(set).length);
  assert.deepEqual(
    result.entries.filter((entry) => entry.required).map((entry) => `${entry.group}.${entry.name}`),
    [...REQUIRED]
  );
  for (const entry of result.entries) {
    assert.equal(typeof entry.selector, 'string');
  }
});

test('describeSelectors rejects a malformed set', () => {
  assert.equal(describeSelectors(null).reason, 'invalid-set');
  assert.equal(describeSelectors({ groups: {} }).reason, 'invalid-set');
});
