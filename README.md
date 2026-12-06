# google-voice-to-calendar

Maintained by **Yacon** · [MIT license](LICENSE) · Google Apps Script

Synchronize Google Workspace Voice call history into a dedicated Google Calendar
using official Google APIs, with contact names from Google People.

**Current status: pre-release, schema blocked. This version does not synchronize
live calls.** Google documents the Reports API `voice` application, but this
project could not verify an official call event/parameter schema. To honor the
requirement against undocumented fields, `setup()`, `sync()` and `backfill()`
stop before doing any work. No trigger or calendar is created. The diagnostic
can query audit counts safely. See [the verification report](docs/SCHEMA.md).
Do not use this release expecting automatic call history or bypass the gate.

## What is implemented

A small dependency-free engine and Google API adapter, ready for a documented
Voice decoder: paginated reports and contacts, deterministic SHA-256 Calendar
IDs, conflict recovery, updates to existing owned events, bounded retries with
jitter, script locking, overlapping windows, historical date ranges, user
filtering and a configurable five-minute trigger installer. Runtime uses four
JavaScript files and a manifest. No scraping, external servers, telemetry,
recordings, SMS copying, or paid software dependencies.

Incoming and outgoing calls are represented by the internal test contract;
**their live API mapping is not implemented**. Missed-call classification is
also unverified. Zero-duration calls are counted and skipped because Calendar
requires a later end; durations and call timestamps are never invented.
Automated tests validate engine behavior, not a live Google tenant.

## Try diagnostics without a terminal

Ask your Workspace administrator to help with API access. Installing this
project is not a way to gain audit access as a regular Workspace user.

