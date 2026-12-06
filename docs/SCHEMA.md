# Voice schema research and v0.1 policy

Updated 2026-12-06. **Experimental observed incoming/outgoing mapping enabled at
user request. A published official Voice-specific schema remains unverified.**

## Official sources checked before implementation

- [activities.list](https://developers.google.com/workspace/admin/reports/reference/rest/v1/activities/list)
  lists `voice` and documents actor userKey filtering, startTime/endTime,
  maxResults/pageToken/nextPageToken, and the generic Activity envelope. Activity
  identity comprises customerId, applicationName, time and uniqueQualifier.
- [Activity resource](https://developers.google.com/workspace/admin/reports/reference/rest/v1/activities)
  documents an audit retention ceiling of 180 days.
- [Voice log events](https://knowledge.workspace.google.com/admin/reports/voice-log-events)
  documents Admin UI call source/destination and a duration label in milliseconds.
  UI labels do not establish the corresponding Reports parameter keys or exact
  call-start/answer/end semantics.
- The activities.list activity-parameters link led to the Admin event appendix.
  Exact-name searches for the observed Voice event/parameter identifiers did not
  find an authoritative mapping. The candidate Voice appendix URL could not be
  retrieved by the research tool; that is not proof of a 404 or permanent absence.

The original pre-release blocked all synchronization pending public schema
documentation. The user then supplied tenant probes, confirmed one incoming
call's duration and displayed minute, and explicitly requested a working v0.1.
The implementation now makes the narrow empirical choices below. It does not
represent these as complete official verification or full compliance with the
original requirement for documented exact call timestamps and missed-call support.

## Observed labels and structure

The first value-free capture had 3 activities, 1 page, 95 paths, no truncation.
A later outgoing capture had 6 activities, 1 page, 127 paths, no truncation.
No raw tenant records or personal identifiers are retained in this repository.

| Observed type / name | Observed parameter slots |
| --- | --- |
| EVENT_TYPE_CALL / INCOMING_CALL_RECEIVED | PARAM_DURATION.intValue and PARAM_RING_DURATION.intValue are integer strings; PARAM_SOURCE.value and PARAM_DESTINATION.value are strings; PARAM_CALL_COST.value, PARAM_CALL_RECORDING.value and PARAM_DISCLOSURE_PLAYED.boolValue are present. |
| EVENT_TYPE_CALL / OUTGOING_CALL_MADE | The same duration/source/destination slots, plus PARAM_LINKED_NUMBER_CALLED.boolValue, were observed. |
| EVENT_TYPE_NETWORK_STATISTICS_CLIENT / NETWORK_STATISTICS_CLIENT | PARAM_CALL_PLACED_OR_CALL_RECEIVED.value, PARAM_DURATION.intValue, PARAM_NETWORK_STATISTICS_STR.value and source/destination slots are present. |
| EVENT_TYPE_PHONE_NUMBER / PHONE_NUMBER_PROVISIONED | UPDATED_PHONE_NUMBER.value and UPDATED_USER.value are present. |

id.time was RFC 3339, id.uniqueQualifier an integer string, and eventStatus was
SUCCEEDED in the provided samples. The incoming call and network-statistics
record shared a timestamp, duration, actor, phone aliases and resource alias.
Several distinct outgoing attempts also shared the same resource alias.
**Resource IDs therefore must not be used as unique physical-call IDs.**

The user confirmed an incoming raw duration of 48000 corresponds to 48 seconds
and a displayed starting minute matching the audit occurrence in Europe/Rome.
The outgoing examples were self-call attempts with raw duration and ring duration
both zero. Positive-duration outgoing timing is not empirically confirmed.
The fixture values and times are synthetic, not copies of these tenant records.

## Enabled v0.1 choices and limitations

- Accept only EVENT_TYPE_CALL with the two exact observed call names above and
  eventStatus SUCCEEDED. Ignore other events, including network statistics.
  SUCCEEDED describes an audit event; it is not used to infer missed calls.
- Interpret PARAM_DURATION.intValue as milliseconds. Missing, negative,
  duplicated, unsafe or malformed durations fail the run without moving cursor.
  PARAM_RING_DURATION is not added or subtracted from the event interval.
- Use id.time as the event start, with end = audit time + observed duration.
  This is a declared **audit-time policy**, not proof of the second-exact call
  start or whether ringing is included. Every event description discloses it.
- Incoming peer = PARAM_SOURCE.value; outgoing peer = PARAM_DESTINATION.value.
  Exact E.164 contact matching only. Unmatched usable numbers may appear in
  calendar titles/descriptions at the user's request; they are never logged.
- Hash the documented complete audit identity plus observed event type/name.
  Canonicalize time representation. Require one supported call event per activity;
  ambiguous matches fail. Replaying a record is idempotent, but a new audit
  identity for the same physical call could still create another event.
- The requested default minimum duration is five minutes, configured separately
  from trigger cadence. Exactly five minutes is included; shorter positive calls
  are counted and skipped before Calendar writes. Zero durations are also counted
  and skipped. Calendar requires an end after start, so no artificial minute or
  missed-call event is fabricated. Raising a filter does not delete old events.

These policies allow a limited experimental version using observed real field
names without inventing outgoing or missed-call identifiers. They do not prove
transfer/ring-group handling, actor semantics for every Voice feature, missed-call
classification, or the stability/update behavior of all possible audit records.

## Next validation and extension work

1. Verify the generated events in a licensed Workspace tenant: calendar creation,
   People lookup, Calendar writes, rerun without duplicates and trigger execution.
   Local automated tests use fake services; live Calendar success is not claimed.
2. Compare positive-duration outgoing and controlled incoming calls with known
   second-exact dial/answer/end timestamps. A matching displayed minute alone
   cannot resolve ringing versus talk-start semantics.
3. Obtain official Google documentation or clarification for event identifiers,
   duration units, call-start/end meanings, canonical call IDs and audit updates.
4. Observe and document unanswered/missed outcomes before supporting them. Never
   classify duration zero or eventStatus SUCCEEDED alone as missed.
5. Keep future unknown event types out of the decoder until their fields and
   meanings have evidence. Expand fixtures and tests with explicit provenance.
