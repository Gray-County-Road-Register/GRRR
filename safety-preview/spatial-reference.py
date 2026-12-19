"""Owner-approved State Plane gate, WP1/WP3. No production reprojection.

Horizontal coordinates are explicitly XY; elevations are separate NAVD88
orthometric values, not transformed by a horizontal operation. Raw raster
values remain in their native grid. This helper does not certify source
lineage, continuous terrain, epoch suitability, or grid-to-ground distance.
"""
import json
import math
import unittest
from pyproj import Proj, CRS, __version__, proj_version_str, network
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


def compare_hypotheses():
    """Same synthetic UTM numeric pairs, different datum hypotheses.
    Difference is not an error bound or a resolution of the source lineage.
    """
    groups = [inspect_operation(code)[0] for code in (26914, 3744)]
    if any(not g.best_available or not g.transformers for g in groups):
        return {"status": "missing-operations", "samples": []}
    a, b = (g.transformers[0] for g in groups)
    # Synthetic regular grid within Gray County vicinity, not surveyed points.
    samples = []
    for lon in (-100.6, -100.4, -100.2):
        for lat in (37.5, 37.7, 37.9):
            x, y = Proj("EPSG:26914")(lon, lat, errcheck=True)
            p = a.transform(x, y, errcheck=True)
            q = b.transform(x, y, errcheck=True)
            if not all(math.isfinite(v) for v in (*p, *q)):
                raise ValueError("Nonfinite datum diagnostic")
            samples.append({"syntheticInputXY": [x, y],
                            "deltaEastingM": q[0]-p[0],
                            "deltaNorthingM": q[1]-p[1],
                            "separationM": math.dist(p, q)})
    return {"status": "synthetic-hypotheses-only", "samples": samples,
            "minSeparationM": min(s["separationM"] for s in samples),
            "maxSeparationM": max(s["separationM"] for s in samples),
            "sourceLineageResolved": False}


def point_combined_factor(lon, lat, ellipsoidal_height_m):
    """Local point factor for short horizontal distances only.
    Input is NAD83(2011) geodetic XY and explicit ellipsoidal height in metres.
    No implicit NAVD88 conversion or slope-distance reduction.
    NGS SPCS2022 Procedures p14 formula, applied to Kansas South SPCS83.
    """
    if not all(isinstance(v, (int, float)) and not isinstance(v, bool)
               and math.isfinite(v) for v in (lon, lat, ellipsoidal_height_m)):
        raise ValueError("Finite geodetic coordinates and ellipsoidal height required")
    if not (-101 <= lon <= -99.9 and 37.3 <= lat <= 38.1
            and -100 <= ellipsoidal_height_m <= 2000):
        raise ValueError("Outside bounded Gray County diagnostic domain")
    projection = Proj(CRS.from_epsg(TARGET))
    factors = projection.get_factors(lon, lat, errcheck=True)
    k = factors.meridional_scale
    if not math.isfinite(k) or not math.isclose(k, factors.parallel_scale,
                                              rel_tol=1e-8, abs_tol=0):
        raise ValueError("Invalid conformal projection scale")
    ellipsoid = CRS.from_epsg(TARGET).ellipsoid
    a = ellipsoid.semi_major_metre
    f = 1 / ellipsoid.inverse_flattening
    e2 = f*(2-f)
    radius = a*math.sqrt(1-e2)/(1-e2*math.sin(math.radians(lat))**2)
    hf = radius/(radius+ellipsoidal_height_m)
    combined = k*hf
    return {"gridScale": k, "heightFactor": hf, "combinedFactor": combined,
            "distortionPPM": (combined-1)*1e6,
            "groundPerGridM": 1/combined, "ellipsoidalHeightM": ellipsoidal_height_m,
            "status": "point-factor-only", "engineeringValidated": False}


def diagnostic():
    network.set_network_enabled(False)
    reports = [inspect_operation(code)[1] for code in (26914, 3744, 6468, 6469, 4326)]
    # Actual pilot metadata conflict; do not guess which horizontal datum wins.
    _, gate = evaluate_manifest({"nativeHorizontalEPSG": 26914,
                                 "documentedHorizontalEPSG": 3744,
                                 "lineageEvidence": "pilot GeoTIFF vs project report",
                                 "containsElevations": True}, 0.25)
    return {"purpose": "operation inventory; no real feature transformation",
            "operations": reports, "pilotGate": gate,
            "datumComparison": compare_hypotheses(),
            "syntheticPointFactor": point_combined_factor(-100.4, 37.7, 800)}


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

    def test_point_factor_height_and_inverse(self):
        zero = point_combined_factor(-100.4, 37.7, 0)
        elevated = point_combined_factor(-100.4, 37.7, 800)
        self.assertEqual(zero["heightFactor"], 1)
        self.assertLess(elevated["combinedFactor"], zero["combinedFactor"])
        self.assertAlmostEqual(elevated["combinedFactor"]*elevated["groundPerGridM"], 1)
        self.assertFalse(elevated["engineeringValidated"])

    def test_point_factor_rejects_missing_or_invalid_height(self):
        for h in (None, True, float("nan"), 10000):
            with self.assertRaises(ValueError):
                point_combined_factor(-100.4, 37.7, h)

    def test_hypotheses_never_resolve_lineage(self):
        report = compare_hypotheses()
        if report["status"] == "synthetic-hypotheses-only":
            self.assertEqual(len(report["samples"]), 9)
            self.assertFalse(report["sourceLineageResolved"])
            self.assertGreaterEqual(report["minSeparationM"], 0)
        else:
            self.assertEqual(report["samples"], [])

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
