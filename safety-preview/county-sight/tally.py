"""Serialize trace bounds, decision scenarios and field indexes. Run with system GDAL."""

from collections import Counter, defaultdict

from link import Path, csv, geog, items, join, json, line, math, os, serialize

os.chdir(Path(__file__).resolve().parent)
D = Path("run")
rd = [r.strip().split("\t") for r in open(D / "roads.tsv")]
nodes = items("junctions/junctions.csv")
src = json.load(open("gray-roads.geojson"))["features"]
grids = [Path(r.split("\t")[0]).stem for r in open(D / "grids.tsv")]
stations = (250, 360, 495, 645)
rkey = lambda m, x: m + str(int(x) + 1).zfill(4)


def arr(s):
    return set(s.split("|")) if s else set()


records = {}
stats = defaultdict(Counter)
bests = {}
rays = []
for vv in items(D / "features.csv"):
    m = vv["kind"]
    i = int(vv["i"])
    k = rkey(m, i)
    if m == "R":
        a = rd[i]
        assert a[0] == vv["id"] == "ng911:" + src[i]["properties"]["NGSEGID"]
        p = src[i]["properties"]
        name = p["LABEL"]
        surface = p["SURFACE"]
        g = line(zip(a[3::2], a[4::2]))
        l = g.Length() / 0.3048
        xy = g.Value(g.Length() / 2).GetPoint()[:2]
        loc = geog(*xy)
        dup = a[2] == "1"
        gap = float(a[1]) > 1e-7
        geom = src[i]["geometry"]
    else:
        p = nodes[i]
        name = p["name"]
        surface = p["surfaces"]
        loc = float(p["lon"]), float(p["lat"])
        geom = {"type": "Point", "coordinates": loc}
        l = None
        dup = any(vv["id"] == s["id"] for s in items("junctions/topology_flags.csv"))
        gap = False
    flags = arr(vv["flags"])
    refs = arr(vv["ids"])
    if gap:
        flags.add("prior_gap")
    if dup:
        flags.add("alignment")
    records[k] = dict(
        meta=dict(
            key=k,
            id=vv["id"],
            name=name,
            surface=surface or "",
            lon=loc[0],
            lat=loc[1],
            length_grid_ft=round(l, 1) if l != None else "",
        ),
        flags=flags,
        refs=refs,
        counts=Counter(),
        geom=geom,
    )
for s in open(D / "exclusions.tsv"):
    j, i, k, d, why = s.strip().split("\t")
    records[rkey("J", j)]["counts"][why] += 1


# Every offset must clear the allowance on the same side for a definite result.
def classify(lo, hi, e):
    if hi < -e - 0.000001:
        return "N"
    if lo > e + 0.000001:
        return "P"
    return "U"


def take(k, sortkey, detail):
    if k not in bests or bests[k][0] > sortkey:
        bests[k] = (sortkey, detail)


