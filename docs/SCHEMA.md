# Voice schema verification

Checked 2026-12-06. Status: **not verified; live synchronization blocked**.

This is a research result, not a claim that Voice reports are unavailable. The
following public sources were inspected before implementing any Voice decoding:

- [activities.list](https://developers.google.com/workspace/admin/reports/reference/rest/v1/activities/list)
  lists `voice` in ApplicationName. It documents userKey, startTime, endTime,
  maxResults, pageToken, nextPageToken, and the generic Activity envelope.
- [Activity resource](https://developers.google.com/workspace/admin/reports/reference/rest/v1/activities)
  documents the audit retention ceiling of 180 days.
- [Voice log events](https://knowledge.workspace.google.com/admin/reports/voice-log-events)
  documents Admin console labels including call source, destination and duration
  in milliseconds. **UI labels do not document Reports API parameter keys.**
- Following the activities.list link to activity parameters led to the Admin
  event appendix, not a Voice call schema. Searches for a Voice event appendix
  and call parameters did not find an authoritative mapping. The candidate URL
  `https://developers.google.com/workspace/admin/reports/v1/appendix/activity/voice`
  could not be retrieved by the research tool; that is not proof of a 404 or of
  permanent absence.

Not established: exact incoming/outgoing/missed event identifiers, exact call
start and end fields or units, relation of the audit timestamp to call start,
call identifiers, actor semantics for inbound or group calls, and whether a
later record updates an earlier call. Generic audit time must not be used as
call start without documentation. Neither zero duration nor absence of a log
proves a missed call. No field names have been guessed in this project.

## Release checklist for maintainers

1. Obtain public official Google documentation identifying call event names,
   parameter keys, types, units, start/end semantics, outcome semantics and
   stable identity/update behavior. Cite exact links here. An observed payload
   or Admin console screenshot alone does not meet this project's requirement.
2. Implement only that documented mapping in VoiceSchema.js. Handle repeated
   events, multi-event activities and updates without conflating call legs.
   Unknown/non-call events must be skipped; malformed recognized calls must
   fail the run without advancing the cursor. Unknown duration must not become 0.
3. Emit the **internal** contract `{key, direction, startMs, durationMs, peer}`.
   `key` must be immutable across retries, overlapping windows and audit updates,
   namespaced by customer and relevant user/leg if required. It must not be based
   on mutable direction, duration, page position or array order. Times are Unix
   milliseconds; peer is international E.164 when known. All of these names are
   local application fields, never assertions about the API schema.
4. Add synthetic Voice fixtures based on those sources, test identity and real
   timestamp/duration conversions, then test in a licensed Workspace tenant.
5. Replace the unconditional gate with a verified assertion, set `verified`
   true, and update the status and installation instructions. Merely toggling
   the flag cannot enable this release: requireVerified still throws.

## Zero-duration records

[Calendar events](https://developers.google.com/workspace/calendar/api/v3/reference/events)
require end after start. This release's engine counts and skips zero-duration
records, including internally classified missed calls. It does not create
one-minute placeholders or all-day events. Full missed-call display with exact
zero duration cannot be promised with this representation. Change the product
requirement explicitly before introducing a visual placeholder.
