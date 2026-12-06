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
