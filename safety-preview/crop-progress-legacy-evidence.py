"""Convert two pinned, visually reviewed USDA reports to regional observations.

The raw text reconciler stays quarantined. Conversion reopens the original PDF
bytes, reruns its identity/layout/row checks and requires the exact recorded
source review. A digest pins the record; it is not an approval signature or an
independent code review. No interpolation or field/obstruction inference.
"""
import copy
from datetime import datetime
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
import unittest

HERE = Path(__file__).resolve().parent
REVIEW_PATH = HERE / "crop-progress-legacy-review.json"
REVIEW_SHA256 = "156f91e13e23de78ce8e45de1dd14a82c219490eeff56a05f96b0c3bcb14ba34"


def load_module(name, filename):
    spec = importlib.util.spec_from_file_location(name, HERE / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


LEGACY = load_module("legacy_pilot", "crop-progress-legacy-pilot.py")
EVIDENCE = load_module("regional_evidence", "crop-progress-evidence.py")


def canonical(value):
    # JSON identity distinguishes booleans from integers and rejects NaN.
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def load_review(raw):
    if not isinstance(raw, bytes) or hashlib.sha256(raw).hexdigest() != REVIEW_SHA256:
        raise ValueError("Missing or changed pinned source-review record")
    review = json.loads(raw)
    if (review["status"] != "completed-source-transcription-review"
            or review["independentCodeReview"] is not False
            or [r["year"] for r in review["reports"]] != sorted(LEGACY.PINS)):
        raise ValueError("Source-review scope mismatch")
    for report in review["reports"]:
        year = report["year"]
        pin = LEGACY.PINS[year]
        expected_url = f"{LEGACY.BASE}{year}/{pin['file']}"
        if (report["sourceUrl"] != expected_url or report["sourceSHA256"] != pin["sha"]
                or report["page"] != 2 or len(report["columns"]) != pin["width"]
                or report["columns"][2] != "SW" or report["columns"][9] != "STATE"
                or [r["sourceLabel"] for r in report["rows"]] != list(pin["rows"])
                or report["weekEnding"] != datetime.strptime(pin["week"], "%B %d, %Y").date().isoformat()
                or report["publicationDate"] != datetime.strptime(pin["published"], "%B %d, %Y").date().isoformat()):
            raise ValueError("Source-review and extractor pins disagree")
    return review


def expected_candidates():
    reports = []
    for year, pin in sorted(LEGACY.PINS.items()):
        reports.append(dict(
            year=year, sourceURL=f"{LEGACY.BASE}{year}/{pin['file']}",
            sourceSHA256=pin["sha"], page=2,
            weekEndingText=pin["week"], publicationDateText=pin["published"],
            candidateRows=[dict(label=label, SW=values[2], STATE=values[9],
                                allColumns=list(values))
                           for label, values in pin["rows"].items()]))
    return dict(status="quarantined-text-reconciliation", reports=reports,
                visualTableReviewComplete=False, acceptedEvidenceRows=0,
                historicalCoverageVerified=False, fieldHeightObserved=False)


def build_observations(candidate, review_raw):
    review = load_review(review_raw)
    # Never accept a shortened/reordered/edited result, a changed geography,
    # previously promoted data, or any extra/unreviewed report or row.
    if canonical(candidate) != canonical(expected_candidates()):
        raise ValueError("Reconciled candidates differ from the complete pinned review scope")
    observations = []
    for report, source in zip(review["reports"], candidate["reports"]):
        for mapping, row in zip(report["rows"], source["candidateRows"]):
            # The two 2011 comparison columns are deliberately excluded.
            for column, geography in review["acceptedGeographies"].items():
                evidence = dict(
                    cropYear=report["year"], weekEnding=report["weekEnding"],
                    publicationDate=report["publicationDate"],
                    crop=mapping["crop"], stage=mapping["stage"], geography=geography,
                    status="reported", percent=row[column],
                    sourceUrl=report["sourceUrl"], sourceSHA256=report["sourceSHA256"],
                    sourceLocator=f"page 2, Crop Progress by District, {mapping['sourceLabel']}, {column} current-week percent")
                observations.append(EVIDENCE.validate(evidence))
    return dict(
        schemaVersion=1, status="reviewed-regional-source-observations",
        reviewManifestSHA256=REVIEW_SHA256,
        sourceReview=dict(reference=review["reviewReference"], recordedAt=review["recordedAt"],
                         reviewerRole=review["reviewerRole"], reviewType=review["reviewType"],
                         method=copy.deepcopy(review["method"])),
        acceptedEvidenceRows=len(observations), reportsReviewed=len(review["reports"]),
        observations=observations, sourceTranscriptionReviewComplete=True,
        independentCodeReviewComplete=False, historicalCoverageVerified=False,
        fieldDateObserved=False, fieldHeightObserved=False, obstructionObserved=False,
        releaseApproved=False, scope=review["scope"])


def convert(audit, raw_dir, review_raw):
    # Check review identity before parsing. Always reread pinned source bytes;
    # there is no CLI route that trusts a candidate JSON alone.
    load_review(review_raw)
    candidate = LEGACY.inspect(audit, raw_dir)
    result = build_observations(candidate, review_raw)
    result["pdfReadbackVerified"] = True
    return result


class Tests(unittest.TestCase):
    def setUp(self):
        self.review_raw = REVIEW_PATH.read_bytes()
        self.candidate = expected_candidates()

    def test_exact_regional_values_and_comparison_columns(self):
        result = build_observations(self.candidate, self.review_raw)
        values = {(r["cropYear"], r["crop"], r["geography"]): r["percent"]
                  for r in result["observations"]}
        self.assertEqual(values, {
            (2011, "winter-wheat", "US-KS-ASD-30"): 100,
            (2011, "winter-wheat", "US-KS"): 93,
            (2011, "corn", "US-KS-ASD-30"): 11,
            (2011, "corn", "US-KS"): 32,
            (2015, "winter-wheat", "US-KS-ASD-30"): 94,
            (2015, "winter-wheat", "US-KS"): 93,
            (2015, "corn", "US-KS-ASD-30"): 16,
            (2015, "corn", "US-KS"): 47,
        })
        self.assertEqual(result["acceptedEvidenceRows"], 8)
        self.assertEqual(len(result["observations"]), len(values))
        self.assertTrue(all(r["stage"] == ("silking" if r["crop"] == "corn" else "harvested")
                            for r in result["observations"]))
        self.assertFalse(result["independentCodeReviewComplete"])
        self.assertFalse(result["historicalCoverageVerified"])
        self.assertFalse(result["fieldHeightObserved"])
        self.assertFalse(result["releaseApproved"])

    def test_modified_review_requires_explicit_repin(self):
        for raw in (b"", self.review_raw + b" ",
                    self.review_raw.replace(b'"independentCodeReview": false',
                                            b'"independentCodeReview": true'),
                    self.review_raw.replace(b'"SW": "US-KS-ASD-30"', b'"SW": "Gray County"')):
            with self.subTest(raw_length=len(raw)), self.assertRaises(ValueError):
                build_observations(self.candidate, raw)

    def test_changed_identity_and_scope_rejected(self):
        for key, value in (("sourceSHA256", "0" * 64), ("sourceURL", "https://example.org/report.pdf"),
                           ("weekEndingText", "July 9, 2011"), ("page", 1), ("year", 2012)):
            bad = copy.deepcopy(self.candidate)
            bad["reports"][0][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                build_observations(bad, self.review_raw)
        for reports in (self.candidate["reports"][:1], self.candidate["reports"] * 2,
                        list(reversed(self.candidate["reports"]))):
            bad = dict(self.candidate, reports=reports)
            with self.assertRaises(ValueError):
                build_observations(bad, self.review_raw)

    def test_changed_values_comparisons_and_types_rejected(self):
        for key, value in (("SW", 12), ("STATE", 14), ("STATE", 49),
                           ("SW", 11.0), ("SW", True), ("label", "Corn Silking"),
                           ("allColumns", [1, 2, 11, 26, 46, 50, 55, 82, 80, 32, 14, 50])):
            bad = copy.deepcopy(self.candidate)
            bad["reports"][0]["candidateRows"][1][key] = value
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                build_observations(bad, self.review_raw)

    def test_prior_promotion_and_extra_rows_rejected(self):
        for key, value in (("acceptedEvidenceRows", 8), ("acceptedEvidenceRows", False),
                           ("visualTableReviewComplete", True), ("fieldHeightObserved", True)):
            bad = dict(self.candidate, **{key: value})
            with self.subTest(key=key), self.assertRaises(ValueError):
                build_observations(bad, self.review_raw)
        bad = copy.deepcopy(self.candidate)
        bad["reports"][0]["candidateRows"].append(bad["reports"][0]["candidateRows"][0])
        with self.assertRaises(ValueError):
            build_observations(bad, self.review_raw)

    def test_deterministic_and_raw_candidate_stays_quarantined(self):
        before = copy.deepcopy(self.candidate)
        a = build_observations(self.candidate, self.review_raw)
        b = build_observations(self.candidate, self.review_raw)
        self.assertEqual(canonical(a), canonical(b))
        self.assertEqual(canonical(before), canonical(self.candidate))
        for row in a["observations"]:
            EVIDENCE.validate(row)
            # One dated regional value cannot provide a bounded season window.
            self.assertNotEqual(EVIDENCE.threshold_bracket([row], 50)["status"],
                                "regional-observation-bracket")


if __name__ == "__main__":
    if sys.argv[1:] == ["--test"]:
        unittest.main(argv=[sys.argv[0]], verbosity=2)
    elif len(sys.argv) == 4 and sys.argv[1] == "--convert":
        result = convert(json.loads(Path(sys.argv[2]).read_text()), Path(sys.argv[3]),
                         REVIEW_PATH.read_bytes())
        print(json.dumps(result, indent=2, allow_nan=False))
    else:
        raise SystemExit("Use --test or --convert AUDIT_JSON RAW_PDF_DIR")
