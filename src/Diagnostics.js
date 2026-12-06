/* MIT License. Copyright (c) 2026 Yacon. */
'use strict';

// Standalone read-only access probe: no schema gate, calendar, cursor or trigger.
// Fetch one page only. Never log the response body or arbitrary error messages.
function diagnosticVoiceAccess() {
  const user = typeof CONFIG !== 'undefined' ? CONFIG.user : 'all';
  const now = Date.now();
  const url = 'https://admin.googleapis.com/admin/reports/v1/activity/users/' +
    encodeURIComponent(user) + '/applications/voice?maxResults=1&startTime=' +
    encodeURIComponent(new Date(now - 7 * 86400000).toISOString()) + '&endTime=' +
    encodeURIComponent(new Date(now).toISOString());
  let response;
  try {
    response = UrlFetchApp.fetch(url, {
      method: 'get', headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true, followRedirects: false
    });
  } catch (ignored) {
    const result = { status: 'REQUEST_NOT_COMPLETED', calendarWrites: 0,
      hint: 'Check the external_request scope, authorization and network access. No HTTP response was received.' };
    console.log(JSON.stringify(result));
    return result;
  }
  const result = voiceAccessResult_(response.getResponseCode(), response.getContentText());
  console.log(JSON.stringify(result));
  return result;
}

function voiceAccessResult_(status, text) {
  const result = { status: status >= 200 && status < 300 ? 'OK' : 'API_ERROR',
    httpStatus: status, calendarWrites: 0 };
  let body;
  try { body = JSON.parse(text); } catch (ignored) {
    result.hint = 'Google returned a non-JSON response. The body was not logged.';
    return result;
  }
  if (result.status === 'OK') {
    result.firstPageOnly = true;
    result.activitiesOnPage = Array.isArray(body.items) ? body.items.length : 0;
    result.eventsOnPage = (Array.isArray(body.items) ? body.items : [])
      .reduce((count, item) => count + (Array.isArray(item.events) ? item.events.length : 0), 0);
    result.hasMorePages = Boolean(body.nextPageToken);
    return result;
  }
  const error = body && body.error || {};
  const statuses = ['PERMISSION_DENIED', 'UNAUTHENTICATED', 'RESOURCE_EXHAUSTED',
    'INVALID_ARGUMENT', 'NOT_FOUND', 'FAILED_PRECONDITION', 'UNAVAILABLE', 'INTERNAL'];
  result.apiStatus = statuses.includes(error.status) ? error.status : 'UNKNOWN';
  const allowedReasons = ['accessNotConfigured', 'insufficientPermissions', 'forbidden', 'authError',
    'domainPolicy', 'rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded', 'quotaExceeded',
    'SERVICE_DISABLED', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'IAM_PERMISSION_DENIED',
    'USER_PROJECT_DENIED', 'CONSUMER_INVALID', 'BILLING_DISABLED'];
  const legacy = Array.isArray(error.errors) ? error.errors : [];
  const details = (Array.isArray(error.details) ? error.details : [])
    .filter(detail => detail['@type'] === 'type.googleapis.com/google.rpc.ErrorInfo');
  const reasons = legacy.concat(details).map(item => item.reason).filter(reason => typeof reason === 'string');
  result.reasons = [...new Set(reasons.filter(reason => allowedReasons.includes(reason)))];
  result.unrecognizedReasonCount = reasons.filter(reason => !allowedReasons.includes(reason)).length;
  // Only exact, reviewed constant messages can be echoed; never arbitrary text.
  const messages = ['Access denied. You are not authorized to read activity records.',
    'Request had insufficient authentication scopes.', 'The caller does not have permission'];
  result.message = messages.includes(error.message) ? error.message : 'Google error text omitted for privacy.';
  if (result.reasons.some(reason => ['accessNotConfigured', 'SERVICE_DISABLED'].includes(reason))) {
    result.hint = 'Check Admin SDK API enablement and the Cloud project configuration associated with this script.';
  } else if (result.reasons.some(reason => ['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'].includes(reason))) {
    result.hint = 'Check admin.reports.audit.readonly in appsscript.json and reauthorize the script. Also verify the executing account permissions.';
  } else if (status === 403) {
    result.hint = 'Check the executing Workspace account Reports privileges, Voice subscription, OAuth scopes and administrator API controls. HTTP 403 alone does not identify which check failed.';
  } else {
    result.hint = 'Inspect the HTTP status and allowlisted reasons. No call data or raw error payload was logged.';
  }
  return result;
}

