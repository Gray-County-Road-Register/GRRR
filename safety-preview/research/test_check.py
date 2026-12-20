import copy
import json
import unittest

from check import check, ROOT


class ReferenceTests(unittest.TestCase):
    def setUp(self):
        self.baseline = json.loads((ROOT / "baseline.json").read_text())
        self.summary = copy.deepcopy(self.baseline["weekly"])
        self.pilot = {"terrain": copy.deepcopy(self.baseline["terrain"]),
                      "cdl": {"pairedCoverage": self.baseline["pairedCoverage"],
                              "annual": copy.deepcopy(self.baseline["annual"])}}

    def test_aggregate_readback_and_mutation(self):
        self.assertEqual(check(self.summary, self.baseline, self.pilot), "Matched frozen pilot")
        self.pilot["cdl"]["annual"][0]["zeroPossibleNearby"] += 1
        with self.assertRaisesRegex(ValueError, "Frozen annual"):
            check(self.summary, self.baseline, self.pilot)

    def test_only_same_release_has_frozen_counts(self):
        self.summary["additionalUncertaintyM"]["0"]["junction"]["singleInside"] += 1
        with self.assertRaisesRegex(ValueError, "Frozen weekly"):
            check(self.summary, self.baseline)
        self.summary["source"]["releaseSHA256"] = "next"
        self.summary["additionalUncertaintyM"]["0"]["junction"]["outside"] -= 1
        self.assertIn("Different source revision", check(self.summary, self.baseline))
        self.summary["years"][0]["mapped"] -= 1
        with self.assertRaisesRegex(ValueError, "Year counts"):
            check(self.summary, self.baseline)

    def test_no_field_result_even_on_new_release(self):
        self.summary["source"]["releaseSHA256"] = "next"
        self.pilot["terrain"]["sightDistance"] = 99
        with self.assertRaisesRegex(ValueError, "engineering"):
            check(self.summary, self.baseline, self.pilot)
