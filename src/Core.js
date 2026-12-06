/* MIT License. Copyright (c) 2026 Yacon. */
'use strict';

// Internal call contract only: never an assertion about Voice API parameters.
var VoiceCore = (() => {
  const DAY = 86400000;
  function fail(code) { throw new Error(code); }
  function phone(value) {
    // Do not guess country codes or match suffixes; require international format.
    if (typeof value !== 'string' || !/^\+[\d ()-]+$/.test(value)) return '';
    const normalized = value.replace(/[ ()-]/g, '');
    return /^\+[1-9]\d{6,14}$/.test(normalized) ? normalized : '';
  }
  function contacts(pages) {
    const names = Object.create(null);
    pages.forEach(page => (page.connections || []).forEach(person => {
      const name = (person.names || []).find(n => n.displayName);
      if (!name) return;
      (person.phoneNumbers || []).forEach(number => {
        const key = phone(number.canonicalForm || number.value);
        if (key) names[key] = names[key] && names[key] !== name.displayName ? 'Contact' : name.displayName;
      });
    }));
    return names;
  }
  function event(call, names, digest) {
    if (!call || typeof call.key !== 'string' || !call.key ||
        !['incoming', 'outgoing', 'missed'].includes(call.direction) ||
        !Number.isSafeInteger(call.startMs) || !Number.isSafeInteger(call.durationMs) ||
        call.durationMs < 0 || !Number.isSafeInteger(call.startMs + call.durationMs)) fail('INVALID_CALL');
    if (call.direction === 'missed' && call.durationMs !== 0) fail('INVALID_MISSED_DURATION');
    // Calendar requires a strictly later end; do not fabricate one for missed calls.
    if (call.durationMs === 0) return null;
    const id = 'a' + digest(call.key);
    return {
      id,
      summary: 'Voice ' + call.direction + ' — ' + (names[phone(call.peer)] || 'Unknown contact'),
      description: 'Synchronized Google Workspace Voice call.',
      start: { dateTime: new Date(call.startMs).toISOString() },
      end: { dateTime: new Date(call.startMs + call.durationMs).toISOString() },
      visibility: 'private', transparency: 'transparent',
      reminders: { useDefault: false },
      extendedProperties: { private: { source: 'google-voice-to-calendar', version: '1' } }
    };
  }
  function pages(fetchPage, visit, check) {
    let token;
    const seen = new Set();
    do {
      check();
      const page = fetchPage(token);
      visit(page);
      token = page.nextPageToken;
      if (token && seen.has(token)) fail('REPEATED_PAGE_TOKEN');
      if (token) seen.add(token);
    } while (token);
  }
  function range(start, end, now) {
    const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
    if (!iso.test(start) || !iso.test(end)) fail('INVALID_RANGE_ISO_TIMEZONE');
    const a = Date.parse(start), b = Date.parse(end);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a >= b || b > now ||
        a < now - 180 * DAY) fail('INVALID_RANGE_MAX_180_DAYS');
    return { start: new Date(a).toISOString(), end: new Date(b).toISOString() };
  }
  function run(env, window, dry) {
    const stats = { activities: 0, calls: 0, written: 0, zeroDurationSkipped: 0 };
    pages(token => env.reports(window, token), page => {
      (page.items || []).forEach(activity => {
        env.check();
        stats.activities++;
        env.decode(activity).forEach(call => {
          stats.calls++;
          const resource = event(call, env.names, env.digest);
          if (!resource) { stats.zeroDurationSkipped++; return; }
          if (!dry) { env.upsert(resource); stats.written++; }
        });
      });
    }, env.check);
    return stats;
  }
  return { DAY, phone, contacts, event, pages, range, run };
})();
if (typeof module !== 'undefined') module.exports = VoiceCore;
