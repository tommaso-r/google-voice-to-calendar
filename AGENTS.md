# Maintainer guidance

Project: google-voice-to-calendar. Maintainer: Yacon. License: MIT.

- Read docs/SCHEMA.md first. Never guess Voice event names, parameter keys,
  units, outcome semantics or call timestamps. Do not remove the release gate
  until the checklist has been completed against official Google documentation.
- Keep runtime in src/, with no external servers, scraping, telemetry or paid
  dependencies. No secrets, real audit records or real contacts in fixtures.
- Use only official Google APIs and narrowly scoped OAuth permissions.
- Never log raw API responses, contact names, phone numbers, request URLs,
  tokens or service exception text. Return sanitized codes and aggregate counts.
- Preserve locking, deterministic IDs, full pagination, overlapping windows and
  cursor commit only after successful completion. Backfill must not move cursor.
- Run `npm run check` before completing changes. Tests use synthetic records and
  internal call contracts; never label internal objects as official API payloads.
- Keep README status honest. Local mock tests do not establish tenant access,
  licensing, schema validity, or successful live synchronization.
