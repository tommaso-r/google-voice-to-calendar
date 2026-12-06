'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const schema = require('../src/VoiceSchema');
const core = require('../src/Core');
const people = require('./fixtures/people.json');
const fixture = require('./fixtures/voice-observed.synthetic.json');
const digest = value => createHash('sha256').update(value).digest('hex');
function incoming() {
  const activity = structuredClone(fixture.items[0]);
  activity.events[0].status.eventStatus = 'SUCCEEDED';
  activity.events[0].parameters[0].value = '+12025550100';
  return activity;
}
test('observed incoming audit creates one event with contact name, exact raw duration and audit start policy', () => {
  const activity = incoming();
  const calls = schema.decode(activity);
  assert.equal(calls.length, 1);
  const event = core.event(calls[0], core.contacts(people), digest);
  assert.equal(event.summary, '↙ Entrata — Synthetic Contact');
  assert.equal(event.start.dateTime, '2026-12-01T10:00:00.000Z');
  assert.equal(event.end.dateTime, '2026-12-01T10:00:12.345Z');
  assert.match(event.description, /Durata: 12.345 s/);
  assert.match(event.description, /timestamp audit/);
  assert.equal(schema.officialSchemaVerified, false);
});
test('fallback number is present only in calendar fields; outgoing presentation is ready independently of API mapping', () => {
  const call = schema.decode(incoming())[0];
  const event = core.event(call, {}, digest);
  assert.equal(event.summary, '↙ Entrata — +12025550100');
  assert.match(event.description, /Interlocutore: \+12025550100/);
  assert.equal(core.event({ ...call, direction: 'outgoing' }, {}, digest).summary, '↗ Uscita — +12025550100');
});
test('network and provisioning records cannot become duplicate calls; status is not a missed-call classifier', () => {
  assert.deepEqual(schema.decode(fixture.items[1]), []);
  assert.deepEqual(schema.decode(fixture.items[2]), []);
  const a = incoming();
  a.events[0].status.eventStatus = 'UNKNOWN';
  assert.deepEqual(schema.decode(a), []);
  a.events[0].status.eventStatus = 'SUCCEEDED';
  a.events[0].parameters.find(p => p.name === 'PARAM_DURATION').intValue = '0';
  const calls = schema.decode(a);
  assert.equal(calls[0].direction, 'incoming');
  assert.equal(core.event(calls[0], {}, digest), null);
});
test('audit identity survives mutable duration/contact/resource details and parameter order', () => {
  const a = incoming(), b = incoming();
  b.events[0].parameters.find(p => p.name === 'PARAM_DURATION').intValue = '20000';
  b.events[0].parameters.reverse();
  b.events[0].resourceIds = ['another-resource'];
  assert.equal(schema.decode(a)[0].key, schema.decode(b)[0].key);
  b.id.uniqueQualifier = '999';
  assert.notEqual(schema.decode(a)[0].key, schema.decode(b)[0].key);
  b.id.uniqueQualifier = a.id.uniqueQualifier;
  b.id.time = '2026-12-01T11:00:00+01:00';
  assert.equal(schema.decode(a)[0].key, schema.decode(b)[0].key);
});
test('malformed recognized records fail rather than losing calls or fabricating metadata', () => {
  for (const mutate of [
    a => { delete a.id.uniqueQualifier; },
    a => { a.id.time = 'not-a-time'; },
    a => { a.events[0].parameters.find(p => p.name === 'PARAM_DURATION').intValue = '-2'; },
    a => { a.events[0].parameters = []; },
    a => { a.events[0].parameters.push({ name: 'PARAM_DURATION', intValue: '5' }); },
    a => { a.events.push(structuredClone(a.events[0])); }
  ]) {
    const a = incoming(); mutate(a);
    assert.throws(() => schema.decode(a), /INVALID_/);
  }
});
test('observed outgoing uses destination, supports positive duration and preserves zero as zero', () => {
  const a = incoming();
  a.events[0].name = 'OUTGOING_CALL_MADE';
  a.events[0].parameters.find(p => p.name === 'PARAM_DESTINATION').value = '+442079460100';
  const call = schema.decode(a)[0];
  assert.equal(call.direction, 'outgoing');
  assert.equal(call.peer, '+442079460100');
  assert.equal(core.event(call, core.contacts(people), digest).summary, '↗ Uscita — Second Contact');
  a.events[0].parameters.find(p => p.name === 'PARAM_DURATION').intValue = '0';
  const zero = schema.decode(a)[0];
  assert.equal(zero.direction, 'outgoing');
  assert.equal(zero.durationMs, 0);
  assert.equal(core.event(zero, {}, digest), null);
});
test('separate calls on the same Voice resource retain distinct event identities', () => {
  const a = incoming(), b = incoming();
  b.id.uniqueQualifier = '200';
  b.events[0].name = 'OUTGOING_CALL_MADE';
  assert.deepEqual(a.events[0].resourceIds, b.events[0].resourceIds);
  assert.notEqual(core.event(schema.decode(a)[0], {}, digest).id,
    core.event(schema.decode(b)[0], {}, digest).id);
});
