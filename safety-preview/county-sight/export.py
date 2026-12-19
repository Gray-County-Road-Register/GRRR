"""Project the reviewed screening outputs to a public, static map snapshot.

Run with GDAL Python bindings. Only the enumerated public input columns are used.
This exports an approved analysis, without inferring new controls or changing heights.
"""

import argparse
import csv
import hashlib
import json
import math
from pathlib import Path

from osgeo import osr


def read(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        yield from csv.DictReader(f)


def crs(code):
    s = osr.SpatialReference()
    s.ImportFromEPSG(code)
    s.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
    return s


back = osr.CoordinateTransformation(crs(26914), crs(4269))


def pair(lon, lat):
    x, y = float(lon), float(lat)
    if not (-100.70 < x < -100.17 and 37.4 < y < 38.1):
        raise ValueError("Outside analysis bounds")
    return [round(y, 5), round(x, 5)]


def ends(row):
    return [
        pair(*back.TransformPoint(float(row[k + "_E_m"]), float(row[k + "_N_m"]))[:2])
        for k in "ab"
    ]


def build(root, geometry):
    run = root / "run"
    rows = {v["key"]: v for v in read(run / "screen.csv")}
    sha = hashlib.sha256(geometry.read_bytes()).hexdigest()
    if sha != "4bb0e02ddcef1527c02415bf179b97a8666f46fbbf542852460b9997ee6aba52":
        raise ValueError("Road geometry changed. Rerun and review the screen.")
    for i, g in enumerate(json.loads(geometry.read_bytes())["features"], 1):
        assert rows[f"R{i:04}"]["id"] == "ng911:" + g["properties"]["NGSEGID"]
    # Preserve exactly one peak nominal grade per road and distance, in its
    # actual tested direction. Equal magnitudes use the first station tested.
    peaks = {}
    for c in read(run / "cases.csv"):
        if c["hold_reason"] or c["location"][0] != "R":
            continue
        k = (c["location"], int(c["target_ft"]))
        if k not in peaks or abs(float(c["rise0_ft"])) > abs(
            float(peaks[k]["rise0_ft"])
        ):
            peaks[k] = c
    grades = [
        [k, d, round(float(c["rise0_ft"]), 2), *ends(c)]
        for (k, d), c in sorted(peaks.items())
    ]
    lines = []
    for r in read(run / "conflicts.csv"):
        a, b = (pair(r[m + "_lon"], r[m + "_lat"]) for m in ("eye", "target"))
        lines.append(
            [r["key"], int(r["target_ft"]), int(r["over_2ft"]), a, b, int(r["case_id"])]
        )
    # The full index is useful even where the observation window was too short.
    records = {}
    for k, r in sorted(rows.items()):
        records[k] = [
            r["name"] if k.startswith("J") else "",
            r["priority"],
            pair(r["lon"], r["lat"]),
            r["flags"].split("|") if r["flags"] else [],
            int(r["total"]),
            int(r["held"]),
            int(r["U"]),
            int(r["N"]),
        ]
    sites = []
    # Work limits are approximate and separate from the time-filtered crash study.
    work = json.loads((root / "rebuilds/rebuilds.geojson").read_text())["features"]
    for f in work:
        p = f["properties"]
        pts = f["geometry"]["coordinates"]
        if f["geometry"]["type"] == "Point":
            pts = [pts]
        key = p["id"]
        group = "future" if p["status"] == "Planned" else "work"
        sites.append(
            [
                key,
                group,
                p["route"] + " · " + p["project"],
                p["status"] + ". " + p["scope"] + ". " + p["limits"],
                [pair(*x) for x in pts],
            ]
        )
    actions = {
        p["site_id"]: p["action"] for p in read(root / "bridges/project_checks.csv")
    }
    for p in read(root / "bridges/bridge_audit.csv"):
        key = p["site_id"]
        notes = [p["kind"], p["crossing"], p["source"]]
        if p["built"]:
            notes.append("Built " + p["built"])
        if p["recon"]:
            notes.append("Work recorded " + p["recon"])
        if key in actions:
            notes.append("Plan record — " + actions[key])
        if p["diff_m"] and float(p["diff_m"]) > 5:
            notes.append("Check conflicting coordinates")
        sites.append(
            [
                "B" + key,
                "bridge",
                p["road"] + " · " + (p["local_id"] or key),
                ". ".join(notes) + ". Verify deck and approaches.",
                [pair(p["lon"], p["lat"])],
            ]
        )
    matched = {p["id"]: p for p in read(run / "longer-exceedances.csv")}
    for p in read(run / "lanes.csv"):
        group = "lane" if p["trigger"] == "lane_delta" else "slope"
        desc = f"DEM minus KDOT elevation change {float(p['error_ft']):+.3f} ft over {float(p['spacing_ft']):.1f} ft."
        if p["id"] in matched:
            group = "long"
            a = matched[p["id"]]
            desc += f" Same start at {float(a['early_ft']):.1f} ft gave {float(a['early_error']):+.3f} ft."
        if group == "slope":
            desc += " A constant slope error could reach 1 ft at 645 ft. Check a longer span."
        coords = [
            pair(*back.TransformPoint(float(p[k + "_e_m"]), float(p[k + "_n_m"]))[:2])
            for k in "ab"
        ]
        sites.append(
            [p["id"], group, p["route"] + " · " + p["object_id"], desc, coords]
        )
    for p in read(root / "checks.csv"):
        xy = pair(
            *back.TransformPoint(float(p["check_E_m"]), float(p["check_N_m"]))[:2]
        )
        sites.append(
            [
                "S%02d" % int(p["review_priority"]),
                "seam",
                p["reason"],
                p["tile_A"]
                + " / "
                + p["tile_B"]
                + ". Check overlap and ground support.",
                [xy],
            ]
        )
    assert len(records) == 2940 and len(lines) == 4028 and len(sites) == 519
    assert len({s[0] for s in sites}) == len(sites)
    assert all(math.isfinite(g[2]) for g in grades)
    return dict(
        version=1,
        asOf="2026-12-19",
        roadSha256=sha,
        records=records,
        grades=grades,
        lines=lines,
        sites=sites,
    )


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("county", type=Path)
    cli.add_argument("roads", type=Path)
    cli.add_argument("output", type=Path)
    args = cli.parse_args()
    data = build(args.county, args.roads)
    args.output.write_text(
        json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
        + "\n",
        encoding="utf8",
    )
