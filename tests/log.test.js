'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createLog,
  appendEntry,
  queryEntries,
  clearLog,
  serializeLog,
  parseLog,
  LEVELS,
  DEFAULT_LIMIT,
  MAX_LIMIT,
} = require('../core/log.js');

function fresh(limit) {
  const result = createLog(limit === undefined ? undefined : { limit });
  assert.equal(result.ok, true, result.reason);
  return result.log;
}

function add(log, at, extra) {
  const result = appendEntry(log, {
    at,
    type: 'action',
    level: 'info',
    message: 'did a thing',
    ...extra,
  });
  assert.equal(result.ok, true, result.reason);
  return result.log;
}

test('createLog starts empty with the documented defaults', () => {
  const result = createLog();

  assert.deepEqual(result.log, { limit: DEFAULT_LIMIT, nextSeq: 1, dropped: 0, entries: [] });
  assert.equal(Object.isFrozen(result.log), true);
  assert.equal(result.log.limit, 300);
});

test('createLog accepts a bounded custom limit', () => {
  assert.equal(createLog({ limit: 1 }).log.limit, 1);
  assert.equal(createLog({ limit: MAX_LIMIT }).log.limit, MAX_LIMIT);
  assert.equal(createLog({}).log.limit, DEFAULT_LIMIT);
});

test('createLog rejects a bad limit or hostile input', () => {
  for (const limit of [0, -1, 1.5, '300', MAX_LIMIT + 1]) {
    assert.equal(createLog({ limit }).reason, 'invalid-limit', String(limit));
  }
  assert.equal(createLog(null).ok, true);
  assert.equal(createLog('log').reason, 'invalid-input');
  assert.equal(
    createLog({
      get limit() {
        throw new Error('nope');
      },
    }).reason,
    'invalid-input'
  );
});

test('appendEntry assigns increasing sequence numbers', () => {
  let log = fresh();
  log = add(log, 100);
  log = add(log, 200, { type: 'guard', level: 'warn' });

  assert.deepEqual(
    log.entries.map((entry) => entry.seq),
    [1, 2]
  );
  assert.equal(log.nextSeq, 3);
  assert.deepEqual(
    log.entries.map((entry) => entry.at),
    [100, 200]
  );
});

test('appendEntry never mutates the input log', () => {
  const log = fresh();
  const next = add(log, 100);

  assert.deepEqual(log.entries, []);
  assert.equal(log.nextSeq, 1);
  assert.equal(next.entries.length, 1);
  assert.notEqual(next, log);
});

test('appendEntry drops the oldest entry at the limit and counts it', () => {
  let log = fresh(2);
  log = add(log, 100, { message: 'first' });
  log = add(log, 200, { message: 'second' });

  const third = appendEntry(log, {
    at: 300,
    type: 'action',
    level: 'info',
    message: 'third',
  });

  assert.equal(third.ok, true);
  assert.equal(third.dropped, 1);
  assert.deepEqual(
    third.log.entries.map((entry) => entry.message),
    ['second', 'third']
  );
  assert.equal(third.log.dropped, 1);
  assert.equal(third.log.nextSeq, 4);
  assert.equal(third.log.entries.length, 2);
});

test('appendEntry refuses a caller-supplied sequence', () => {
  const result = appendEntry(fresh(), {
    seq: 9,
    at: 100,
    type: 'action',
    level: 'info',
    message: 'nope',
  });

  assert.equal(result.reason, 'invalid-entry');
});

test('appendEntry validates the timestamp, type, level and message', () => {
  const base = { at: 100, type: 'action', level: 'info', message: 'ok' };

  for (const at of [-1, 1.5, '100', null, undefined]) {
    assert.equal(appendEntry(fresh(), { ...base, at }).reason, 'invalid-entry', String(at));
  }
  for (const type of ['', 'Action', '1action', 'a b', 'a'.repeat(33), null]) {
    assert.equal(appendEntry(fresh(), { ...base, type }).reason, 'invalid-entry', String(type));
  }
  for (const level of ['', 'warning', 'INFO', null]) {
    assert.equal(appendEntry(fresh(), { ...base, level }).reason, 'invalid-entry', String(level));
  }
  for (const message of ['', '   ', 'a'.repeat(501), null, 5]) {
    assert.equal(appendEntry(fresh(), { ...base, message }).reason, 'invalid-entry', String(message));
  }
});

