"""Source joins and conservative records holds. OGR distances in the terrain grid."""

import collections
import csv
import json
import math
import os
from pathlib import Path

from osgeo import ogr, osr

os.chdir(Path(__file__).resolve().parent)
ogr.UseExceptions()


def crs(i):
    s = osr.SpatialReference()
    s.ImportFromEPSG(i)
    s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    return s


t = osr.CoordinateTransformation(crs(4269), crs(26914))
inv = osr.CoordinateTransformation(crs(26914), crs(4269))


def geog(x, y):
    return tuple(round(v, 7) for v in inv.TransformPoint(x, y)[:2])


def pt(x, y):
    g = ogr.Geometry(ogr.wkbPoint)
    g.AddPoint_2D(float(x), float(y))
    return g


def line(ps):
    g = ogr.Geometry(ogr.wkbLineString)
    for x, y in ps:
        g.AddPoint_2D(float(x), float(y))
    return g


def items(path):
    return list(csv.DictReader(open(path)))


def serialize(name, rows):
    with open(name, "w") as f:
        w = csv.DictWriter(f, list(rows[0]), lineterminator="\n")
        w.writeheader()
        w.writerows(rows)


def join(ss):
    return "|".join(sorted(set(ss)))


def cells(g, r):
    x, X, y, Y = g.GetEnvelope()
    for i in range(math.floor((x - r) / 500), math.floor((X + r) / 500) + 1):
        for j in range(math.floor((y - r) / 500), math.floor((Y + r) / 500) + 1):
            yield i, j


idx = collections.defaultdict(set)
haz = []


def add(g, r, tag, kind):
    i = len(haz)
    for k in cells(g, r + 5):
        idx[k].add(i)
    haz.append((g, r, tag, kind))


def nearby(g, ext):
    hits = set()
    for c in cells(g, ext):
        hits.update(idx[c])
    return [h for h in sorted(hits) if haz[h][0].Distance(g) <= haz[h][1] + ext]


def make():
    roles = {z["site_id"]: z["action"] for z in items("bridges/project_checks.csv")}
    for z in items("bridges/bridges.csv") + items("bridges/buffer.csv"):
        p = pt(z["lon"], z["lat"])
        p.Transform(t)
        s = z["site_id"]
        change = z["recent"] == "1" or roles.get(s, "") in [
            "remove",
            "retain and repair",
            "repair and extend",
            "repair award",
            "construct",
        ]
        add(
            p,
            float(z["length_ft"] or "0") * 0.1524 + (100 if change else 50),
            "B" + s,
            "bridge_change" if change else "structure",
        )
    for f in json.load(open("rebuilds/rebuilds.geojson"))["features"]:
        z = f["properties"]
        p = ogr.CreateGeometryFromJson(json.dumps(f["geometry"]))
        p.Transform(t)
        kind = {
            "Planned": "future",
            "Funded, work unconfirmed": "funding",
            "Listed, completion unconfirmed": "local_grading",
        }.get(
            z["status"],
            "rebuild"
            if z["flag"] in ("Reconstruction", "Bridge replacement", "Bridge repair")
            else "surface_work",
        )
        add(
            p,
            180 if z["id"] == "W24" else 60 if kind == "rebuild" else 35,
            z["id"],
            kind,
        )
    for a in items("checks.csv"):
        i = int(a["review_priority"])
        add(
            pt(a["check_E_m"], a["check_N_m"]),
            25,
            "S%02d" % i,
            "seam" if i <= 6 else "disagreement" if i < 11 else "data_gap",
        )
    for r in items("run/lanes.csv"):
        p = line([(r[k + "_e_m"], r[k + "_n_m"]) for k in ["a", "b"]])
        add(p, 25, r["id"], r["trigger"])


def main():
    make()
    roads = [r.strip().split("\t") for r in open("run/roads.tsv")]
    nodes = items("junctions/junctions.csv")
    # Segment matches are coarse end-to-end metadata. The ray masks use the actual chord.
    record = []
    proj = []
    for kind, l in [("R", roads), ("J", nodes)]:
        for i, q in enumerate(l):
            if kind == "R":
                g = line(zip(q[3::2], q[4::2]))
                id = q[0]
            else:
                g = pt(q["source_lon"], q["source_lat"])
                g.Transform(t)
                id = q["id"]
            hits = nearby(g, 0)
            record.append(
                dict(
                    kind=kind,
                    i=i,
                    id=id,
                    ids=join(haz[k][2] for k in hits),
                    flags=join(haz[k][3] for k in hits),
                )
            )
            if kind == "R":
                proj.append(g)
    serialize("run/features.csv", record)
    refs = []
    for g, r, tag, k in haz:
        a = sorted(
            (g.Distance(q), i) for i, q in enumerate(proj) if g.Distance(q) < r + 210
        )
        refs.append(
            dict(
                ref=tag,
                reason=k,
                buffer_m=round(r, 2),
                closest_within_search_m=round(a[0][0], 1) if a else "",
                nearby_road_id=roads[a[0][1]][0] if a else "",
                in_buffer_ids=join(roads[i][0] for d, i in a if d <= r),
            )
        )
    serialize("run/joins.csv", refs)
    with open("run/hits.tsv", "w") as f:
        for l in open("run/traces.tsv"):
            v = l.split("\t", 11)
            g = line([v[7:9], v[9:11]])
            hits = nearby(g, 4.01)
            f.write(
                join(haz[h][3] for h in hits)
                + "\t"
                + join(haz[h][2] for h in hits)
                + "\n"
            )


if __name__ == "__main__":
    main()
