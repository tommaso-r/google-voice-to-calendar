'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const core = require('../src/Core');
const schema = require('../src/VoiceSchema');
const people = require('./fixtures/people.json');
const reports = require('./fixtures/reports.json');
const digest = key => createHash('sha256').update(key).digest('hex');
const call = (overrides = {}) => ({ key: 'internal-call-1', direction: 'incoming',
  startMs: Date.parse('2026-12-01T10:00:00Z'), durationMs: 12500,
  peer: '+12025550100', ...overrides });

test('v0.1 ignores non-call envelopes without inventing fields', () => {
  assert.equal(schema.officialSchemaVerified, false);
  assert.deepEqual(schema.decode(reports[1].items[0]), []);
});
test('timestamps and milliseconds preserved; stable Calendar ID; no phone leakage', () => {
  const resource = core.event(call(), core.contacts(people), digest);
  assert.equal(resource.start.dateTime, '2026-12-01T10:00:00.000Z');
  assert.equal(resource.end.dateTime, '2026-12-01T10:00:12.500Z');
  assert.match(resource.id, /^[a-v0-9]{65}$/);
  assert.equal(resource.id, core.event(call({ direction: 'outgoing' }), {}, digest).id);
  assert.match(resource.summary, /Synthetic Contact/);
  assert.ok(!JSON.stringify(resource).includes('12025550100'));
});
test('incoming and outgoing supported internally; missed/zero duration not fabricated', () => {
  assert.match(core.event(call({ direction: 'outgoing' }), {}, digest).summary, /Uscita/);
  assert.equal(core.event(call({ direction: 'missed', durationMs: 0 }), {}, digest), null);
  assert.equal(core.event(call({ durationMs: 0 }), {}, digest), null);
  assert.throws(() => core.event(call({ durationMs: -1 }), {}, digest), /INVALID_CALL/);
  assert.throws(() => core.event(call({ direction: 'missed' }), {}, digest), /INVALID_MISSED/);
  assert.throws(() => core.event(call({ direction: 'unknown' }), {}, digest), /INVALID_CALL/);
});
test('contacts paginate and require exact international numbers, ambiguity is generic', () => {
  const names = core.contacts(people);
  assert.equal(names['+442079460100'], 'Second Contact');
  assert.equal(core.phone('2025550100'), '');
  assert.equal(core.phone('+1 (202) 555-0100'), '+12025550100');
  assert.equal(core.contacts([...people, { connections: [{ names: [{ displayName: 'Other' }],
    phoneNumbers: [{ value: '+12025550100' }] }] }])['+12025550100'], 'Contact');
});
test('pagination includes empty pages and rejects loops', () => {
  const tokens = [], visited = [];
  core.pages(token => { tokens.push(token); return reports[tokens.length - 1]; },
    page => visited.push(page), () => {});
  assert.deepEqual(tokens, [undefined, 'synthetic-page-2']);
  assert.equal(visited.length, 2);
  assert.throws(() => core.pages(() => ({ nextPageToken: 'loop' }), () => {}, () => {}), /REPEATED/);
});
test('run counts zero durations, dry run writes nothing, duplicate runs reuse IDs', () => {
  const stored = new Map();
  const env = { names: {}, digest, check() {}, reports: () => reports[1],
    decode: () => [call(), call({ direction: 'missed', durationMs: 0 })],
    upsert: resource => stored.set(resource.id, resource) };
  assert.equal(core.run(env, {}, true).written, 0);
  assert.equal(stored.size, 0);
  assert.equal(core.run(env, {}, false).zeroDurationSkipped, 1);
  core.run(env, {}, false);
  assert.equal(stored.size, 1);
});
test('range enforces retention, order and future bounds', () => {
  const now = Date.parse('2026-12-06T00:00:00Z');
  assert.equal(core.range('2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z', now).start, '2026-12-01T00:00:00.000Z');
  for (const [a, b] of [['bad', 'bad'], ['2020-01-01T00:00:00Z', '2026-12-01T00:00:00Z'],
    ['2026-12-02', '2026-12-01'], ['2026-12-01', '2027-01-01']]) {
    assert.throws(() => core.range(a, b, now), /INVALID_RANGE/);
  }
});
test('minimum duration excludes shorter calls and includes exactly five minutes', () => {
  const resources = [];
  const env = { names: {}, digest, check() {}, minimumDurationMs: 300000,
    reports: () => reports[1],
    decode: () => [0, 299999, 300000, 300001].map((durationMs, index) => call({ key: 'threshold-' + index, durationMs })),
    upsert: resource => { resources.push(resource); return 'created'; } };
  const stats = core.run(env, {}, false);
  assert.equal(stats.calls, 4);
  assert.equal(stats.zeroDurationSkipped, 1);
  assert.equal(stats.belowMinimumSkipped, 1);
  assert.equal(stats.created, 2);
  assert.equal(resources.length, 2);
  assert.equal(Date.parse(resources[0].end.dateTime) - Date.parse(resources[0].start.dateTime), 300000);
});
