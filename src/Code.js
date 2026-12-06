/* MIT License. Copyright (c) 2026 Yacon. */
'use strict';

// Edit these settings in the Apps Script editor. Never paste credentials here.
var CONFIG = Object.freeze({
  user: 'all',
  calendarName: 'Google Voice calls',
  triggerMinutes: 5,
  overlapHours: 72,
  initialDays: 7,
  backfillStart: '', // Explicit ISO timestamp, e.g. 2026-12-01T00:00:00Z
  backfillEnd: ''
});

var requestDeadline_ = Infinity;

function setup() {
  VoiceSchema.requireVerified(); // Must precede calendar creation and trigger installation.
  return withLock_(function () {
    config_();
    const p = PropertiesService.getScriptProperties();
    if (!p.getProperty('calendarId')) {
      const calendar = api_('https://www.googleapis.com/calendar/v3/calendars', 'post', {
        summary: CONFIG.calendarName, timeZone: 'UTC'
      });
      p.setProperty('calendarId', calendar.id);
    }
    // Create first: if creation fails, preserve the existing trigger.
    const old = ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'sync');
    ScriptApp.newTrigger('sync').timeBased().everyMinutes(CONFIG.triggerMinutes).create();
    old.forEach(t => ScriptApp.deleteTrigger(t));
    return { installed: true };
  });
}

function sync() {
  VoiceSchema.requireVerified();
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
    return result;
  });
}

function backfill(start, end) {
  VoiceSchema.requireVerified();
  return withLock_(function () {
    config_();
    const window = VoiceCore.range(start || CONFIG.backfillStart, end || CONFIG.backfillEnd, Date.now());
    return run_(window, false); // Never move the incremental cursor.
  });
}

function diagnosticDryRun() {
  return withLock_(function () {
    config_();
    const now = Date.now();
    const window = VoiceCore.range(new Date(now - CONFIG.initialDays * VoiceCore.DAY).toISOString(),
      new Date(now).toISOString(), now);
    if (VoiceSchema.verified) return run_(window, true);
    const check = deadline_();
    const result = { schemaVerified: false, calendarWrites: 0, activities: 0, events: 0,
      status: 'VOICE_SCHEMA_UNVERIFIED' };
    // Counts only. Never return event/parameter names, values, phone numbers or raw errors.
    VoiceCore.pages(token => reports_(window, token), page => {
      (page.items || []).forEach(a => {
        result.activities++;
        result.events += (a.events || []).length;
      });
    }, check);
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
  if (!['all'].includes(CONFIG.user) && !/^[^\s/@]+@[^\s/@]+$/.test(CONFIG.user)) {
    throw new Error('INVALID_USER');
  }
  if (![1, 5, 10, 15, 30].includes(CONFIG.triggerMinutes) ||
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
  return VoiceCore.run({
    check, names: VoiceCore.contacts(contactPages),
    reports: reports_, decode: activity => VoiceSchema.decode(activity),
    digest: key => Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key,
      Utilities.Charset.UTF_8).map(b => ('0' + ((b + 256) % 256).toString(16)).slice(-2)).join(''),
    upsert: event => upsert_(calendarId, event)
  }, window, dry);
}

function upsert_(calendarId, event) {
  const base = 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(calendarId) + '/events';
  const url = base + '/' + event.id;
  let existing;
  try { existing = api_(url, 'get'); }
  catch (error) { if (error.message !== 'API_HTTP_404') throw error; }
  if (!existing) {
    try { api_(base, 'post', event, { sendUpdates: 'none' }); return; }
    catch (error) { if (error.message !== 'API_HTTP_409') throw error; }
    // Includes retry after an insert committed but its response was lost.
    existing = api_(url, 'get');
  }
  if (existing.status === 'cancelled') throw new Error('EVENT_DELETED');
  if (!existing.extendedProperties || !existing.extendedProperties.private ||
      existing.extendedProperties.private.source !== 'google-voice-to-calendar') throw new Error('EVENT_COLLISION');
  const body = Object.assign({}, event);
  delete body.id;
  api_(url, 'patch', body, { sendUpdates: 'none' });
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