test('appendEntry trims the message', () => {
  const log = add(fresh(), 100, { message: '  spaced  ' });

  assert.equal(log.entries[0].message, 'spaced');
});

test('appendEntry accepts JSON data and freezes a private copy', () => {
  const data = { post: '123', nested: [1, true, null, 'x'] };
  const log = add(fresh(), 100, { data });

  assert.deepEqual(log.entries[0].data, data);
  assert.equal(Object.isFrozen(log.entries[0].data), true);
  assert.equal(Object.isFrozen(log.entries[0].data.nested), true);

  data.post = 'changed';
  data.nested.push(2);
  assert.equal(log.entries[0].data.post, '123');
  assert.deepEqual(log.entries[0].data.nested, [1, true, null, 'x']);
});

test('appendEntry treats a missing data field as null', () => {
  assert.equal(add(fresh(), 100).entries[0].data, null);
  assert.equal(add(fresh(), 100, { data: null }).entries[0].data, null);
});

test('appendEntry rejects data that is not plain JSON', () => {
  const circular = {};
  circular.self = circular;
  const sparse = [1, , 3];
  const deep = { a: { b: { c: { d: { e: { f: 1 } } } } } };
  const wide = {};
  for (let index = 0; index < 51; index += 1) wide[`k${index}`] = index;

  for (const data of [
    () => 1,
    new Date(0),
    new Map(),
    NaN,
    Infinity,
    circular,
    sparse,
    deep,
    wide,
    'x'.repeat(5000),
  ]) {
    assert.equal(
      appendEntry(fresh(), { at: 100, type: 'action', level: 'info', message: 'x', data }).reason,
      'invalid-entry',
      String(data)
    );
  }

  // `undefined` is the same as an absent field, not invalid data.
  assert.equal(
    appendEntry(fresh(), { at: 100, type: 'action', level: 'info', message: 'x', data: undefined })
      .log.entries[0].data,
    null
  );
});

test('appendEntry fails closed on hostile input', () => {
  assert.equal(appendEntry(null, {}).reason, 'invalid-log');
  assert.equal(
    appendEntry(
      {
        get entries() {
          throw new Error('nope');
        },
      },
      {}
    ).reason,
    'invalid-log'
  );
  assert.equal(
    appendEntry(fresh(), {
      at: 100,
      type: 'action',
      level: 'info',
      get message() {
        throw new Error('nope');
      },
    }).reason,
    'invalid-entry'
  );
});

test('queryEntries returns everything in chronological order', () => {
  let log = fresh();
  log = add(log, 300, { message: 'c' });
  log = add(log, 100, { message: 'a' });
  log = add(log, 200, { message: 'b' });

  const result = queryEntries(log);

  assert.equal(result.ok, true);
  assert.deepEqual(
    result.entries.map((entry) => entry.message),
    ['c', 'a', 'b']
  );
});

test('queryEntries filters by type and level', () => {
  let log = fresh();
  log = add(log, 100, { type: 'action', level: 'info' });
  log = add(log, 200, { type: 'guard', level: 'warn' });
  log = add(log, 300, { type: 'action', level: 'error' });

  assert.equal(queryEntries(log, { type: 'action' }).entries.length, 2);
  assert.equal(queryEntries(log, { level: 'warn' }).entries.length, 1);
  assert.equal(queryEntries(log, { type: 'action', level: 'error' }).entries.length, 1);
  assert.equal(queryEntries(log, { type: 'missing' }).entries.length, 0);
});

test('queryEntries treats since as inclusive and until as exclusive', () => {
  let log = fresh();
  log = add(log, 100);
  log = add(log, 200);
  log = add(log, 300);

  assert.deepEqual(
    queryEntries(log, { since: 200 }).entries.map((entry) => entry.at),
    [200, 300]
  );
  assert.deepEqual(
    queryEntries(log, { until: 200 }).entries.map((entry) => entry.at),
    [100]
  );
  assert.deepEqual(
    queryEntries(log, { since: 200, until: 300 }).entries.map((entry) => entry.at),
    [200]
  );
  assert.deepEqual(queryEntries(log, { since: 300, until: 200 }).entries, []);
});

