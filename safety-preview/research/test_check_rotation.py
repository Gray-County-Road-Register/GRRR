import copy
import json
import unittest

from check_rotation import check, ROOT


class RotationReference(unittest.TestCase):
    def setUp(self):
        self.ref = json.loads((ROOT/"rotation-reference.json").read_text())

    def test_aggregate_and_source_readback(self):
        check(self.ref)
        for path in (("design","primary","eligiblePairs"),
                     ("aggregate","pooled","higher","summer"),
                     ("corners","byProfile","middleHigher","completePairs"),
                     ("roundedBounds","higher",0)):
            ref = copy.deepcopy(self.ref)
            row = ref
            for key in path[:-1]:
                row = row[key]
            row[path[-1]] += 100
            with self.assertRaises(ValueError):
                check(ref)
        self.ref["aggregate"]["cellsSHA256"]="unverified"
        with self.assertRaises(ValueError):
            check(self.ref)

    def test_repeat_ignores_query_time_only(self):
        ref = self.ref
        pins = json.loads((ROOT/"inputs.json").read_text())
        years = {int(y):v["manifest"] for b in pins["archives"] for y,v in b["years"].items()}
        manifests = [years[y] for y in range(2016,2026)]
        def artifact(obj):
            data = {k:copy.deepcopy(obj[k]) for k in ("design","roundedBounds","aggregate")}
            data.update(source=ref["source"],rasterManifests=manifests)
            data["aggregate"]["checkedAt"]="later"
            return data
        study = ref["cornerComparison"]
        repeat,followup = artifact(ref),artifact(study)
        corners = dict(aggregate=ref["corners"],onePixelSensitivity=study["onePixelSensitivity"],
                       terrain=dict(pilot=pins["dem"],datum=dict(status="blocked")),
                       stationGridM=150,radiusGridM=50,angleDeviationDegrees=20,
                       minHigh=.5,maxLow=.1,crashesJoined=False,clearance=None,
                       rasterManifests=manifests)
        check(ref,repeat,corners,followup)
        corners["crashesJoined"]=True
        with self.assertRaises(ValueError):
            check(ref,repeat,corners,followup)
        corners["crashesJoined"]=False
        followup["aggregate"]["cellsSHA256"]="changed"
        with self.assertRaises(ValueError):
            check(ref,repeat,corners,followup)
