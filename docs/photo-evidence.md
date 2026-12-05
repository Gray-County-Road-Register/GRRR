# Photo evidence and retention

## Implemented
- Client-side JPEG normalization (maximum 500 KiB, 2,000-pixel longest edge initially; adaptive reduction). JPEG, PNG and WebP input; the local preview uses no remote image service. Browser decoding and EXIF stripping require device acceptance testing.
- Private metadata table with RLS, no anonymous or authenticated table access; service role only.
- Parent observation must be published before separate photo approval. Pending metadata expires after 30 days; rejected parent starts a maximum seven-day retention window; approved compressed evidence has no expiration; approved originals expire 30 days after approval unless separately designated significant evidence by an authorized moderator.
- Rollback-only database tests verified unauthorized approval denial, unpublished parent denial, compressed permanence, original 30-day expiration, rejected parent deadline, and significant-original preservation. No synthetic records retained.

## Required before upload activation
Create **private** bucket `grrr-evidence` through the Supabase Storage API or Dashboard, with maximum object size 12 MiB and MIME type image/jpeg. Do not grant browser clients direct storage access. Avoid direct SQL inserts/deletes in storage schema; use Storage API.

Implement server-side image verification and quota-limited attachment admission after validated observation/Turnstile, transactional association and idempotency, moderator image viewing and separate approval controls, approved compressed-only public delivery, and an authenticated scheduled purge that deletes bytes via Storage API then marks metadata deleted. Expiration dates are not physical deletion. Test upload failure recovery, orphan cleanup, MIME spoofing, EXIF and image bounds, non-moderator denial, publication redaction, concurrent approval and purge. An original is never public by default.

No public upload or storage retention claim until those gates pass. Intake remains disabled. Do not change another project.

## Retention verification — 2026-12-05
Scheduled every 15 minutes through pg_cron/pg_net and dedicated single-use authorization. Live synthetic 619-byte JPEG uploaded/read back, expired, removed through the Storage API, and verified absent before marking deleted. Synthetic metadata and temporary credential cleaned up; helper endpoint replaced with 410 response. Existing 3 approved pilot photographs preserved. Original upload workflow is not yet enabled.
