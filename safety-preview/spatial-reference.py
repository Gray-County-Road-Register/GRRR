"""Owner-approved State Plane gate, WP1/WP3. No production reprojection.

Horizontal coordinates are explicitly XY; elevations are separate NAVD88
orthometric values, not transformed by a horizontal operation. Raw raster
values remain in their native grid. This helper does not certify source
lineage, continuous terrain, epoch suitability, or grid-to-ground distance.
"""
import json
import math
import unittest
from pyproj import CRS, __version__, proj_version_str, network
from pyproj.transformer import AreaOfInterest, TransformerGroup

TARGET = 6468
VERTICAL = 5703
# Broad pilot operation-search envelope, not a county boundary.
AOI = AreaOfInterest(-101.0, 37.3, -99.9, 38.1)


def inspect_operation(source_epsg):
    """Read-only local grid inventory; no implicit network or downloads."""
    if network.is_network_enabled():
        raise RuntimeError("Disable PROJ network for reproducible grid selection")
    group = TransformerGroup(CRS.from_epsg(source_epsg), CRS.from_epsg(TARGET),
                             always_xy=True, area_of_interest=AOI,
                             allow_ballpark=False, allow_superseded=False)
    missing = sorted({grid.short_name for op in group.unavailable_operations
                      for grid in op.grids if not grid.available})
    return group, {
        "sourceEPSG": source_epsg, "targetEPSG": TARGET,
        "pyprojVersion": __version__, "projVersion": proj_version_str,
        "axisOrder": "xy", "bestAvailable": group.best_available,
        "missingCandidateGrids": missing,
        "candidates": [{"name": t.description, "accuracyM": t.accuracy,
                        "definition": t.definition} for t in group.transformers]
    }


def evaluate_manifest(manifest, max_operation_accuracy_m):
    """Fail closed; only review matching source claims in this foundation.

    Manifest evidence is supplied by the caller; this routine cannot verify
    the truth of metadata. Accuracy is operation accuracy, not total error.
    An accepted gate is not a field-survey or design acceptance.
    """
    if (not isinstance(max_operation_accuracy_m, (int, float))
            or isinstance(max_operation_accuracy_m, bool)
            or not math.isfinite(max_operation_accuracy_m)
            or max_operation_accuracy_m < 0):
        raise ValueError("Explicit finite nonnegative operation accuracy budget required")
    reasons = []
    native = manifest.get("nativeHorizontalEPSG")
    documented = manifest.get("documentedHorizontalEPSG")
    if type(native) is not int or type(documented) is not int:
        reasons.append("missing-horizontal-crs")
    elif native != documented:
        reasons.append("conflicting-horizontal-lineage")
    if not isinstance(manifest.get("lineageEvidence"), str) or not manifest["lineageEvidence"].strip():
        reasons.append("missing-lineage-evidence")
    if manifest.get("containsElevations") is not False:
        if manifest.get("verticalEPSG") != VERTICAL or manifest.get("verticalUnits") != "m":
            reasons.append("unverified-vertical-crs-or-units")
        if not isinstance(manifest.get("verticalEvidence"), str) or not manifest["verticalEvidence"].strip():
            reasons.append("missing-vertical-evidence")
    if reasons:
        return None, {"status": "blocked", "reasons": reasons}
    group, report = inspect_operation(native)
    if not group.best_available or not group.transformers:
        reasons.append("best-operation-unavailable")
    else:
        chosen = group.transformers[0]
        if chosen.accuracy < 0 or chosen.accuracy > max_operation_accuracy_m:
            reasons.append("operation-accuracy-unknown-or-over-budget")
    report.update(status="blocked" if reasons else "operation-candidate",
                  reasons=reasons, maxOperationAccuracyM=max_operation_accuracy_m,
                  engineeringValidated=False, gridToGroundApplied=False)
    return (None if reasons else group.transformers[0]), report


