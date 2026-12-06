# google-voice-to-calendar

Maintained by **Yacon** · [MIT license](LICENSE) · Google Apps Script

**Experimental v0.1:** copies observed Google Workspace Voice incoming and
outgoing call audit records of at least five minutes into a dedicated Calendar.
The minimum duration is configurable in a separate Config.gs file.
It uses official Google APIs only. No scraping, external servers, paid software
dependencies or telemetry. Google Workspace/Voice subscriptions may cost money.

Titles are **↙ Entrata — contact name** or **↗ Uscita — contact name**, falling
back to the phone number when the installing user's Google People contacts have
no match. The calendar event has a start/end and the description includes its
recorded duration in seconds. Normal execution logs contain counts only.

## What v0.1 does and does not establish

The user supplied actual parameter/event shapes and requested this empirical
v0.1 after confirming that a raw incoming duration of 48000 corresponds to 48
seconds and the displayed minute matches the audit time in Europe/Rome.
This version interprets PARAM_DURATION as milliseconds and **uses the audit
occurrence timestamp as the event start**. That is a disclosed experimental
timing policy: the second-exact call start/end semantics are not officially
verified, and one matching displayed minute is not proof of those semantics.
The description of every synchronized event carries that limitation.

The Reports API documents `voice` and the generic Activity envelope. A public
Voice-specific event schema mapping has not been verified. See
[docs/SCHEMA.md](docs/SCHEMA.md) for sources, observations and remaining gaps.
This version uses only actually observed identifiers; it does not invent an
outgoing event name, missed-call classification or separate call identifier.
Positive-duration outgoing timing is not yet validated against a live call;
the provided outgoing examples had zero duration.

Supported observed events: EVENT_TYPE_CALL / INCOMING_CALL_RECEIVED and
OUTGOING_CALL_MADE, with eventStatus SUCCEEDED and a valid duration. SUCCEEDED
is an audit-event status, not proof of a missed/answered outcome. All other
audit event types, including network statistics and number provisioning, are
ignored. Calls with duration zero are counted and skipped because Calendar
requires an end after start. They are not labeled missed or given a fake minute.
Missed-call classification, transfers, ring groups and unobserved event types
are outside v0.1 support. Schema changes can cause failures; malformed recognized
records stop the run without advancing the cursor.

## Install without a terminal

If upgrading an existing copy, keep that Apps Script project so its stored
calendar ID and cursor remain available. Save any customized CONFIG settings.
The runtime bundle below replaces the old separate Code/Core/VoiceSchema/
Diagnostics script files: keep **one** Code.gs containing that bundle, plus the
separate **Config.gs** settings file. Remove the old duplicate Script files.
Keep the manifest as its own file. No duplicate CONFIG definition should remain.