out = open(D / "cases.csv", "w")
ww = csv.writer(out, lineterminator="\n")
cols = "case_id location observer_arm target_arm observer_from observer_ft target_ft a_E_m a_N_m b_E_m b_N_m tile_or_gap rise0_ft rise_min_ft rise_max_ft obj_min_ft obj_max_ft eye_min_ft eye_max_ft hold_reason obj_states eye_states refs".split()
ww.writerow(cols)
for n, (s, h) in enumerate(
    zip(open(D / "traces.tsv"), open(D / "hits.tsv"), strict=True), 1
):
    a = s.rstrip().split("\t")
    m, i, u, v, back, sta, d = a[:7]
    k = rkey(m, i)
    r = records[k]
    c = r["counts"]
    c["total"] += 1
    c["n" + d] += 1
    flags, refs = h.rstrip("\n").split("\t")
    fl = arr(flags)
    if a[11] == "1":
        fl.add("alignment")
    if len(a) == 13:
        fl.add(a[12])
    r["flags"] |= fl
    r["refs"] |= arr(refs)
    held = join(fl - {"future"})
    if held:
        c["held"] += 1

    fromkey, tokey = rkey("R", u), rkey("R", v)
    vals = [""] * 7
    codes = ["---", "---"]
    if len(a) == 13:
        c["missing"] += 1
        code = a[12]
        c[code] += 1
        status = "missing"
    else:
        assert len(a) == 38
        c["tested"] += 1
        code = grids[int(a[12])]
        z = list(map(float, a[13:]))
        dz = z[0::5]
        ob = z[1::5]
        ve = z[2::5]
        vals = [dz[0], min(dz), max(dz), min(ob), max(ob), min(ve), max(ve)]
        codes = [
            "".join(classify(lo, hi, e) for e in (0.5, 1, 2))
            for lo, hi in (vals[3:5], vals[5:7])
        ]
        use = 0 if m == "R" else 1
        var = ve if use else ob
        lo, hi = min(var), max(var)
        status = codes[use][1]
        c["raw_" + status] += 1
        if not held:
            c["screened"] += 1
            c[status] += 1
            if codes[use][2] == "N":
                c["strong"] += 1
            if lo < 0 < hi:
                c["offset_sign"] += 1
            if var[0] < 0:
                c["center_intrusion"] += 1
        if status == "N":
            c["held_negative" if held else "negative_" + d] += 1
        key0 = (
            int(bool(held)),
            {"N": 0, "U": 1, "P": 2}[status],
            int(d) if status == "N" else 0,
            hi if status == "N" else lo,
            n,
        )
        worst = min(range(5), key=lambda q: var[q])
        frac = z[5 * worst + 3 + use]
        if k not in bests or bests[k][0] > key0:
            x, y, bx, by = map(float, a[7:11])
            xv = bx - x
            yv = by - y
            off = (0, -2, 2, -4, 4)[worst]
            ll = math.hypot(xv, yv)
            ix, iy = geog(x + frac * xv - off * yv / ll, y + frac * yv + off * xv / ll)
            take(
                k,
                key0,
                dict(
                    case_id=n,
                    case_status="hold" if held else status,
                    from_arm=fromkey,
                    to_arm=tokey,
                    observer_from="end" if back == "1" else "start",
                    observer_ft=sta,
                    target_ft=d,
                    low_ft=round(lo, 3),
                    high_ft=round(hi, 3),
                    offset_m=off,
                    check_lon=ix,
                    check_lat=iy,
                    eye_lon=geog(x, y)[0],
                    eye_lat=geog(x, y)[1],
                    target_lon=geog(bx, by)[0],
                    target_lat=geog(bx, by)[1],
                ),
            )
        if status == "N" and not held:
            x, y, bx, by = map(float, a[7:11])
            a1 = geog(x, y)
            a2 = geog(bx, by)
            rays.append(
                dict(
                    case_id=n,
                    key=k,
                    name=r["meta"]["name"],
                    from_arm=fromkey,
                    to_arm=tokey,
                    observer_from="end" if back == "1" else "start",
                    observer_ft=sta,
                    target_ft=d,
                    lo_ft=round(lo, 4),
                    hi_ft=round(hi, 4),
                    over_2ft=int(hi < -2.000001),
                    eye_lon=a1[0],
                    eye_lat=a1[1],
                    target_lon=a2[0],
                    target_lat=a2[1],
                )
            )
    for target, states in zip(("object", "vehicle"), codes):
        if m == "J" and target == "object":
            continue
        for e, state in zip((0.5, 1, 2), states):
            key = m, target, int(d), e
            stats[key]["total"] += 1
            if state == "-":
                stats[key]["missing"] += 1
            elif held:
                stats[key]["record_hold"] += 1
            else:
                stats[key][state] += 1
    ww.writerow(
        [
            n,
            k,
            fromkey,
            tokey,
            "end" if back == "1" else "start",
            sta,
            d,
            *a[7:11],
            code,
            *vals,
            held,
            *codes,
            refs,
        ]
    )
