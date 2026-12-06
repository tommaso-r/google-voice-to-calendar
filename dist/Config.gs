/* MIT License. Copyright (c) 2026 Yacon. */
'use strict';

// Edit these settings in the Apps Script editor. Never paste credentials here.
var CONFIG = Object.freeze({
  user: 'all',
  calendarName: 'Google Voice calls',
  calendarTimeZone: 'Europe/Rome',
  triggerMinutes: 5, // Sync schedule, independent of call duration
  minimumDurationMinutes: 5, // Calls strictly shorter than this are excluded
  overlapHours: 72,
  initialDays: 7,
  backfillStart: '', // Explicit ISO timestamp, e.g. 2026-12-01T00:00:00Z
  backfillEnd: ''
});
