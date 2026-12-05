# Anonymous intake, evidence quality and moderation — proposed release gates

Status: requirements baseline; implementation and thresholds not yet validated. Intake stays disabled until gates pass. County participation is voluntary; public viewing remains account-free. All accepted observations and moderation policy are public; raw intake, security logs and reviewer access are restricted.

## Threat model and privacy
Prevent bots, flooding, replay, duplicates, fabricated observations/photos, personal accusations, malicious files, prompt injection and unauthorized publication. No contributor account, name, email, phone, persistent device fingerprint or travel history. Public observation IDs are random and not identity identifiers. Infrastructure may retain operational connection logs; disclose provider handling. Use short-lived abuse counters (prefer provider edge controls or rotating keyed network-derived tokens with expiration, no raw IP in registry); avoid treating shared networks as identities. No public exposure of rejected or raw sensitive submissions. No secrets in frontend/repository.

## Intake
- Server-validated human challenge (candidate Cloudflare Turnstile); check action/hostname and freshness, reject replay; accessible alternative/retry.
- Server-side request size limits, schema allowlist, idempotency, per-network and global quotas, burst limits, honeypot as signal, fail-closed on unavailable security controls, circuit breaker and moderator pause. Limits configurable and evaluated for shared rural networks.
- Required road segment or map position, observation date (not future), category, structured severity/extent where relevant, short factual narrative or structured observation, firsthand/official source classification, attestation of accuracy and no fabricated evidence. No arbitrary word-count minimum; no contact data.
- Validate known road geometry/jurisdiction, proximity and date plausibility; GPS optional and untrusted. A mismatch goes to review unless structurally impossible. Official evidence requires source link and human verification. No automatic fetching arbitrary user URLs. No emergency reporting.
- Exact normalized text and image hashes, perceptual similarity and segment/date/category matching; flag near duplicates, preserve genuinely distinct observations, do not infer different people from anonymous submissions. Repeated reports are not independent corroboration by default.

## Media
Private quarantine. Allow limited JPEG/PNG/WebP after real decoder validation; enforce byte/pixel/count limits, reject executable or malformed payloads, re-encode, strip EXIF/GPS and other metadata before publication; review faces, plates, addresses and other identifiers, redact or reject. Never serve originals publicly. Optional camera capture improves convenience but cannot prove authenticity. AI image detector or provenance metadata is a weak signal only; no claim of forensic authenticity. Retain originals only if necessary under documented short retention and restricted access; delete expired/unneeded data. Initial text-only release acceptable until media gates pass.

## Moderation
Rules first; AI optional, bounded, no external tools, no access to secrets, no publishing permission. Treat submitted text and images as untrusted data, never instructions. AI outputs constrained structured flags and reason codes, not rewritten evidence or invented facts. Check relevance, personal data, harassment, threats, unsupported allegations, commercial spam, contradictions, duplicates, possible synthetic evidence. AI flags alone do not prove fabrication; allow spelling/translation/format assistance, disallow invented events and synthetic documentary imagery. Preserve public factual observation, indicate any material redaction. No sentiment or political viewpoint as a criterion. Equal treatment for favorable and unfavorable records.
- Hard reject: invalid schema, failed human challenge, malicious upload, obvious spam/replay; give neutral reason and safe retry when appropriate.
- Hold for human review: personal identifiers, allegations, ambiguous location/date, potential fabrication, near duplicate, sensitive content, or AI uncertainty; no unreviewed publication of flagged records.
- Initially human approval for all otherwise valid records; automation prioritizes queue. Enable low-risk automatic publication only after measured calibration, documented approval and sampled audits. Public label remains reported, not verified. Official/corroborated status requires documented evidence and authorized review.
- Moderator-only authenticated access and least privilege; separate pending and published stores, no anonymous direct public writes. Server-controlled publication, public correction history, private decision logs with rule/model version, reason and timestamp. No public contributor identity or raw rejected text.
- Optional random receipt secret (store only hash) to privately check status or submit correction without account; no public linkage across contributors. No disclosure of sensitive abuse thresholds in client code.

## Acceptance tests before release
1. Anonymous legitimate submission accepted to queue; no account or identity fields; public view requires no login.
2. Direct write, forged/expired/replayed challenge, unauthorized publish and cross-record access rejected.
3. Flood/burst and oversized requests bounded; kill switch and quota exhaustion fail safely; shared network users can retry.
4. Invalid road/date/category rejected or flagged; simple valid short reports accepted. Identical image/text flagged, legitimate separate observations preserved.
5. Malformed files, disguised executable, decompression bomb, EXIF and visible private data handled; originals never public.
6. Prompt injection cannot change policy or publish; AI unavailable => manual review; ordinary AI-assisted text not automatically rejected.
7. Favorable and unfavorable equivalent observations receive same routing; false positives measured against labeled examples, review sampled after any future auto-publish.
8. No raw IP, account data or identifiers in public response/export; retention and deletion verified; receipt tokens unguessable.
9. Audit trail, corrections and moderator access verified; no private raw data committed to Git.
10. Monthly public aggregate moderation counts by neutral reason, suppress tiny cells where privacy requires; no public identities.

References: https://developers.cloudflare.com/turnstile/get-started/server-side-validation/ ; https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html ; https://www.nist.gov/publications/2024-nist-genai-pilot-study-text-text-evaluation-overview-and-results
