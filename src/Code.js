/* MIT License. Copyright (c) 2026 Yacon. */
'use strict';

var requestDeadline_ = Infinity;

function setup() {
  VoiceSchema.requireSupported();
  return withLock_(function () {
    config_();
    const p = PropertiesService.getScriptProperties();
    if (!p.getProperty('calendarId')) {
      const calendar = api_('https://www.googleapis.com/calendar/v3/calendars', 'post', {
        summary: CONFIG.calendarName, timeZone: CONFIG.calendarTimeZone
      });
      p.setProperty('calendarId', calendar.id);
    } else {
      const url = 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(p.getProperty('calendarId'));
      const calendar = api_(url, 'get');
      if (calendar.summary !== CONFIG.calendarName) api_(url, 'patch', { summary: CONFIG.calendarName });
    }
    // Create first: if creation fails, preserve the existing trigger.
    const old = ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'sync');
    ScriptApp.newTrigger('sync').timeBased().everyMinutes(CONFIG.triggerMinutes).create();
    old.forEach(t => ScriptApp.deleteTrigger(t));
    const result = { installed: true, triggerMinutes: CONFIG.triggerMinutes,
      schemaMode: VoiceSchema.mode, officialSchemaVerified: false };
    console.log(JSON.stringify(result));
    return result;
  });
}

function sync() {
  VoiceSchema.requireSupported();
  return withLock_(function () {
    config_();
    const p = PropertiesService.getScriptProperties();
    const now = Date.now();
    const cursor = p.getProperty('cursor');
    const start = cursor ? Date.parse(cursor) - CONFIG.overlapHours * 3600000 :
      now - CONFIG.initialDays * VoiceCore.DAY;
    if (!Number.isFinite(start)) throw new Error('INVALID_CURSOR');
    const window = VoiceCore.range(new Date(Math.max(start, now - 179 * VoiceCore.DAY)).toISOString(),
      new Date(now).toISOString(), now);
    const result = run_(window, false);
    // No advancement after partial failure, timeout or any incomplete pagination.
    p.setProperty('cursor', window.end);
    console.log(JSON.stringify(result));
    return result;
  });
}

function backfill(start, end) {
  VoiceSchema.requireSupported();
  return withLock_(function () {
    config_();
    const window = VoiceCore.range(start || CONFIG.backfillStart, end || CONFIG.backfillEnd, Date.now());
    const result = run_(window, false); // Never move the incremental cursor.
    console.log(JSON.stringify(result));
    return result;
  });
}

function diagnosticDryRun() {
  return withLock_(function () {
    config_();
    const now = Date.now();
    const window = VoiceCore.range(new Date(now - CONFIG.initialDays * VoiceCore.DAY).toISOString(),
      new Date(now).toISOString(), now);
    const result = run_(window, true);
    console.log(JSON.stringify(result));
    return result;
  });
}

function uninstall() {
  return withLock_(function () {
    ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'sync')
      .forEach(t => ScriptApp.deleteTrigger(t));
    // Keep calendarId and cursor for safe reinstall; never delete user calendar data.
    return { triggersRemoved: true, calendarPreserved: true };
  });
}

function config_() {
  try { new Intl.DateTimeFormat('en', { timeZone: CONFIG.calendarTimeZone }); }
  catch (ignored) { throw new Error('INVALID_CALENDAR_TIMEZONE'); }
  if (!['all'].includes(CONFIG.user) && !/^[^\s/@]+@[^\s/@]+$/.test(CONFIG.user)) {
    throw new Error('INVALID_USER');
  }
  if (!Number.isFinite(CONFIG.minimumDurationMinutes) || CONFIG.minimumDurationMinutes < 0 ||
      !Number.isSafeInteger(CONFIG.minimumDurationMinutes * 60000) ||
      ![1, 5, 10, 15, 30].includes(CONFIG.triggerMinutes) ||
      !Number.isFinite(CONFIG.overlapHours) || CONFIG.overlapHours <= 0 || CONFIG.overlapHours > 4296 ||
      !Number.isFinite(CONFIG.initialDays) || CONFIG.initialDays <= 0 || CONFIG.initialDays > 179) {
    throw new Error('INVALID_CONFIG');
  }
}

function withLock_(action) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return { busy: true };
  requestDeadline_ = Date.now() + 240000;
  try { return action(); }
  catch (error) {
    // Do not propagate Google payloads or Apps Script service exceptions.
    const message = error && error.message || '';
    const safe = /^(VOICE_SCHEMA_UNVERIFIED|INVALID_[A-Z_]+|API_HTTP_\d+|API_NETWORK|RUN_BUDGET_EXCEEDED|REPEATED_PAGE_TOKEN|SETUP_REQUIRED|EVENT_COLLISION|EVENT_DELETED)/.exec(message);
    throw new Error(safe ? safe[0] : 'SYNC_FAILED');
  } finally { requestDeadline_ = Infinity; lock.releaseLock(); }
}

function deadline_() {
  const end = Date.now() + 240000; // Leave headroom under Apps Script's execution limit.
  return function () { if (Date.now() >= end) throw new Error('RUN_BUDGET_EXCEEDED'); };
}

