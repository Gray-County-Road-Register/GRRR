# GRRR intake integration

- Source road snapshot: commit fbf82d8f8c23964edc712891830c73735b394bc7, blob f78998c613b20ff20e383c7fa7c4e5b7b8038ff1. Imported 1,985 unique road IDs and names as inactive candidates on 2026-12-05; verified 0 active and public intake closed. Geometry remains hosted in GitHub Pages. No other project modified.
- Browser sends text and position only after explicit review, consent, and Turnstile challenge. JPEG remains local.
- Public config requires the matching Turnstile site key and intakeEnabled=true. Never commit the Turnstile secret or service-role credentials.
- Keep the DB intake switch and Edge Function environment switch off until road eligibility, real Turnstile verification, direct-origin abuse controls, and owner-approved acceptance are complete. Legacy anon JWT is public and must not be treated as an authorization barrier. Keep moderator authorization separate.
- CI checks all seven observation types against the backend validation contract and tests receipt handling with mocked responses. This does not establish browser or production HTTP acceptance.