1. Sign in to the Workspace account authorized to read Voice audit logs. Open
   [Apps Script](https://script.google.com/), choose **New project**, and name it
   `google-voice-to-calendar`.
2. Replace the default Code.gs contents with [src/Code.js](src/Code.js). Add two
   Script files named Core and VoiceSchema, pasting [Core.js](src/Core.js) and
   [VoiceSchema.js](src/VoiceSchema.js) respectively. Apps Script uses `.gs` in
   the editor; the source `.js` files contain the same JavaScript.
3. Open **Project Settings**, enable **Show appsscript.json manifest file in
   editor**, and replace its contents with [the manifest](src/appsscript.json).
4. In Project Settings, associate a standard Google Cloud project that your
   administrator controls. In that project's APIs & Services library, enable
   **Admin SDK API**, **Google Calendar API**, and **People API**. Configure an
   internal OAuth consent audience for your organization as needed. Your admin
   may need to allow the app/scopes under Workspace API controls. No service
   account, domain-wide delegation, API key, or external server is required.
5. At the top of Code.gs, change `user: 'all'` to the primary Workspace email
   address to restrict audit queries, or keep `all` for organization-wide counts.
   This filters audit actors; inbound target/recipient coverage is unverified.
6. Save, choose **diagnosticDryRun** in the function menu and click **Run**.
   Review Google's permissions carefully and authorize your own reviewed copy.
   Execution logs show aggregate counts and `VOICE_SCHEMA_UNVERIFIED`, with no
   call values. A successful zero count does not prove complete call coverage.
7. **Stop here for this release.** Running setup reports the schema block.
   Check docs/SCHEMA.md for the evidence required before a future working release.

The manifest is designed for the eventual full integration and therefore asks
for Calendar and contacts permissions even for diagnostics. If using this
release only for counts, you can remove `calendar.app.created` and
`contacts.readonly` from your private copy; restore them before future setup.

## Diagnose an access error such as API_HTTP_403

Add a Script file named **Diagnostics** in the Apps Script editor and paste
[src/Diagnostics.js](src/Diagnostics.js) into it. Save, select
**diagnosticVoiceAccess** in the function menu and click **Run**. No deployment,
Calendar access or schema bypass is needed. This standalone file also works in
a separate diagnostic project with only `admin.reports.audit.readonly` and
`script.external_request` OAuth scopes. It uses CONFIG.user if present, otherwise
`all`. Existing Code.gs settings do not need to be replaced.

This probe makes one read-only Voice Reports request for the previous seven
days, with maxResults=1 and no retries. It logs HTTP status, allowlisted Google
error status/reason codes, a few exact reviewed error messages and troubleshooting
hints. On success it logs first-page counts and whether more pages exist.
It does not log call records, arbitrary Google error text, user email, request
URL, tokens or response metadata. Unknown error reasons are counted, not echoed.
`OK` only confirms that this request succeeded, not that live sync works.

- `accessNotConfigured` / `SERVICE_DISABLED`: inspect Admin SDK API enablement
  and configuration in the Cloud project associated with Apps Script.
- `insufficientPermissions` / `ACCESS_TOKEN_SCOPE_INSUFFICIENT`: inspect manifest
  scopes and reauthorize; also check the executing account's permissions.
- Other 403 responses: check Reports privileges of the executing Workspace
  account, Voice subscription and administrator API controls. A generic 403
  cannot distinguish these causes. Changing CONFIG.user does not grant access.

The full `diagnosticDryRun` still paginates audit counts and sanitizes errors to
codes such as `API_HTTP_403`. Use the standalone probe above for access failures.

[Reports authorization guidance](https://developers.google.com/workspace/admin/reports/v1/guides/troubleshoot-authentication-authorization)
and [Reports scopes](https://developers.google.com/workspace/admin/reports/auth).

## Capture the observed response structure

After `diagnosticVoiceAccess` reports `OK`, replace the contents of Diagnostics.gs
with the latest [src/Diagnostics.js](src/Diagnostics.js), save and run
**diagnosticVoiceSchema**. No schema gate is used. It paginates up to ten pages
of 100 activities from the previous seven days; SCHEMA_PROBE at the bottom of
the file configures this window and the page limit.

Logs contain a summary and one `voice-schema-field` JSON row per observed path.
Paths include observed event names/types, parameter names and nested message
structures. Types and string formats (such as RFC 3339 or integer strings) are
reported without actual values in field rows. A small fixed set of generic category tokens
is retained if observed, without claiming these are documented Voice enums.
Field rows omit personal data, timestamps, IDs, response/page tokens and arbitrary
string values. Up to twenty additional `voice-schema-sample` rows retain actual
audit timestamps and raw integers from the observed PARAM_DURATION and
PARAM_RING_DURATION slots, explicitly labeled as unverified units. These rows
also report technical event status and per-run aliases for phones, actors,
activity identifiers and resources. They do not contain the underlying phone
numbers, email addresses or identifiers. Sampled event types are those observed
in the supplied shapes (call and client network statistics); no call decoder
or field semantics are inferred. `maxSamples` controls the sample cap;
`samplesOmitted` reports additional eligible rows beyond that cap. Suspicious labels are redacted; `redactedLabels` counts them.

Copy the summary and field rows to share the observed structure. The Apps Script
execution log itself may have display/retention limits. Per-row output avoids
a single oversized JSON entry, but large captures may still require shorter
windows. Local guards cap depth, visited nodes, unique paths, pages and runtime;
check `truncated`, `hasMorePages` and `windowFullyRead` before interpreting output.
A field absent from these observations might exist in other event types.
**This is an observed structure, not an official schema or verification of units,
call timestamps, identity or enum meanings.** Implementing the live decoder
still requires the official evidence in docs/SCHEMA.md. A 403 yields access-error
details and no observed schema; enable Admin SDK API or resolve other reported
access issues before collecting shapes.

## Functions and settings

| Function | Current behavior / engine behavior after schema verification |
| --- | --- |
| `setup()` | Blocked; installer code creates one app-owned dedicated calendar and one `sync` trigger, default every five minutes. Re-running replaces this user's sync triggers. |
| `sync()` | Blocked; engine reads initial seven days, then last successful cursor minus 72 hours; commits captured run end only on full success. |
| `backfill(start, end)` | Blocked; validates explicit ISO timestamps within 180 days and preserves incremental cursor. Use small ranges for quotas. |
| `diagnosticVoiceSchema()` | Paginated observed response shapes with masked personal values; no Calendar writes or schema gate. |
| `diagnosticVoiceAccess()` | One-page read-only access probe with privacy-filtered HTTP diagnostics; available even while the schema is blocked. |
| `diagnosticDryRun()` | Read-only paginated audit counts today; no calendar writes, trigger creation, contact reads or cursor mutation. |
| `uninstall()` | Removes current installer's `sync` triggers; keeps calendar, events, calendar ID and cursor for safe reinstall. |

Edit CONFIG in Code.gs. `triggerMinutes` supports 1, 5, 10, 15, 30; `overlapHours`
defaults to 72; `initialDays` defaults to 7 (maximum 179). `backfillStart` and
`backfillEnd` let non-developers choose dates then select backfill in the Run
menu without passing function arguments. Date strings must include a timezone,
for example `2026-12-01T00:00:00Z`. After changing the trigger interval in a future
verified version, rerun setup. Apps Script scheduling is approximate, not an
exact five-minute guarantee. A trigger executes as its creator, using that
account's contacts and audit access. Use one installer per project; locks do
not coordinate separate projects, and another user's triggers are not visible.

## Reliability, privacy and limitations

- Reports are audit records, not the consumer Voice inbox or a guaranteed full
  call-history export. [Voice log events](https://knowledge.workspace.google.com/admin/reports/voice-log-events)
  require a Voice subscription and appropriate administrator privileges. Consumer
  Gmail/Voice accounts are not supported. Workspace edition, Voice licensing,
  administrative role and API controls may constrain access. The security
  investigation tool has separate edition requirements; its availability does
  not prove API schema or completeness. No unsupported claim that Premier is
  required for this Reports endpoint is made. Google subscriptions may cost
  money even though this project is free.
- [activities.list](https://developers.google.com/workspace/admin/reports/reference/rest/v1/activities/list)
  documents `voice`, actor userKey filtering and pagination. Ring groups,
  transfers, withheld callers, deleted/renamed users and missed calls need
  documented semantics before claiming coverage. No fallback to scraping or
  Takeout is provided.
- [Audit retention](https://developers.google.com/workspace/admin/reports/reference/rest/v1/activities)
  is at most 180 days. Backfill cannot recover expired or unreported logs.
  Logs may arrive late: overlap catches only delays within the configured
  window; use targeted backfill for older delays. No promise of real-time sync.
- Failures leave the cursor unchanged; retrying replays safely using IDs, not an
  ever-growing Script Properties ledger. Existing owned events are patched with
  latest values. Deleted events/collisions fail the run for manual resolution.
  A calendar creation response lost before storing its ID can leave an orphan
  calendar; inspect calendars before repeating setup after that error. Calendar
  creation itself has no client-supplied idempotency key.
- [People connections](https://developers.google.com/people/api/rest/v1/people.connections/list)
  resolves only the installing account's saved contacts, not each audited user's
  address book, Directory, or Other Contacts. Exact international numbers only;
  no suffix matching or country guessing. Ambiguous matches use `Contact`,
  missing matches use `Unknown contact`. Contacts load into memory per run.
- Event titles may contain contact names. Calendar events are private,
  transparent, have no guests or reminders, and omit phone numbers. Calendar
  sharing, delegated access and domain policies still matter: private is not
  encryption. Do not share the calendar if contact identity is sensitive.
- No raw service exceptions, tokens, phone numbers or audit payloads are logged.
  Diagnostics return counts and allowlisted access-error codes/messages only. Properties contain cursor/calendar ID; no
  contact cache is persisted. Google still processes API calls and maintains
  its own platform logs; this project has no telemetry endpoint.
- [Apps Script quotas](https://developers.google.com/apps-script/guides/services/quotas)
  and API quotas apply, including execution time, daily trigger runtime, URL
  fetches and first-page People quota. Large tenants may exceed this minimal
  design. Runs stop at a four-minute budget between operations, keep their
  cursor and can replay; reduce backfill ranges. Permanent permission errors
  are not retried. Transient network errors, 429, 5xx and rate-limit 403 get up
  to five attempts; long Retry-After values abort for a later run.
- Revoke authorization in Google Account security to stop API access; run
  uninstall first. Delete the dedicated calendar manually only if you want to
  remove archived events. Reinstall in the same project to preserve identity.

## OAuth scopes

| Scope suffix | Purpose |
| --- | --- |
| `admin.reports.audit.readonly` | Read audit activity; API supplies no Voice-only scope. |
| `calendar.app.created` | Create/manage app-created secondary calendars only; avoids broad access to existing calendars. |
| `contacts.readonly` | Resolve saved contact names; no contact writes. |
| `script.scriptapp` | Manage this installer's triggers. |
| `script.external_request` | Authenticated REST calls to official Google API hosts. |

See [Calendar scopes](https://developers.google.com/workspace/calendar/api/auth).
No broad Calendar, Drive, Directory or Gmail permission is requested. REST calls
avoid additional advanced-service configuration. No web app deployment needed.

## Developers

Node 22+ (CI uses 24), no dependencies or installation step:

```sh
npm run check
```

This runs automated Node tests and a dependency-free baseline linter for syntax,
whitespace, JSON, scope policy and logging restrictions. Fixtures are explicitly
synthetic; see [test/fixtures](test/fixtures/README.md).

Optional official [clasp](https://developers.google.com/apps-script/guides/clasp):
create an Apps Script project first, enable Apps Script API in your account,
copy `.clasp.json.example` to `.clasp.json`, set its Script ID, then run `clasp
login` and `clasp push` from this directory. The root is `src`; tests/docs stay
local. Keep `.clasp.json` and login files out of commits. Never put OAuth tokens
in source. Browser installation above requires no CLI or paid tooling.

Contributions must follow [AGENTS.md](AGENTS.md). The next release needs official
schema evidence and licensed-tenant validation before claiming working live sync.
