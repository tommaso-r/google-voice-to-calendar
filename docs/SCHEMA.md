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

## Observed response structure, 2026-12-06

A user ran diagnosticVoiceSchema against their Workspace tenant and supplied
value-free shape logs: status OK, 3 activities, 1 page, 95 observed paths,
windowFullyRead true, no truncation and no redacted labels. This confirms access
and the structure of that sample only. No raw tenant records are retained here.

| Observed type / name | Observed parameter slots |
| --- | --- |
| EVENT_TYPE_CALL / INCOMING_CALL_RECEIVED | PARAM_DURATION.intValue and PARAM_RING_DURATION.intValue are integer strings; PARAM_SOURCE.value and PARAM_DESTINATION.value are numeric strings; PARAM_CALL_COST.value, PARAM_CALL_RECORDING.value, PARAM_DISCLOSURE_PLAYED.boolValue are present. |
| EVENT_TYPE_NETWORK_STATISTICS_CLIENT / NETWORK_STATISTICS_CLIENT | PARAM_CALL_PLACED_OR_CALL_RECEIVED.value, PARAM_DURATION.intValue, PARAM_NETWORK_STATISTICS_STR.value, PARAM_SOURCE.value and PARAM_DESTINATION.value are present. |
| EVENT_TYPE_PHONE_NUMBER / PHONE_NUMBER_PROVISIONED | UPDATED_PHONE_NUMBER.value and UPDATED_USER.value are present. |

The generic id.time is an RFC 3339 string in this sample. Activities have actor
fields, event resourceIds/status.eventStatus and resourceDetails. Their values
were masked. No outgoing or missed-call event names appeared in these logs.
Neither numeric strings nor the name PARAM_DURATION establish units. Generic
audit time does not establish call start. Network statistics must not be counted
as an additional call simply because they also have a duration parameter.

Targeted public-documentation searches for the observed exact event/parameter
names did not find an official Voice-specific mapping. The official Admin UI
page documents its Duration label in milliseconds but does not map that label
to the observed Reports parameter or define the ring duration or call-start
relationship. The release gate remains in place for those unresolved semantics.
The synthetic observed-shape fixture is only for diagnostic tests.

The updated probe emits up to twenty privacy-filtered samples with raw audit
times, selected raw duration integers (units explicitly unverified), technical
event status and per-run aliases for actor/phone/resource/activity identifiers.
Aliases are held only in memory and do not establish global identity stability.
Compare the samples with a call of known start/end and duration; then collect
outgoing and unanswered examples when available. That comparison is empirical
evidence and does not replace the required official schema documentation.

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