// Limits apply to observations, not to the underlying Google schema.
var SCHEMA_PROBE = Object.freeze({ days: 7, maxPages: 10, pageSize: 100, maxSamples: 20 });

function diagnosticVoiceSchema() {
  const user = typeof CONFIG !== 'undefined' ? CONFIG.user : 'all';
  const now = Date.now(), deadline = now + 240000;
  const start = new Date(now - SCHEMA_PROBE.days * 86400000).toISOString();
  const end = new Date(now).toISOString();
  const fields = Object.create(null), seen = new Set();
  const limits = { nodes: 0, truncated: false, redactedLabels: 0 };
  const result = { status: 'OK', kind: 'voice-schema-summary', observationalOnly: true,
    calendarWrites: 0, pages: 0, activities: 0, hasMorePages: false, truncated: false };
  const sampleState = { aliases: new Map(), samples: [], omitted: 0,
    maxSamples: Number.isInteger(SCHEMA_PROBE.maxSamples) ? SCHEMA_PROBE.maxSamples : 20 };
  let token;
  do {
    if (Date.now() >= deadline) { result.status = 'TIME_BUDGET_REACHED'; break; }
    let response;
    try {
      response = UrlFetchApp.fetch('https://admin.googleapis.com/admin/reports/v1/activity/users/' +
        encodeURIComponent(user) + '/applications/voice?maxResults=' + SCHEMA_PROBE.pageSize +
        '&startTime=' + encodeURIComponent(start) + '&endTime=' + encodeURIComponent(end) +
        (token ? '&pageToken=' + encodeURIComponent(token) : ''), {
        method: 'get', headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
        muteHttpExceptions: true, followRedirects: false
      });
    } catch (ignored) { result.status = 'REQUEST_NOT_COMPLETED'; break; }
    const status = response.getResponseCode();
    if (status < 200 || status >= 300) {
      result.status = 'API_ERROR';
      result.accessError = voiceAccessResult_(status, response.getContentText());
      break;
    }
    let body;
    try { body = JSON.parse(response.getContentText()); }
    catch (ignored) { result.status = 'INVALID_JSON_RESPONSE'; break; }
    result.pages++;
    result.activities += body && Array.isArray(body.items) ? body.items.length : 0;
    observeVoiceShape_(body, '$', fields, limits, 0);
    collectVoiceSamples_(body, sampleState);
    token = body && body.nextPageToken;
    result.hasMorePages = Boolean(token);
    if (token && seen.has(token)) { result.status = 'REPEATED_PAGE_TOKEN'; break; }
    if (token) seen.add(token);
  } while (token && result.pages < SCHEMA_PROBE.maxPages && !limits.truncated);
  result.truncated = limits.truncated;
  result.redactedLabels = limits.redactedLabels;
  result.windowFullyRead = result.status === 'OK' && !result.hasMorePages && !result.truncated;
  result.observedFieldPaths = Object.keys(fields).length;
  result.sampleCount = sampleState.samples.length;
  result.samplesOmitted = sampleState.omitted;
  result.note = 'Observed shapes only. Samples retain audit times and allowlisted raw duration integers; units and timestamp semantics are unverified. Other personal values are omitted or aliased. Empty results do not establish call coverage.';
  console.log(JSON.stringify(result));
  sampleState.samples.forEach(sample => {
    const result = sample;
    console.log(JSON.stringify(result));
  });
  // One bounded row per path avoids a single huge, truncated log entry.
  Object.keys(fields).sort().forEach(path => {
    const result = { kind: 'voice-schema-field', path, types: [...fields[path].types].sort(),
      stringFormats: [...fields[path].formats].sort(), categories: [...fields[path].categories].sort() };
    console.log(JSON.stringify(result));
  });
  return result;
}

function voiceSchemaLabel_(label, limits) {
  // Technical labels only: reject email addresses, phone numbers and ID-like values.
  if (typeof label === 'string' && /^[A-Za-z_][A-Za-z_ .-]{0,79}$/.test(label)) return label;
  limits.redactedLabels++;
  return '<redacted-label>';
}

