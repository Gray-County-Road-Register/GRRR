# GRRR deployment ledger — 2026-12-05

## Scope and isolation
- Repository: Gray-County-Road-Register/GRRR.
- Dedicated Supabase organization and project display name: Gray County Watch.
- Project ref: loocovbqmvypvsjzdflu. Use only the GCW connection. Never target KVE, GLO or any unrelated database.
- Source commit: 73cf27a1a2d92714ed6dc7d4896251f9a99ebed9.
- The project name was intentionally left unchanged per owner instruction.

## Applied migrations
- 20261205134633_grrr_text_only_intake_baseline: five tables, RLS, two restricted RPCs, default paused intake. Source backend/schema.sql with explicit transaction wrappers omitted for the migration runner.
- 20261205134826_grrr_security_and_fk_indexes: revoke direct execution of platform RLS event-trigger function from public roles; three FK indexes. The ensure_rls event trigger remains enabled.
- Canonical migration copies are in supabase/migrations; backend/schema.sql is the historical baseline, not a separate migration to reapply.

## Verified live
- RLS on all five GRRR tables; anon/authenticated cannot write, cannot read private tables, and cannot execute either RPC. Published table readable.
- Paused enqueue returns closed. Intake enabled=false and daily_count=0.
- Security advisor: no warnings, four intentional INFO notices for deny-by-default tables. Performance advisor: no unindexed FK notices; new indexes unused as expected.
- grrr-intake v1 deployed ACTIVE with JWT verification on, using backend/intake.ts as index.ts and backend/validation.mjs. Deployed source byte-for-byte matches source commit: true. Bundle SHA-256: 7a5af0a8e3241969bc4812e202dc5fde115f67827e8d5e2ff17934b38dd712f2.
- Deployment metadata verified, not an HTTP end-to-end test. No secrets read or configured.

## Release gates outstanding
- Configure Turnstile secret in Supabase dashboard, never Git or chat. Verify correct hostname/action; keep GRRR_INTAKE_ENABLED=false until launch.
- Establish trusted gateway with rate limits and direct-origin bypass protection; do not disable JWT verification until a reviewed access strategy and tested controls are in place.
- Seed road IDs from authoritative geometry; do not admit unverified road segments.
- Authenticated moderator identity binding, decision workflow, retention, corrections and UI integration.
- Run validation tests and independent end-to-end security/functional acceptance; no live data or public submission until owner approval.
- Emergency stop: database intake_control.enabled=false and GRRR_INTAKE_ENABLED=false. Preserve public records. No separate staging project was provisioned.

No other Supabase projects changed.