out.close()
print(n, len(rays))
serialize(D / "conflicts.csv", rays)
scenario = []
for (m, target, d, e), c in sorted(stats.items()):
    assert c["total"] == sum(c[v] for v in ["missing", "record_hold", "P", "U", "N"])
    scenario.append(
        dict(
            type=m,
            target=target,
            ft=d,
            allowance_ft=e,
            **{v: c[v] for v in ["total", "missing", "record_hold", "P", "U", "N"]},
        )
    )
serialize(D / "scenarios.csv", scenario)
props = list(next(iter(bests.values()))[1])
summ = []
geo = []
for k, r in records.items():
    c = r["counts"]
    f = r["flags"]
    a = r["meta"]
    m = k[0]
    if c["N"]:
        f.add("terrain")
    if c["offset_sign"]:
        f.add("offset_sign")
    if c["U"]:
        f.add("uncertain")
    if c["short_leg"] or (m == "R" and not c["n645"]):
        f.add("short")
    if not c["total"]:
        f.add("no_test")
    if c["strong"]:
        f.add("stress")
    if m == "J" and not c["n645"]:
        f.add("incomplete_645")
    tags = []
    if f & {
        "bridge_change",
        "rebuild",
        "lane_delta",
        "disagreement",
        "prior_gap",
        "data_gap",
    }:
        tags.append("changed or conflicting records")
    if c["N"]:
        tags.append("terrain intrusion")
    if "structure" in f:
        tags.append("crossing")
    if f & {"seam", "split_tile", "alignment", "no_test", "cell_gap"}:
        tags.append("source or geometry")
    if f & {"surface_work", "local_grading", "funding"}:
        tags.append("project")
    if "slope_watch" in f:
        tags.append("distance sensitivity")
    if c["offset_sign"]:
        tags.append("offset sensitivity")
    if not tags and f & {"short", "uncertain", "incomplete_645"}:
        tags.append("limited")
    priority = (
        "P1"
        if c["N"]
        or f
        & {
            "bridge_change",
            "rebuild",
            "lane_delta",
            "disagreement",
            "prior_gap",
            "data_gap",
        }
        else "P2"
        if any(v != "limited" for v in tags)
        else "P3"
        if tags
        else "Base"
    )
    z = bests[k][1] if k in bests else dict.fromkeys(props, "")
    row = dict(
        **a,
        priority=priority,
        why=" | ".join(tags),
        flags=join(f),
        refs=join(r["refs"]),
        **{
            v: c[v]
            for v in "total tested missing held screened P U N strong held_negative offset_sign center_intrusion n250 n360 n495 n645 negative_250 negative_360 negative_495 negative_645 split_tile prior_gap angle short_leg".split()
        },
        **z,
    )
    summ.append(row)
    geo.append(dict(type="Feature", geometry=r["geom"], properties=row))
summ.sort(
    key=lambda z: (
        {"P1": 1, "P2": 2, "P3": 3, "Base": 4}[z["priority"]],
        -int(bool(z["negative_250"])),
        -int(bool(z["strong"])),
        -z["N"],
        z["key"],
    )
)
serialize(D / "screen.csv", summ)
serialize(D / "field.csv", [x for x in summ if x["priority"] != "Base"])
json.dump(
    dict(type="FeatureCollection", features=geo),
    open(D / "screen.geojson", "w"),
    separators=(",", ":"),
)
for m in "RJ":
    b = [q for q in summ if q["key"][0] == m]
    print(m, Counter(v["priority"] for v in b))
    print(
        "features",
        len(b),
        {
            v: sum(bool(q[v]) for q in b)
            for v in "total tested screened U N strong n645 held offset_sign center_intrusion negative_250 negative_360 negative_495 negative_645".split()
        },
    )
    print(
        "cases",
        {
            v: sum(q[v] for q in b)
            for v in "total tested screened P U N strong held missing offset_sign".split()
        },
    )
    print("flags", Counter(y for q in b for y in arr(q["flags"])))
