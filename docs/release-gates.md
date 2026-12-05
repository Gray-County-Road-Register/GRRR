# GRRR release gates — 2026-12-05

Deployment state: restricted; no public intake. Target only Gray County Watch (GCW), project loocovbqmvypvsjzdflu.

- Database: baseline, security hardening and moderator authorization applied. Thirteen rollback-only database functional checks passed; zero test records retained. Unknown moderator actor denied. Security advisors show only intentional deny-by-default informational notices.
- Edge functions: grrr-intake v1 and grrr-moderator v1 deployed, JWT verification on. Deployment source readback matches GitHub. No HTTP end-to-end acceptance claimed.
- Moderator console: moderator.html uses password authentication, an in-memory access token, explicit review/redaction and the protected moderator endpoint. No account registration or privileges granted. Owner creates a dedicated account via Supabase Auth, verifies identity and authorizes its exact UUID in grrr_moderators. Test authorized and unauthorized sessions, token expiry, logout and decision redaction before opening intake.
- Public reader: app.js reads only grrr_published using the public publishable key, paginates by ID and generates a live JSON download. The provisional geometry is not an accepted registry. Records are associated only by unique ng911:NGSEGID. No writes or submissions from the public preview.
- Road candidates: approved public-release NG911 catalog identified; actual county extract unavailable in the current environment. Obtain the public GeoJSON, verify permission, coverage and maintenance classification, run candidate tool, then stage inactive records. Do not infer public access from road geometry.
- Cloudflare Turnstile: owner reports secret already configured in Supabase. Do not print or retrieve the value. Verify matching site key/hostname/action and challenge replay rejection. Establish trusted rate limiting and direct-origin protection before disabling intake JWT verification.
- Keep database intake switch false until owner approval. No independent reviewer or live user challenge test completed.
- Automated source checks are configured in .github/workflows/source-checks.yml; passing CI is required but not sufficient for production release.