def diagnostic():
    network.set_network_enabled(False)
    reports = [inspect_operation(code)[1] for code in (26914, 3744, 6468, 6469, 4326)]
    # Actual pilot metadata conflict; do not guess which horizontal datum wins.
    _, gate = evaluate_manifest({"nativeHorizontalEPSG": 26914,
                                 "documentedHorizontalEPSG": 3744,
                                 "lineageEvidence": "pilot GeoTIFF vs project report",
                                 "containsElevations": True}, 0.25)
    return {"purpose": "operation inventory; no real feature transformation",
            "operations": reports, "pilotGate": gate}


class GateTests(unittest.TestCase):
    def setUp(self):
        network.set_network_enabled(False)

    def manifest(self, code):
        return {"nativeHorizontalEPSG": code, "documentedHorizontalEPSG": code,
                "lineageEvidence": "synthetic fixture", "containsElevations": False}

    def test_crs_units_and_realization(self):
        self.assertEqual(CRS.from_epsg(TARGET).name, "NAD83(2011) / Kansas South")
        self.assertEqual(CRS.from_epsg(TARGET).axis_info[0].unit_name, "metre")
        self.assertEqual(CRS.from_epsg(6469).axis_info[0].unit_name, "US survey foot")
        self.assertEqual(CRS.from_epsg(VERTICAL).name, "NAVD88 height")

    def test_us_survey_foot_exchange(self):
        t, report = evaluate_manifest(self.manifest(6469), 0)
        self.assertEqual(report["status"], "operation-candidate")
        x, y = t.transform(1_000_000, 1_600_000, errcheck=True)
        # PROJ may use inverse/forward projection rather than direct scaling.
        # Allow 0.1 mm numerical residual, not a datum tolerance.
        self.assertAlmostEqual(x, 1_000_000 * 1200 / 3937, delta=0.0001)
        self.assertAlmostEqual(y, 1_600_000 * 1200 / 3937, delta=0.0001)
        self.assertGreater(abs(x - 1_000_000 * 0.3048), 0.5)
        self.assertFalse(report["engineeringValidated"])

    def test_conflict_fails_closed(self):
        m = self.manifest(26914)
        m["documentedHorizontalEPSG"] = 3744
        t, report = evaluate_manifest(m, 0.25)
        self.assertIsNone(t)
        self.assertIn("conflicting-horizontal-lineage", report["reasons"])

    def test_vertical_unknown_fails(self):
        m = self.manifest(TARGET)
        m["containsElevations"] = True
        t, report = evaluate_manifest(m, 0.25)
        self.assertIsNone(t)
        self.assertIn("unverified-vertical-crs-or-units", report["reasons"])

    def test_vertical_matching_metadata_still_not_certified(self):
        m = self.manifest(TARGET)
        m.update(containsElevations=True, verticalEPSG=VERTICAL,
                 verticalUnits="m", verticalEvidence="synthetic fixture")
        t, report = evaluate_manifest(m, 0)
        self.assertIsNotNone(t)
        self.assertFalse(report["engineeringValidated"])
        self.assertFalse(report["gridToGroundApplied"])

    def test_wgs84_ensemble_not_precision_control(self):
        t, report = evaluate_manifest(self.manifest(4326), 0.25)
        self.assertIsNone(t)
        self.assertEqual(report["status"], "blocked")

    def test_missing_grids_never_silent_fallback(self):
        group, report = inspect_operation(3744)
        if not group.best_available:
            t, gate = evaluate_manifest(self.manifest(3744), 10)
            self.assertIsNone(t)
            self.assertIn("best-operation-unavailable", gate["reasons"])
        else:
            self.assertTrue(report["candidates"])

    def test_invalid_accuracy_budget(self):
        for value in (None, True, -1, float("nan")):
            with self.assertRaises(ValueError):
                evaluate_manifest(self.manifest(TARGET), value)


if __name__ == "__main__":
    import sys
    if sys.argv[1:] == ["--diagnostic"]:
        print(json.dumps(diagnostic(), indent=2, allow_nan=False))
    elif sys.argv[1:] == ["--test"]:
        unittest.main(argv=[sys.argv[0]], verbosity=2)
    else:
        raise SystemExit("Use --test or --diagnostic")
