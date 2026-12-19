# Photo evidence and retention

## Photo uploads

The browser reads supported photos up to 20 MB and 60 megapixels. JPEG, PNG, WebP, GIF, BMP and AVIF use the browser decoder. HEIC and HEIF have an on-device fallback. The form reads the date and GPS locally when available. Only a re-encoded still JPEG is sent as the photo. The original and filename stay on the device.

The browser limits previews to 1,600 pixels on the longest edge, about 2.1 megapixels and 500 KiB. Include `backend/normalize-photo.mjs` in both `grrr-intake` and `grrr-moderator` deployments. Both handlers decode the JPEG and re-encode pixels alone. If the result exceeds 500 KiB, they halve the dimensions up to twice before reserving storage. Only the final bytes are hashed and stored.

A confirmed photo rejection before admission leaves the form editable. A text-only receipt means GRRR accepted the report even though it could not confirm the photo. Never automatically resend a report after a timeout or missing receipt.

## Storage and review

- Private metadata table with RLS, no anonymous or authenticated table access; service role only.
- Parent observation must be published before separate photo approval. Pending metadata expires after 30 days; rejected parent starts a maximum seven-day retention window; approved compressed evidence has no expiration; approved originals expire 30 days after approval unless separately designated significant evidence by an authorized moderator.
- Rollback-only database tests verified unauthorized approval denial, unpublished parent denial, compressed permanence, original 30-day expiration, rejected parent deadline, and significant-original preservation. No synthetic records retained.

## Original activation checklist (historical)

Create **private** bucket `grrr-evidence` through the Supabase Storage API or Dashboard, with maximum object size 12 MiB and MIME type image/jpeg. Do not grant browser clients direct storage access. Avoid direct SQL inserts/deletes in storage schema; use Storage API.

Implement server-side image verification and quota-limited attachment admission after validated observation/Turnstile, transactional association and idempotency, moderator image viewing and separate approval controls, approved compressed-only public delivery, and an authenticated scheduled purge that deletes bytes via Storage API then marks metadata deleted. Expiration dates are not physical deletion. Test upload failure recovery, orphan cleanup, MIME spoofing, EXIF and image bounds, non-moderator denial, publication redaction, concurrent approval and purge. An original is never public by default.

The intake and photo switches are independent. Verify their live settings before troubleshooting a closed form.

## Retention verification — 2026-12-05
Scheduled every 15 minutes through pg_cron/pg_net and dedicated single-use authorization. Live synthetic 619-byte JPEG uploaded/read back, expired, removed through the Storage API, and verified absent before marking deleted. Synthetic metadata and temporary credential cleaned up; helper endpoint replaced with 410 response. Existing 3 approved pilot photographs preserved. Original upload workflow is not yet enabled.
