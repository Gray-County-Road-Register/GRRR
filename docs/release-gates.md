# GRRR public launch gates — 2026-12-05

Scope: Gray County Watch project loocovbqmvypvsjzdflu ONLY. Public intake remains closed at the database, Edge Function and browser layers.

## Verified
- 1,985 NG911 road features exactly match the source snapshot. All source status values are OPEN; all road-class fields are blank. Staged as provisional candidates, not verified public roads or county maintenance obligations. Active public road count remains zero until owner approves eligibility policy.
- Pilot completed. At owner request all six submissions, five published records, six moderation decisions and three photographs removed; private Storage deletion verified. All 1,985 road records and three moderators preserved.
- Photo retention worker: private capability, expiring single-use tokens, five-item claim lease, actual Storage API deletion, exact object-absence verification. Cron scheduled every 15 minutes. Live synthetic JPEG upload/readback, expiry, actual deletion and metadata completion passed; fixture removed and temporary helper disabled. All pilot photos subsequently removed on owner instruction.
- Intake v4 requires HMAC-signed Worker envelope, fresh timestamp, nonce and body digest, Turnstile siteverify. Private atomic ledger denies replay, six per network/minute, thirty global/minute, twenty attempts per daily pseudonymous network bucket; existing daily admission cap 100. No raw IP stored. Rollback SQL tests passed. Photos endpoint v2 deployed.
- Browser remains disabled and gateway URL empty. Gateway worker and rate-limit bindings committed, not yet deployed.
- Security advisor: deny-by-default informational RLS notices; one pre-existing warning, leaked-password protection disabled. Enable for moderator accounts where plan supports it. Verify password strength and account access independently.

## Owner setup for protected gateway
1. Create a Cloudflare API token scoped to the GRRR account with Workers Scripts Edit; Workers account must have an active workers.dev subdomain. Obtain account ID. Use no global API key.
2. Generate a new cryptographically random 32-byte secret, represented as exactly 64 lowercase hex characters. Set it as GRRR_GATEWAY_SECRET in GRRR Supabase Edge Function secrets and GitHub repository Actions secrets. Never paste it into chat, commit it, or put it in config.js. Existing TURNSTILE_SECRET_KEY is separate and must remain in Supabase.
3. Add CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID to the same GitHub repository Actions secrets. Run the main-branch "Deploy protected GRRR intake gateway" workflow. Worker uses the public Supabase keys from config.js; no service role key in Cloudflare.
4. Record the deployed Worker HTTPS /submit URL. Validate preflight, malformed payload, direct unsigned origin denial with intake env enabled but DB switch closed, valid signed request, challenge replay, rate limits and photo delivery. Do not enable anonymous public intake before these checks.
5. Owner selects whether all source-open candidate roads are eligible for moderated observations made from lawful access, or only manually verified public roads. Set active accordingly. Eligibility is not a legal access determination. Add no-trespassing guidance.
6. Set GRRR_INTAKE_ENABLED and GRRR_PHOTOS_ENABLED in the GRRR project only when gateway test is ready; DB enabled remains false until final acceptance. Configure browser gatewayUrl to exact /submit endpoint; turn flags on only after signed-path test. Final release: enable database switch and conduct real submission, moderation, publication and rollback test.

## Rollback
Close public intake by setting public.grrr_intake_control.enabled=false where singleton, disable browser and edge intake flags, and preserve legitimate production records. Disable cron through its named job and maintenance control if retention fails. Never remove expired Storage metadata by direct SQL. Disable old/unused test endpoints. Original-file uploads remain intentionally disabled pending a separate bounded original-evidence implementation; compressed approved photos are supported.

## Operational verification
Monitor grrr_maintenance_control.last_run_at,last_deleted,last_failed and cron job history; inspect private failed/deleting claims. Keep retention source and applied SQL scripts in backend/. Never publish access tokens, secrets or raw IPs. Cloudflare per-location edge limits are supplemental to centralized database limits. UTC daily network pseudonym rotates at midnight; global minute and daily admission limits remain.
