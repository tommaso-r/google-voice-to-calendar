'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
function runtime() {
  const data = new Map(), requests = [], sleeps = [], logs = [];
  let released = 0, triggerCount = 0;
  const context = {
    Date: class extends Date { static now() { return Date.parse('2026-12-06T12:00:00Z'); } },
    console: { log: value => logs.push(value) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => data.get(k),
      setProperty: (k, v) => data.set(k, v) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => released++ }) },
    ScriptApp: { getOAuthToken: () => 'synthetic-token', getProjectTriggers: () => [],
      newTrigger: () => { triggerCount++; throw new Error('test trigger'); } },
    Utilities: { sleep: ms => sleeps.push(ms) },
    UrlFetchApp: { fetch: (url, options) => {
      requests.push({ url, options });
      return { getResponseCode: () => 200, getContentText: () => '{}', getAllHeaders: () => ({}) };
    } }
  };
  vm.createContext(context);
  for (const file of ['Core', 'VoiceSchema', 'Code', 'Diagnostics']) {
    vm.runInContext(fs.readFileSync('src/' + file + '.js', 'utf8'), context);
  }
  return { context, data, requests, sleeps, logs, released: () => released, triggers: () => triggerCount };
}
function reply(status, body = {}, headers = {}) {
  return { getResponseCode: () => status, getContentText: () => JSON.stringify(body),
    getAllHeaders: () => headers };
}
test('setup, sync and backfill gate before side effects; uninstall remains available', () => {
  const r = runtime();
  for (const name of ['setup', 'sync', 'backfill']) assert.throws(() => r.context[name](), /VOICE_SCHEMA_UNVERIFIED/);
  assert.equal(r.requests.length, 0);
  assert.equal(r.triggers(), 0);
  assert.equal(r.data.size, 0);
  assert.equal(r.context.uninstall().calendarPreserved, true);
  assert.equal(r.released(), 1);
});
test('diagnostic dry run paginates reports only, filters user and logs counts only', () => {
  const r = runtime();
  r.context.CONFIG = { ...r.context.CONFIG, user: 'synthetic@example.test' };
  const responses = [reply(200, { nextPageToken: 'next', items: [{
    events: [{ name: '+12025550100', parameters: [{ value: '+12025550100' }] }]
  }] }), reply(200)];
  r.context.UrlFetchApp.fetch = (url, options) => {
    r.requests.push({ url, options }); return responses.shift();
  };
  const result = r.context.diagnosticDryRun();
  assert.equal(result.activities, 1);
  assert.equal(result.calendarWrites, 0);
  assert.equal(r.requests.length, 2);
  assert.match(r.requests[0].url, /users\/synthetic%40example.test\/applications\/voice/);
  assert.match(r.requests[1].url, /pageToken=next/);
  assert.ok(r.requests.every(q => q.options.method === 'get'));
  assert.ok(!r.logs.join('').includes('12025550100'));
  assert.equal(r.data.size, 0);
});
test('retry 429 and rate-limit 403; honor Retry-After; redact terminal payload', () => {
  const r = runtime();
  const responses = [reply(429, {}, { 'Retry-After': '2' }),
    reply(403, { error: { errors: [{ reason: 'rateLimitExceeded' }] } }), reply(200, { ok: true })];
  r.context.UrlFetchApp.fetch = () => responses.shift();
  assert.equal(r.context.api_('https://people.googleapis.com/v1/people/me/connections', 'get').ok, true);
  assert.equal(r.sleeps.length, 2);
  assert.ok(r.sleeps[0] >= 2000);
  r.context.UrlFetchApp.fetch = () => reply(403, { error: { message: '+12025550100' } });
  assert.throws(() => r.context.api_('https://admin.googleapis.com/test', 'get'), /^Error: API_HTTP_403$/);
  assert.throws(() => r.context.api_('https://example.test', 'get'), /INVALID_API_HOST/);
});
test('bounded retries and network exceptions never expose sensitive messages', () => {
  const r = runtime(); let attempts = 0;
  r.context.UrlFetchApp.fetch = () => { attempts++; throw new Error('+12025550100'); };
  assert.throws(() => r.context.api_('https://admin.googleapis.com/test', 'get'), /^Error: API_NETWORK$/);
  assert.equal(attempts, 5);
  assert.equal(r.logs.length, 0);
});
test('lost insert response recovered through conflict; foreign event protected', () => {
  const r = runtime(); const requests = [];
  const event = { id: 'a123', summary: 'Voice incoming', extendedProperties: {
    private: { source: 'google-voice-to-calendar' } } };
  const responses = [reply(404), reply(409), reply(200, event), reply(200)];
  r.context.UrlFetchApp.fetch = (url, options) => { requests.push(options); return responses.shift(); };
  r.context.upsert_('calendar', event);
  assert.deepEqual(requests.map(q => q.method), ['get', 'post', 'get', 'patch']);
  r.context.UrlFetchApp.fetch = () => reply(200, {});
  assert.throws(() => r.context.upsert_('calendar', event), /EVENT_COLLISION/);
});
test('failure retains cursor, lock released; successful overlapping run commits captured end', () => {
  const r = runtime();
  // Test-only injection; there is no user-accessible schema bypass in the source.
  r.context.VoiceSchema.requireVerified = () => {};
  r.data.set('cursor', '2026-12-05T00:00:00Z');
  r.context.run_ = () => { throw new Error('sensitive raw error +12025550100'); };
  assert.throws(() => r.context.sync(), /^Error: SYNC_FAILED$/);
  assert.equal(r.data.get('cursor'), '2026-12-05T00:00:00Z');
  assert.equal(r.released(), 1);
  let window;
  r.context.run_ = w => { window = w; return { written: 1 }; };
  assert.equal(r.context.sync().written, 1);
  assert.equal(window.start, '2026-12-02T00:00:00.000Z');
  assert.equal(r.data.get('cursor'), window.end);
});
test('busy lock prevents work; uninstall removes only own sync triggers', () => {
  const r = runtime(); let removed = [];
  r.context.ScriptApp.getProjectTriggers = () => [
    { getHandlerFunction: () => 'sync' }, { getHandlerFunction: () => 'other' }
  ];
  r.context.ScriptApp.deleteTrigger = trigger => removed.push(trigger.getHandlerFunction());
  r.context.uninstall();
  assert.deepEqual(removed, ['sync']);
  r.context.LockService.getScriptLock = () => ({ tryLock: () => false });
  assert.equal(r.context.diagnosticDryRun().busy, true);
});
test('installer reuses calendar and replaces only sync triggers at configured interval', () => {
  const r = runtime(); const actions = [];
  r.context.VoiceSchema.requireVerified = () => {};
  r.context.ScriptApp.getProjectTriggers = () => [{ getHandlerFunction: () => 'sync' },
    { getHandlerFunction: () => 'other' }];
  r.context.ScriptApp.deleteTrigger = trigger => actions.push('delete:' + trigger.getHandlerFunction());
  r.context.ScriptApp.newTrigger = name => ({ timeBased: () => ({ everyMinutes: minutes => ({
    create: () => actions.push(name + ':' + minutes)
  }) }) });
  r.context.UrlFetchApp.fetch = (url, options) => {
    r.requests.push({ url, options }); return reply(200, { id: 'app-created-calendar' });
  };
  r.context.setup();
  r.context.setup();
  assert.equal(r.requests.length, 1);
  assert.equal(r.data.get('calendarId'), 'app-created-calendar');
  assert.deepEqual(actions, ['sync:5', 'delete:sync', 'sync:5', 'delete:sync']);
});
test('backfill never advances cursor and refuses future timestamps', () => {
  const r = runtime();
  r.context.VoiceSchema.requireVerified = () => {};
  r.data.set('cursor', '2026-12-05T00:00:00Z');
  r.context.run_ = () => ({ written: 2 });
  assert.equal(r.context.backfill('2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z').written, 2);
  assert.equal(r.data.get('cursor'), '2026-12-05T00:00:00Z');
  assert.throws(() => r.context.backfill('2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z'), /INVALID_RANGE/);
});
test('request budget stops retries without sleeping beyond deadline', () => {
  const r = runtime();
  r.context.requestDeadline_ = r.context.Date.now() + 1000;
  r.context.UrlFetchApp.fetch = () => reply(503);
  assert.throws(() => r.context.api_('https://admin.googleapis.com/test', 'get'), /RUN_BUDGET_EXCEEDED/);
  assert.equal(r.sleeps.length, 0);
});
test('standalone probe reports safe Google error details without the schema gate', () => {
  const r = runtime();
  r.context.UrlFetchApp.fetch = (url, options) => {
    r.requests.push({ url, options });
    return reply(403, { error: { status: 'PERMISSION_DENIED',
      message: 'sensitive +12025550100 synthetic@example.test synthetic-token',
      errors: [{ reason: 'accessNotConfigured', message: '+12025550100' }], details: [{
        '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'SERVICE_DISABLED',
        metadata: { consumer: 'secret-project', service: 'private' }
      }] } });
  };
  const result = r.context.diagnosticVoiceAccess();
  assert.equal(result.httpStatus, 403);
  assert.equal(result.status, 'API_ERROR');
  assert.equal(result.apiStatus, 'PERMISSION_DENIED');
  assert.deepEqual(Array.from(result.reasons), ['accessNotConfigured', 'SERVICE_DISABLED']);
  assert.match(result.hint, /Admin SDK API/);
  assert.equal(r.requests.length, 1);
  assert.match(r.requests[0].url, /applications\/voice\?maxResults=1/);
  for (const secret of ['12025550100', 'example.test', 'synthetic-token', 'secret-project']) {
    assert.ok(!r.logs.join('').includes(secret));
  }
  assert.equal(r.triggers(), 0);
  assert.equal(r.data.size, 0);
});
test('probe recognizes reviewed messages but suppresses arbitrary codes and text', () => {
  const r = runtime();
  const result = r.context.voiceAccessResult_(403, JSON.stringify({ error: {
    status: '+12025550100', message: 'Access denied. You are not authorized to read activity records.',
    errors: [{ reason: '+12025550100' }, { reason: 'insufficientPermissions' }]
  } }));
  assert.equal(result.apiStatus, 'UNKNOWN');
  assert.equal(result.unrecognizedReasonCount, 1);
  assert.equal(result.message, 'Access denied. You are not authorized to read activity records.');
  assert.match(result.hint, /reauthorize/);
  assert.ok(!JSON.stringify(result).includes('12025550100'));
});
test('probe success logs first-page counts only, and network failures remain sanitized', () => {
  const r = runtime();
  r.context.UrlFetchApp.fetch = () => reply(200, { items: [{ events: [{ name: '+12025550100' }] }],
    nextPageToken: 'secret-page-token' });
  const result = r.context.diagnosticVoiceAccess();
  assert.equal(result.firstPageOnly, true);
  assert.equal(result.activitiesOnPage, 1);
  assert.equal(result.eventsOnPage, 1);
  assert.equal(result.hasMorePages, true);
  assert.ok(!r.logs.join('').includes('12025550100'));
  assert.ok(!r.logs.join('').includes('secret-page-token'));
  r.context.UrlFetchApp.fetch = () => { throw new Error('secret-token'); };
  assert.equal(r.context.diagnosticVoiceAccess().status, 'REQUEST_NOT_COMPLETED');
  assert.ok(!r.logs.join('').includes('secret-token'));
  assert.match(r.context.voiceAccessResult_(403, '<html>secret-token</html>').hint, /non-JSON/);
});
test('schema probe captures nested observed shapes and formats without personal values', () => {
  const r = runtime(); let calls = 0;
  // Arbitrary synthetic labels exercise inspection; these are not a Voice schema fixture.
  const pages = [reply(200, { nextPageToken: 'secret-token', items: [{
    id: { time: '2026-12-01T10:00:00Z' }, actor: { email: 'synthetic@example.test' },
    events: [{ type: 'SYNTHETIC_TYPE', name: 'SYNTHETIC_EVENT', parameters: [
      { name: 'SYNTHETIC_DURATION', intValue: '12345' },
      { name: 'SYNTHETIC_PHONE', value: '+12025550100' },
      { name: 'SYNTHETIC_GROUP', messageValue: { parameter: [{ name: 'SYNTHETIC_CHILD', boolValue: true }] } },
      { name: 'SYNTHETIC_CATEGORY', value: 'INCOMING' }
    ] }]
  }] }), reply(200, { items: [] })];
  r.context.UrlFetchApp.fetch = (url, options) => {
    calls++; r.requests.push({ url, options }); return pages.shift();
  };
  const result = r.context.diagnosticVoiceSchema();
  assert.equal(result.windowFullyRead, true);
  assert.equal(result.pages, 2);
  assert.equal(result.activities, 1);
  assert.equal(calls, 2);
  assert.match(r.requests[1].url, /pageToken=secret-token/);
  const logs = r.logs.join('\n');
  for (const secret of ['12025550100', 'synthetic@example.test', 'secret-token', '2026-12-01', '12345']) {
    assert.ok(!logs.includes(secret));
  }
  for (const shape of ['SYNTHETIC_EVENT', 'SYNTHETIC_DURATION', 'SYNTHETIC_CHILD', 'rfc3339', 'integer-string', 'INCOMING']) {
    assert.ok(logs.includes(shape));
  }
  assert.equal(r.data.size, 0);
  assert.equal(r.triggers(), 0);
});
test('schema probe reports 403 details and bounded, partial or repeated pages honestly', () => {
  const r = runtime();
  r.context.UrlFetchApp.fetch = () => reply(403, { error: { errors: [{ reason: 'accessNotConfigured' }] } });
  const denied = r.context.diagnosticVoiceSchema();
  assert.equal(denied.windowFullyRead, false);
  assert.equal(denied.accessError.reasons[0], 'accessNotConfigured');
  assert.equal(denied.observedFieldPaths, 0);
  r.context.SCHEMA_PROBE = { days: 7, maxPages: 1, pageSize: 100 };
  r.context.UrlFetchApp.fetch = () => reply(200, { nextPageToken: 'loop' });
  assert.equal(r.context.diagnosticVoiceSchema().windowFullyRead, false);
  r.context.SCHEMA_PROBE = { days: 7, maxPages: 3, pageSize: 100 };
  assert.equal(r.context.diagnosticVoiceSchema().status, 'REPEATED_PAGE_TOKEN');
});
test('schema probe redacts suspicious labels and caps hostile response depth', () => {
  const r = runtime();
  let nested = {};
  for (let i = 0; i < 30; i++) nested = { child: nested };
  r.context.UrlFetchApp.fetch = () => reply(200, { events: [{ name: '+12025550100', type: 'synthetic@example.test' }], nested });
  const result = r.context.diagnosticVoiceSchema();
  assert.equal(result.truncated, true);
  assert.ok(result.redactedLabels >= 2);
  assert.ok(!r.logs.join('').includes('12025550100'));
  assert.ok(!r.logs.join('').includes('synthetic@example.test'));
});
test('observed-shape samples retain only audit times and selected raw integers, with run-local aliases', () => {
  const r = runtime();
  const fixture = require('./fixtures/voice-observed.synthetic.json');
  r.context.UrlFetchApp.fetch = () => reply(200, fixture);
  const summary = r.context.diagnosticVoiceSchema();
  assert.equal(summary.sampleCount, 2);
  const samples = r.logs.map(line => JSON.parse(line)).filter(row => row.kind === 'voice-schema-sample');
  assert.equal(samples[0].eventName, 'INCOMING_CALL_RECEIVED');
  assert.equal(samples[0].auditTime, '2026-12-01T10:00:00Z');
  assert.equal(samples[0].durationRaw, '12345');
  assert.equal(samples[0].ringDurationRaw, '6789');
  assert.equal(samples[0].durationUnits, 'unverified');
  assert.equal(samples[0].sourceRef, samples[1].sourceRef);
  assert.equal(samples[0].resourceRefs[0], samples[1].resourceRefs[0]);
  assert.notEqual(samples[0].activityRef, samples[1].activityRef);
  assert.equal(samples[0].sourceFormat, 'digits-without-plus');
  assert.equal(samples[1].sourceFormat, 'plus-and-digits');
  for (const secret of ['12025550100', '12025550101', 'synthetic-resource', 'synthetic-customer', 'synthetic@example.test']) {
    assert.ok(!r.logs.join('').includes(secret));
  }
  const bounded = runtime();
  bounded.context.SCHEMA_PROBE = { days: 7, maxPages: 1, pageSize: 100, maxSamples: 1 };
  bounded.context.UrlFetchApp.fetch = () => reply(200, fixture);
  assert.equal(bounded.context.diagnosticVoiceSchema().samplesOmitted, 1);
});