test('queryEntries keeps the newest N and still returns them oldest-first', () => {
  let log = fresh();
  for (const at of [100, 200, 300, 400]) log = add(log, at);

  assert.deepEqual(
    queryEntries(log, { limit: 2 }).entries.map((entry) => entry.at),
    [300, 400]
  );
});

test('queryEntries never mutates the log', () => {
  const log = add(fresh(), 100);
  const before = JSON.stringify(log);

  queryEntries(log, { type: 'action' });
  queryEntries(log, { limit: 1 });

  assert.equal(JSON.stringify(log), before);
});

test('queryEntries rejects a malformed filter', () => {
  const log = add(fresh(), 100);

  for (const filter of [
    'filter',
    [],
    { type: 'Action' },
    { level: 'warning' },
    { since: -1 },
    { until: 1.5 },
    { limit: 0 },
    { limit: 1.5 },
  ]) {
    assert.equal(queryEntries(log, filter).reason, 'invalid-filter', JSON.stringify(filter));
  }
  assert.equal(
    queryEntries(log, {
      get type() {
        throw new Error('nope');
      },
    }).reason,
    'invalid-filter'
  );
});

test('clearLog empties the entries but keeps the counters', () => {
  let log = fresh(1);
  log = add(log, 100);
  log = add(log, 200);
  const cleared = clearLog(log);

  assert.equal(cleared.ok, true);
  assert.deepEqual(cleared.log.entries, []);
  assert.equal(cleared.log.nextSeq, log.nextSeq);
  assert.equal(cleared.log.dropped, log.dropped);
  assert.equal(cleared.log.limit, 1);
  assert.equal(log.entries.length, 1);
});

test('serializeLog is deterministic and parseLog round-trips it', () => {
  let log = fresh(2);
  log = add(log, 100, { message: 'first' });
  log = add(log, 200, { type: 'guard', level: 'warn', data: { a: [1, 2] } });
  log = add(log, 300, { message: 'third' });

  const first = serializeLog(log);
  const second = serializeLog(log);

  assert.equal(first.ok, true);
  assert.equal(first.json, second.json);

  const parsed = parseLog(first.json);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.log, log);
  assert.equal(Object.isFrozen(parsed.log), true);
  assert.equal(Object.isFrozen(parsed.log.entries[0].data), true);
});

test('parseLog accepts an equivalent object and a gap in the sequence', () => {
  const parsed = parseLog({
    limit: 10,
    nextSeq: 5,
    dropped: 2,
    entries: [
      { seq: 1, at: 100, type: 'action', level: 'info', message: 'a', data: null },
      { seq: 4, at: 200, type: 'action', level: 'info', message: 'b', data: null },
    ],
  });

  assert.equal(parsed.ok, true);
  assert.equal(parsed.log.entries.length, 2);
});

test('parseLog rejects malformed JSON and an ambiguous sequence', () => {
  assert.equal(parseLog('{').reason, 'invalid-json');
  assert.equal(parseLog('null').reason, 'invalid-log');
  assert.equal(parseLog(5).reason, 'invalid-log');

  const entry = (seq) => ({ seq, at: 100, type: 'action', level: 'info', message: 'x', data: null });
  const base = { limit: 10, nextSeq: 10, dropped: 0 };

  assert.equal(parseLog({ ...base, entries: [entry(2), entry(1)] }).reason, 'invalid-log');
  assert.equal(parseLog({ ...base, entries: [entry(1), entry(1)] }).reason, 'invalid-log');
  assert.equal(parseLog({ ...base, entries: [entry(10)] }).reason, 'invalid-log');
  assert.equal(parseLog({ ...base, limit: 1, entries: [entry(1), entry(2)] }).reason, 'invalid-log');
  assert.equal(parseLog({ ...base, nextSeq: 0, entries: [] }).reason, 'invalid-log');
  assert.equal(parseLog({ ...base, dropped: -1, entries: [] }).reason, 'invalid-log');
});

test('the exported vocabularies are frozen and complete', () => {
  assert.deepEqual([...LEVELS], ['debug', 'info', 'warn', 'error']);
  assert.equal(Object.isFrozen(LEVELS), true);
  assert.equal(DEFAULT_LIMIT, 300);
  assert.equal(MAX_LIMIT, 10000);
});