function reports_(window, token) {
  return api_('https://admin.googleapis.com/admin/reports/v1/activity/users/' +
    encodeURIComponent(CONFIG.user) + '/applications/voice', 'get', null, {
    startTime: window.start, endTime: window.end, maxResults: 1000, pageToken: token
  });
}

function run_(window, dry) {
  const check = deadline_();
  const p = PropertiesService.getScriptProperties();
  const calendarId = p.getProperty('calendarId');
  if (!dry && !calendarId) throw new Error('SETUP_REQUIRED');
  const contactPages = [];
  VoiceCore.pages(token => api_('https://people.googleapis.com/v1/people/me/connections', 'get', null, {
    personFields: 'names,phoneNumbers', pageSize: 1000, pageToken: token,
    sources: 'READ_SOURCE_TYPE_CONTACT'
  }), page => contactPages.push(page), check);
  const result = VoiceCore.run({
    check, names: VoiceCore.contacts(contactPages), minimumDurationMs: CONFIG.minimumDurationMinutes * 60000,
    reports: reports_, decode: activity => VoiceSchema.decode(activity),
    digest: key => Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key,
      Utilities.Charset.UTF_8).map(b => ('0' + ((b + 256) % 256).toString(16)).slice(-2)).join(''),
    upsert: event => upsert_(calendarId, event)
  }, window, dry);
  result.dryRun = dry;
  result.calendarWrites = result.written;
  result.schemaMode = VoiceSchema.mode;
  result.officialSchemaVerified = false;
  result.minimumDurationMinutes = CONFIG.minimumDurationMinutes;
  return result;
}

function upsert_(calendarId, event) {
  const base = 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(calendarId) + '/events';
  const url = base + '/' + event.id;
  let existing;
  try { existing = api_(url, 'get'); }
  catch (error) { if (error.message !== 'API_HTTP_404') throw error; }
  if (!existing) {
    try { api_(base, 'post', event, { sendUpdates: 'none' }); return 'created'; }
    catch (error) { if (error.message !== 'API_HTTP_409') throw error; }
    // Includes retry after an insert committed but its response was lost.
    existing = api_(url, 'get');
  }
  if (existing.status === 'cancelled') throw new Error('EVENT_DELETED');
  if (!existing.extendedProperties || !existing.extendedProperties.private ||
      existing.extendedProperties.private.source !== 'google-voice-to-calendar') throw new Error('EVENT_COLLISION');
  const same = ['summary', 'description', 'visibility', 'transparency'].every(key => existing[key] === event[key]) &&
    existing.start && existing.end && Date.parse(existing.start.dateTime) === Date.parse(event.start.dateTime) &&
    Date.parse(existing.end.dateTime) === Date.parse(event.end.dateTime) &&
    existing.reminders && existing.reminders.useDefault === false &&
    !(existing.reminders.overrides || []).length;
  if (same) return 'unchanged';
  const body = Object.assign({}, event);
  delete body.id;
  api_(url, 'patch', body, { sendUpdates: 'none' });
  return 'updated';
}

function api_(url, method, body, query) {
  if (!/^https:\/\/(admin|people|www)\.googleapis\.com\//.test(url)) throw new Error('INVALID_API_HOST');
  const params = Object.keys(query || {}).filter(k => query[k] !== undefined)
    .map(k => encodeURIComponent(k) + '=' + encodeURIComponent(query[k])).join('&');
  if (params) url += '?' + params;
  for (let attempt = 0; attempt < 5; attempt++) {
    if (Date.now() >= requestDeadline_) throw new Error('RUN_BUDGET_EXCEEDED');
    let response;
    try {
      response = UrlFetchApp.fetch(url, {
        method, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
        contentType: 'application/json', payload: body ? JSON.stringify(body) : undefined,
        muteHttpExceptions: true, followRedirects: false
      });
    } catch (error) {
      if (attempt === 4) throw new Error('API_NETWORK');
    }
    if (response) {
      const status = response.getResponseCode();
      if (status >= 200 && status < 300) {
        const text = response.getContentText();
        return text ? JSON.parse(text) : {};
      }
      let reason;
      try { reason = JSON.parse(response.getContentText()).error.errors[0].reason; } catch (ignored) { /* sanitized */ }
      const retry = status === 429 || status >= 500 || (status === 403 &&
        ['rateLimitExceeded', 'userRateLimitExceeded'].includes(reason));
      if (!retry || attempt === 4) throw new Error('API_HTTP_' + status);
    }
    const headers = response ? response.getAllHeaders() : {};
    const retryAfter = Number(headers['Retry-After'] || headers['retry-after']);
    const delay = Math.max(1000 * Math.pow(2, attempt) + Math.floor(Math.random() * 500),
      Number.isFinite(retryAfter) ? retryAfter * 1000 : 0);
    if (delay > 30000 || Date.now() + delay >= requestDeadline_) throw new Error('RUN_BUDGET_EXCEEDED');
    Utilities.sleep(delay);
  }
}
