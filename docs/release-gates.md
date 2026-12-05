# GRRR public launch gates — 2026-12-05

Scope: Gray County Watch project loocovbqmvypvsjzdflu ONLY. Owner authorized public intake on 2026-12-05. Database switches are authoritative; browser flags enable the protected form.

## Verified
- 1,985 NG911 road features exactly match the source snapshot. All source status values are OPEN; all road-class fields are blank. All 1,985 segments authorized for moderated observations; eligibility does not establish public access, ownership, or county maintenance obligations.
- Pilot completed. At owner request all six submissions, five published records, six moderation decisions and three photographs removed; private Storage deletion verified. All 1,985 road records and three moderators preserved.
- Photo retention worker: private capability, expiring single-use tokens, five-item claim lease, actual Storage API deletion, exact object-absence verification. Cron scheduled every 15 minutes. Live synthetic JPEG upload/readback, expiry, actual deletion and metadata completion passed; fixture removed and temporary helper disabled. All pilot photos subsequently removed on owner instruction.
- Intake v8 requires HMAC-signed Worker envelope, fresh timestamp, nonce and body digest, Turnstile siteverify. Private atomic ledger denies replay, six per network/minute, thirty global/minute, twenty attempts per daily pseudonymous network bucket; existing daily admission cap 100. No raw IP stored. Rollback SQL tests passed. Photos endpoint v2 deployed.
- Gateway deployed and signed forwarding, CORS, and direct-bypass denial verified. Browser uses the protected /submit endpoint. Database text/photo gates, duplicate rejection, and photo reservation/finalization passed rollback tests.
- Security advisor: deny-by-default informational RLS notices; one pre-existing warning, leaked-password protection disabled. Enable for moderator accounts where plan supports it. Verify password strength and account access independently.

## Gateway setup (completed; retain for recovery)
1. Create a Cloudflare API token scoped to the GRRR account with Workers Scripts Edit; Workers account must have an active workers.dev subdomain. Obtain account ID. Use no global API key.
2. Generate a new cryptographically random 32-byte secret, represented as exactly 64 lowercase hex characters. Set it as GRRR_GATEWAY_SECRET in GRRR Supabase Edge Function secrets and GitHub repository Actions secrets. Never paste it into chat, commit it, or put it in config.js. Existing TURNSTILE_SECRET_KEY is separate and must remain in Supabase.
3. Add CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID to the same GitHub repository Actions secrets. Run the main-branch "Deploy protected GRRR intake gateway" workflow. Worker uses the public Supabase keys from config.js; no service role key in Cloudflare.
4. Record the deployed Worker HTTPS /submit URL. Validate preflight, malformed payload, direct unsigned origin denial with DB switch closed, valid signed request, challenge replay, rate limits and photo delivery. Do not enable anonymous public intake before these checks.
5. Owner authorized all source-open segments for moderated observations. No-trespassing guidance remains applicable.
6. Set public.grrr_intake_control.enabled and photo_enabled only after signed-path verification. Set browser gatewayUrl to the exact /submit endpoint and enable intake/photo flags. A genuine human Turnstile submission and moderator review remain the final live user acceptance test. GRRR_EMERGENCY_STOP=true is an optional additional Edge kill switch.

## Rollback
Close public intake by setting public.grrr_intake_control.enabled=false,photo_enabled=false where singleton, disable browser flags, optionally set GRRR_EMERGENCY_STOP=true, and preserve legitimate production records. Disable cron through its named job and maintenance control if retention fails. Never remove expired Storage metadata by direct SQL. Disable old/unused test endpoints. Original-file uploads remain intentionally disabled pending a separate bounded original-evidence implementation; compressed approved photos are supported.

## Operational verification
Monitor grrr_maintenance_control.last_run_at,last_deleted,last_failed and cron job history; inspect private failed/deleting claims. Keep retention source and applied SQL scripts in backend/. Never publish access tokens, secrets or raw IPs. Cloudflare per-location edge limits are supplemental to centralized database limits. UTC daily network pseudonym rotates at midnight; global minute and daily admission limits remain.