function observeVoiceShape_(value, path, fields, limits, depth) {
  if (++limits.nodes > 100000 || depth > 16 || (!fields[path] && Object.keys(fields).length >= 2000)) {
    limits.truncated = true;
    return;
  }
  if (!fields[path]) fields[path] = { types: new Set(), formats: new Set(), categories: new Set() };
  const field = fields[path];
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  field.types.add(type);
  if (type === 'string') {
    let format = 'text-redacted';
    if (/^[+-]?\d+$/.test(value)) format = 'integer-string';
    else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) format = 'rfc3339';
    field.formats.add(format);
    // These are generic safe category tokens, not claimed Voice enums or mappings.
    if (/^(incoming|outgoing|inbound|outbound|missed|answered|unanswered|completed|failed|connected|no_answer)$/i.test(value)) {
      field.categories.add(value);
    }
  } else if (type === 'object') {
    Object.keys(value).forEach(key => {
      if (!limits.truncated) observeVoiceShape_(value[key], path + '.' + voiceSchemaLabel_(key, limits), fields, limits, depth + 1);
    });
  } else if (type === 'array') {
    value.forEach(item => {
      if (limits.truncated) return;
      let suffix = '[]';
      if (/\.(parameters|parameter|sensitiveParameters)$/.test(path) && item && typeof item === 'object') {
        suffix = '[name=' + voiceSchemaLabel_(item.name, limits) + ']';
      } else if (/\.events$/.test(path) && item && typeof item === 'object') {
        suffix = '[type=' + voiceSchemaLabel_(item.type, limits) + ';name=' + voiceSchemaLabel_(item.name, limits) + ']';
      }
      observeVoiceShape_(item, path + suffix, fields, limits, depth + 1);
    });
  }
}

function collectVoiceSamples_(body, state) {
  const alias = (kind, raw) => {
    if (typeof raw !== 'string' || !raw) return null;
    const key = kind + ':' + raw;
    if (!state.aliases.has(key)) state.aliases.set(key, kind + '-' + (state.aliases.size + 1));
    return state.aliases.get(key);
  };
  const numeric = raw => typeof raw === 'string' && /^\d{1,9}$/.test(raw) ? raw : null;
  const phoneAlias = raw => typeof raw === 'string' && /^\+?[\d ()-]+$/.test(raw) ?
    alias('phone', raw.replace(/\D/g, '')) : null;
  const phoneFormat = raw => typeof raw !== 'string' ? 'missing' :
    /^\+\d+$/.test(raw) ? 'plus-and-digits' : /^\d+$/.test(raw) ? 'digits-without-plus' : 'other-redacted';
  (body && Array.isArray(body.items) ? body.items : []).forEach(activity => {
    (Array.isArray(activity.events) ? activity.events : []).forEach(event => {
      // Names below were observed in user-supplied shapes, NOT officially verified.
      if (!['EVENT_TYPE_CALL', 'EVENT_TYPE_NETWORK_STATISTICS_CLIENT'].includes(event.type)) return;
      if (state.samples.length >= state.maxSamples) { state.omitted++; return; }
      const params = Array.isArray(event.parameters) ? event.parameters : [];
      const param = name => params.find(p => p.name === name) || {};
      const labels = { redactedLabels: 0 };
      const id = activity.id || {};
      const auditTime = typeof id.time === 'string' &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(id.time) ? id.time : null;
      const eventStatus = event.status && event.status.eventStatus;
      const sample = {
        kind: 'voice-schema-sample', observationalOnly: true,
        eventType: voiceSchemaLabel_(event.type, labels), eventName: voiceSchemaLabel_(event.name, labels),
        auditTime, auditTimeMeaning: 'Audit timestamp; relation to call start/end not verified',
        activityRef: typeof id.uniqueQualifier === 'string' && auditTime ?
          alias('activity', JSON.stringify([id.customerId, id.applicationName, id.time, id.uniqueQualifier])) : null,
        actorRef: alias('actor', activity.actor && activity.actor.email),
        resourceRefs: (Array.isArray(event.resourceIds) ? event.resourceIds : []).slice(0, 20)
          .map(raw => alias('resource', raw)),
        sourceRef: phoneAlias(param('PARAM_SOURCE').value),
        sourceFormat: phoneFormat(param('PARAM_SOURCE').value),
        destinationRef: phoneAlias(param('PARAM_DESTINATION').value),
        destinationFormat: phoneFormat(param('PARAM_DESTINATION').value),
        durationRaw: numeric(param('PARAM_DURATION').intValue),
        ringDurationRaw: numeric(param('PARAM_RING_DURATION').intValue),
        durationUnits: 'unverified',
        eventStatus: typeof eventStatus === 'string' && /^[A-Z_]{1,80}$/.test(eventStatus) ? eventStatus : '<redacted-or-missing>'
      };
      state.samples.push(sample);
    });
  });
}
