# Anonymous intake staging and deployment

Status: source implementation only. No GRRR Supabase project or Turnstile widget is connected; live intake remains disabled. Do not deploy into KVE Core or any unrelated organization.

## Source components
- schema.sql: separate pending/public tables, RLS, explicit grants, active road allowlist, paused intake, atomic global accepted-submission quota and duplicate fingerprint, service-only enqueue/decision functions.
- validation.mjs: strict structured field validation, date checks, privacy/sensitive-content flags and exact normalized fingerprint. Flags are hints, not verdicts.
- validation.test.mjs: run `node backend/validation.test.mjs`.
- intake.ts: Deno/Supabase Edge Function handler; bounded JSON, fixed origin, server-side Turnstile hostname/action/freshness verification, service-only RPC, no logging of request content, fail closed. No AI or photo support yet.

## Staging setup
1. Owner creates separate GRRR Supabase organization/project, selects free tier if available, authorizes its integration. Confirm actual costs before paid resources.
2. Review schema, execute in isolated staging, inspect grants/RLS and run security advisors. Seed only independently validated stable road IDs. Do not enable intake.
3. Owner creates a managed Cloudflare Turnstile widget restricted to gray-county-road-register.github.io. Public site key may be in front-end config; secret goes directly into Edge Function secrets, never Git or chat. Widget action: grrr_observation. Test with provider test keys only in isolated staging, never production.
4. Deploy intake.ts as index.ts together with validation.mjs to a dedicated function (e.g. grrr-intake); public JWT verification disabled only for this function because Turnstile is verified in the handler. Set GRRR_INTAKE_ENABLED=false, use platform-provided server credentials. Verify legacy service role key availability; if disabled use supported secret-key flow after testing. Keep database intake_control.enabled false.
5. Enforce per-network burst/request quotas at a trusted edge or gateway before the function, including direct-origin bypass protection; test shared rural IPs, expiry and provider logs. CORS is not authentication. The SQL quota limits accepted submissions only, not request-processing costs. No network limit is implemented yet. Add retention jobs for pending/raw data, review logs, and duplicate hashes; decide durations before storing real submissions.
6. Build moderator-only authenticated service/UI with server-verified identity and role, least privilege, queue read and explicit reviewed/redacted content; never expose service key or accept caller-supplied moderator identity. Decision RPC is internal only. Implement authorized correction workflow, audit reason, and public aggregate reporting. Do not auto-publish. Add public record fetch from published table, not pending rows.
7. Connect frontend only after tests: accessible challenge, structured activity/severity fields, user consent, neutral error messages, no account, no photo upload. Confirm the display uses textContent not raw HTML. No rejected content or contributor identifier in public exports.
8. Verify direct anonymous table insert/update/delete and queue/audit reads fail, public published read succeeds, RPC access denied to anon/authenticated, valid human challenge goes to pending only, forged/replayed token fails, invalid road/date and oversize fail, duplicate and concurrent quota behavior, paused controls and upstream outage fail closed, moderator unauthorized requests fail. Verify no secret or raw IP in public responses/records. Test real mobile devices and screen readers. Review evidence bias and false positives.
9. Owner approves measured gate results and operational costs; enable backend, then public form. Roll back by disabling both flags, taking down submission UI and preserving approved public records.

## Deferred
Photos/private quarantine/metadata removal, near-duplicate image and text analysis, AI moderation, independent corroboration, anonymous receipt codes, correction UX and retention enforcement. AI is optional advisory only; do not send raw personal information to an external model. Text-only launch is contingent on steps above. No claim of completed security testing.

## References
https://supabase.com/docs/guides/functions/auth
https://supabase.com/docs/guides/functions/secrets
https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
