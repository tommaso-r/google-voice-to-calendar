# Maintainer guidance

Project: google-voice-to-calendar. Maintainer: Yacon. License: MIT.

- Read docs/SCHEMA.md first. The user explicitly requested a working experimental
  v0.1 after supplying live incoming/outgoing shapes and confirming the observed
  incoming duration and displayed minute. This supersedes the former blanket
  release gate for the narrow mapping described there. Do not claim that a
  published official Voice event schema was verified. Do not guess new event
  names, parameters, units, missed-call outcomes or call timestamp semantics.
- Keep runtime in src/, with no external servers, scraping, telemetry or paid
  dependencies. No secrets or real audit records in synthetic fixtures.
- Only official Google APIs and narrowly scoped OAuth permissions.
- Calendar titles may contain the contact name or fallback phone number at the
  user's explicit request. Never log raw API responses, contact names, phone
  numbers, request URLs, tokens or service exception text. Production sync logs
  contain only counts. The explicit diagnostic sample probe may return audit
  times, selected raw duration integers and run-local aliases; see README.
- Preserve locking, deterministic IDs, full pagination, overlapping windows and
  cursor commit only after successful completion. Backfill must not move cursor.
  resourceIds are not proven call IDs and must not be used to merge calls.
- Run `npm run check` before completing changes. It lints, tests and rebuilds
  dist/Code.gs, dist/Config.gs and the manifest. Keep the generated bundle current.
- Keep README status honest. Local mock tests do not establish live Calendar
  writes, tenant licensing, or official schema validity. Zero-duration records
  must not receive invented durations or be labeled missed without evidence.

- User presentation requirements: ↙ Entrata and ↗ Uscita, contact name or fallback
  number, event start/end and duration in the description. Keep settings in the
  separate Config file. minimumDurationMinutes defaults to 5; strictly shorter
  calls must not cause Calendar writes, exactly five minutes is included. This
  threshold is independent of triggerMinutes. Never silently delete previously
  imported events when a filter is changed.