1. Sign in to the Workspace account authorized to read Voice audit logs. Open
   [Apps Script](https://script.google.com/), choose **New project** if needed,
   and name it `google-voice-to-calendar`.
2. Copy the full [dist/Code.gs](dist/Code.gs) into Code.gs. It includes the
   integration and diagnostics. Add a Script file named **Config**, copying
   [dist/Config.gs](dist/Config.gs). In Config.gs, set `user`
   to your primary Workspace email or keep `all` for organization-wide audit
   queries. Filtering uses the audit actor, not a proven inbound target mapping.
   The calendar timezone defaults to Europe/Rome; change calendarTimeZone if needed.
3. In **Project Settings**, show appsscript.json in the editor and replace its
   contents with [dist/appsscript.json](dist/appsscript.json).
4. Associate a standard Google Cloud project in Project Settings. In that exact
   project's APIs & Services library, enable **Admin SDK API**, **Google Calendar
   API** and **People API**. Configure internal OAuth consent as needed. Your
   administrator may have to allow the app/scopes under Workspace API controls.
   No API key, service account, domain-wide delegation or web app deployment.
5. Save, select **setup** in the function menu and click **Run**. Review and grant
   the permissions to your reviewed copy. This creates the dedicated calendar
   and installs one sync trigger, default every five minutes. Logs show
   `installed: true`. It does not import history until sync runs.
6. Select **sync** and click **Run** to import the initial seven days now. Open
   Google Calendar and enable **Calls** under your calendars.
   Logs report created, updated, unchanged, belowMinimumSkipped, zeroDurationSkipped and ignoredActivities.
   Later executions run automatically. Apps Script scheduling is approximate.

By default, calls shorter than five minutes are excluded **before Calendar writes**;
exactly five minutes is included. For example, a 48-second incoming call and
zero-second outgoing attempts create no calendar events. Logs count those skips.
This is the requested duration filter, not an access error or the former schema
gate. Existing events imported before increasing the threshold are not deleted.

To preview eligible records without writes, run **diagnosticDryRun** before setup.
It reads contacts and audit data and logs aggregate counts. For zero-duration
outgoing attempts, expect zeroDurationSkipped rather than calendar events.

To retain the separate-file installation instead of using the bundle, replace
all source Script files from src/ (Code, Config, Core, VoiceSchema and Diagnostics) plus
the manifest. Do not combine both installation styles in one project.

## Functions and settings

| Function | Behavior |
| --- | --- |
| setup() | Creates/reuses one app-created calendar and replaces this installer's sync triggers. |
| sync() | Imports initial seven days, then replays from last successful cursor minus 72 hours; commits captured run end only on full success. |
| backfill(start, end) | Imports explicit ISO timestamp range within retention; does not move incremental cursor. |
| diagnosticDryRun() | Reads contacts/reports; decodes supported calls; logs counts without Calendar writes, cursor changes or trigger creation. |
| diagnosticVoiceAccess() | One-page access probe with privacy-filtered HTTP status and error details. |
| diagnosticVoiceSchema() | Bounded, paginated shape capture and privacy-filtered empirical samples. |
| uninstall() | Removes this installer's sync triggers, preserving calendar, events, ID and cursor. |

Edit **Config.gs** then save. `calendarName` defaults to `Calls`. Rerun setup
after changing it to rename the existing stored calendar while preserving its
ID, events and cursor. These two timing settings are independent:

```js
triggerMinutes: 5,          // How often synchronization runs
minimumDurationMinutes: 5,  // Minimum recorded call length; equality is included
```

Changing minimumDurationMinutes needs only Save; changing triggerMinutes also
needs setup to replace the trigger. Fractional duration thresholds are supported
when they correspond to whole milliseconds; 0 includes every positive-duration
call. Lowering the threshold may need backfill for records outside the overlap
window. It does not create events for zero-duration records.

triggerMinutes supports 1, 5, 10, 15, 30; rerun setup after
changing it. overlapHours defaults to 72, initialDays to 7 (maximum 179).
backfillStart/backfillEnd accept explicit timestamps including a timezone, e.g.
2026-12-01T00:00:00Z, so backfill can be selected in the editor without arguments.
Use small backfill ranges to stay within execution quotas. After changing user
filters, backfill the newly selected user's history if it lies before the replay
window. Use one installing account per project: other users' triggers are not
visible to the installer, and locks do not coordinate separate projects.

## Contact lookup, privacy and event identity

[People connections](https://developers.google.com/people/api/rest/v1/people.connections/list)
reads the installing account's saved contacts only, not each audited user's
address book, Directory or Other Contacts. Exact international matching only;
no suffix matching or country guessing. Ambiguous names use `Contact`. If no
name matches, the event displays the supplied phone number, or `Numero sconosciuto`
when no usable number exists. For incoming records the peer is PARAM_SOURCE;
for outgoing records it is PARAM_DESTINATION, based on the observed schema.

Events are private, transparent, have no guests or reminders, and contain contact
names or fallback phone numbers. Calendar sharing, delegation and domain policy
still matter: private is not encryption. Normal execution logs never contain
those values. Properties contain calendar ID and cursor; no contact cache or
call ledger is persisted. Google still processes API calls and maintains its
own platform logs; this project has no telemetry endpoint.

A deterministic SHA-256 Calendar ID hashes the documented audit identity
(customer, application, canonicalized occurrence time and uniqueQualifier), plus
the observed event type/name. One supported call event per activity is required;
ambiguous activities fail instead of relying on array positions. Resource IDs
can be shared across different calls and are not used to deduplicate them.
Replaying the same audit identity does not duplicate its event. Existing owned
events are updated when values change; identical events cause no Calendar write.
If Google emits the same physical call as a new audit identity, v0.1 may create
another event: canonical physical-call IDs and audit correction semantics remain
unverified. Do not claim global deduplication of all possible call legs.

## Access, licensing, delays and quotas

[Voice log events](https://knowledge.workspace.google.com/admin/reports/voice-log-events)
require a Voice subscription and appropriate administrator privileges. Consumer
Gmail/Voice is not supported. Workspace edition, Voice license, role and API
controls constrain access. The security investigation tool has separate edition
requirements; its availability does not establish this API's schema or coverage.
No claim that Premier is required for this Reports endpoint is made. Google
subscriptions may cost money even though this project is MIT licensed.

[activities.list](https://developers.google.com/workspace/admin/reports/reference/rest/v1/activities/list)
documents the voice application, actor filtering and pagination.
[Audit retention](https://developers.google.com/workspace/admin/reports/reference/rest/v1/activities)
is at most 180 days; backfill cannot recover expired or unreported logs. Delayed
logs outside the overlap window need backfill. This is not a real-time inbox
export or a guaranteed complete history of every Voice feature.

Script locking prevents concurrent runs in this project. Partial failures retain
the cursor; the next run replays safely by audit identity. Deleted events or ID
collisions fail for manual resolution. A lost calendar-creation response before
its ID is stored can leave an orphan calendar: inspect calendars before repeating
setup after such an error. Calendar creation has no client-supplied identity key.

[Apps Script quotas](https://developers.google.com/apps-script/guides/services/quotas)
and Google API quotas apply: execution time, daily trigger runtime, URL fetches,
People's first-page quota and per-user/API rates. Contacts load into memory per
run. Large tenants can exceed this minimal architecture. A four-minute budget
is checked between operations and before retry sleeps. Network errors, 429, 5xx
and rate-limit 403 retry up to five times with jitter; long Retry-After values
abort for a later run. A single in-flight fetch cannot be interrupted. Permanent
permission errors are not retried. Repeated timeouts need smaller ranges or
lower volume. Disabling/deleting a trigger does not revoke OAuth access; revoke
in Google Account security if uninstalling completely. Delete calendar data
manually only if you intend to remove the archive.

## Troubleshooting and schema diagnostics

For API_HTTP_403, run diagnosticVoiceAccess. It logs HTTP status, allowlisted
Google error status/reason codes, a few exact reviewed messages and hints.
accessNotConfigured/SERVICE_DISABLED means check Admin SDK API enablement and
configuration in the Cloud project associated with this script.
insufficientPermissions/ACCESS_TOKEN_SCOPE_INSUFFICIENT means inspect manifest
scopes and reauthorize; also check executing-account privileges. A generic 403
cannot distinguish role, entitlement and policy issues. Changing CONFIG.user
does not grant audit privileges.

For research, diagnosticVoiceSchema reads up to ten pages of 100 activities
from the previous seven days. SCHEMA_PROBE configures limits. Logs have a summary,
voice-schema-field rows and up to twenty voice-schema-sample rows. Shapes include
observed event names, parameter names, nested types and string formats. Samples
retain audit timestamps and selected raw duration integers, technical event status
and per-run aliases for phones/actors/resources/activity IDs. They omit the real
phone numbers, emails, identifiers and response/page tokens. Units and timing
semantics are not established by structural inspection. Unknown labels are
redacted; guards cap depth, nodes, fields, pages and runtime. Check truncated,
hasMorePages, windowFullyRead and samplesOmitted before interpreting output.
Apps Script log display/retention limits still apply. An observed shape is not a
published official schema; a field missing from a sample may appear elsewhere.

## OAuth scopes

| Scope suffix | Purpose |
| --- | --- |
| admin.reports.audit.readonly | Read audit activity; API offers no Voice-only scope. |
| calendar.app.created | Create/manage app-created secondary calendars only. |
| contacts.readonly | Resolve saved contact names; no contact writes. |
| script.scriptapp | Manage this installer's triggers. |
| script.external_request | Authenticated REST to official Google API hosts. |

See [Calendar scopes](https://developers.google.com/workspace/calendar/api/auth).
No broad Calendar, Drive, Directory or Gmail permission is requested. REST calls
need no advanced-service configuration. A separate access/schema-probe-only copy
can use just audit.readonly and script.external_request, but setup/sync/dry-run
require the full manifest above.

## Developers

Node 22+ (CI uses 24), no dependencies or installation step:

```sh
npm run check
```

This runs tests, baseline lint (syntax, whitespace, JSON, scope/logging policy)
and rebuilds the syntax-checked runtime bundle, separate settings file and manifest in dist/. Tests use synthetic
fixtures, including empirically observed labels explicitly marked as such.
Local mocked Calendar tests do not establish successful writes in a live tenant.

Optional official [clasp](https://developers.google.com/apps-script/guides/clasp):
create an Apps Script project, enable Apps Script API in the account, copy
.clasp.json.example to .clasp.json and set the Script ID. Run clasp login then
clasp push from this directory. The root is src; tests/docs/dist stay local.
Keep login files and .clasp.json out of commits. Never put tokens in source.
Contributions must follow [AGENTS.md](AGENTS.md).
