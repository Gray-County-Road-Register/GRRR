"""Offline FordGray DEM acquisition index for the GRRR candidate road plan.

CLI expects the corresponding catalog.json beside road-terrain-plan.json.
The input plan already partitions each ordered vertex pair by geographic
catalog rectangles. Fractions are local to each piece, never ground distances.
A whole-road candidate may still miss any or all road pixels. No downloads,
elevation comparisons, mosaics, reference overrides or road assessments.
"""
import argparse
from collections import Counter
from hashlib import sha256
import json
import math
from pathlib import Path
import re


PROJECT = "KS_StatewideFordGray_2018_A18"
BASE = f"https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/{PROJECT}/TIFF/"
CATEGORIES = ("single", "single-with-alternatives", "multiple-whole", "split-required", "unknown")


def _index(products):
    output = {}
    for item in products:
        key = item["sourceId"]
        if not isinstance(key, str) or not key.strip() or key in output:
            raise ValueError("Invalid or duplicate source ID")
        output[key] = item
    return output


def _tile(product):
    title, url = product["title"], product["downloadURL"]
    if PROJECT not in title and PROJECT not in url:
        return None
    match = re.fullmatch(r"USGS 1 Meter 14 (x\d+y\d+) " + PROJECT, title)
    if (not match or url != f"{BASE}USGS_1M_14_{match[1]}_{PROJECT}.tif"
            or product["format"] != "GeoTIFF"):
        raise ValueError("Unexpected FordGray identity or packaging")
    return match[1]


def _fraction(value):
    if type(value) not in (int, float) or not math.isfinite(value) or not 0 <= value <= 1:
        raise ValueError("Invalid line fraction")
    return value


def _category(whole, any_ids, unknown):
    if unknown:
        return "unknown"
    if not whole:
        return "split-required"
    if len(whole) > 1:
        return "multiple-whole"
    return "single" if len(any_ids) == 1 else "single-with-alternatives"


def build(plan, catalog):
    if (plan["schemaVersion"] != 1 or catalog["schemaVersion"] != 1
            or plan["countyFips"] != "20069" or catalog["countyFips"] != "20069"
            or plan["status"] != "catalog-rectangle-candidates-only"
            or catalog["catalogStatus"] != "candidate-inventory-only"
            or not plan["segments"]):
        raise ValueError("Expected Gray County candidate plan and catalog")
    products = _index(plan["candidateProducts"])
    source = _index(catalog["products"])
    if (len(source) != catalog["total"] or len(source) != plan["summary"]["catalogProducts"]
            or len(products) != plan["summary"]["roadCandidateProducts"]
            or any(source.get(key) != p for key, p in products.items())):
        raise ValueError("Catalog and plan candidates differ")
    tiles = {}
    names = set()
    for key, product in sorted(products.items()):
        name = _tile(product)
        if name is None:
            continue
        if name in names:
            raise ValueError("Multiple revisions of a FordGray tile require review")
        names.add(name)
        tiles[key] = dict(sourceId=key, tile=name, downloadURL=product["downloadURL"],
                          sizeInBytes=product["sizeInBytes"], wholeRoadIds=[], partialRoadIds=[],
                          touchOnlyRoadIds=[], pieceCount=0, overlapPieceCount=0)
    selected = set(tiles)
    counts, categories = Counter(), Counter()
    roads = {}
    for road in plan["segments"]:
        rid = road["roadId"]
        if not isinstance(rid, str) or not rid.startswith("ng911:") or rid in roads or not road["pieces"]:
            raise ValueError("Missing or duplicate road identity or missing geometry")
        whole, any_ids, touches = selected.copy(), set(), set()
        has_gap = has_overlap = outside = False
        pieces = []
        for vertex, piece in enumerate(road["pieces"]):
            if (piece["vertexIndex"] != vertex or type(piece["insideCatalogQuery"]) is not bool
                    or (vertex and piece["startLonLat"] != road["pieces"][vertex-1]["endLonLat"])):
                raise ValueError("Broken line sequence or invalid query flag")
            counts["linePieces"] += 1
            outside |= not piece["insideCatalogQuery"]
            piece_whole, piece_ids, overlapping = selected.copy(), set(), set()
            intervals = []
            last = 0
            gap = False
            for part in piece["intervals"]:
                start, end = _fraction(part["start"]), _fraction(part["end"])
                ids = part["sourceIds"]
                if (start != last or end <= start or not isinstance(ids, list)
                        or len(set(ids)) != len(ids) or not set(ids) <= products.keys()):
                    raise ValueError("Non-contiguous interval or invalid source references")
                last = end
                matches = selected.intersection(ids)
                gap |= not matches
                if len(matches) > 1:
                    overlapping.update(matches)
                piece_whole &= matches
                piece_ids.update(matches)
                counts["inputIntervals"] += 1
                counts["inputIntervalsWithOverlap"] += int(len(matches) > 1)
                counts["inputIntervalsWithGap"] += int(not matches)
                # Retain original cuts to make excluded-project transitions traceable.
                intervals.append({"start": start, "end": end, "sourceIds": sorted(matches)})
            if last != 1:
                raise ValueError("Incomplete line partition")
            point_contacts = []
            for contact in piece["touches"]:
                key = contact["sourceId"]
                if key not in products:
                    raise ValueError("Unknown corner contact")
                t = _fraction(contact["t"])
                if key in selected:
                    touches.add(key)
                    point_contacts.append({"t": t, "sourceId": key})
            for key in piece_ids:
                tiles[key]["pieceCount"] += 1
                tiles[key]["overlapPieceCount"] += int(key in overlapping)
            whole &= piece_whole
            any_ids.update(piece_ids)
            has_gap |= gap
            has_overlap |= bool(overlapping)
            counts["piecesWithGap"] += int(gap)
            counts["piecesWithOverlap"] += int(bool(overlapping))
            counts["piecesOutsideQuery"] += int(not piece["insideCatalogQuery"])
            state = _category(piece_whole, piece_ids, gap or not piece["insideCatalogQuery"])
            counts["piecesRequiringSplit"] += int(state == "split-required")
            pieces.append(dict(vertexIndex=vertex, status=state, intervals=intervals,
                               touches=point_contacts, insideCatalogQuery=piece["insideCatalogQuery"]))
        status = _category(whole, any_ids, has_gap or outside)
        categories[status] += 1
        counts["roadsWithGap"] += int(has_gap)
        counts["roadsWithOverlap"] += int(has_overlap)
        counts["roadsOutsideQuery"] += int(outside)
        for key in any_ids | touches:
            field = ("touchOnlyRoadIds" if key not in any_ids else
                     "wholeRoadIds" if key in whole and not outside else "partialRoadIds")
            tiles[key][field].append(rid)
        roads[rid] = dict(roadId=rid, status=status, wholeCandidateIds=sorted(whole) if not outside else [],
                          candidateIds=sorted(any_ids), hasOverlap=has_overlap, hasGap=has_gap,
                          outsideQuery=outside, pieces=pieces)
    if len(roads) != plan["summary"]["roads"] or counts["linePieces"] != plan["summary"]["linePieces"]:
        raise ValueError("Road inventory count mismatch")
    sizes = [tile["sizeInBytes"] for tile in tiles.values()]
    total = sum(sizes) if all(type(s) is int and s > 0 for s in sizes) else None
    summary = dict(counts, roads=len(roads), selectedProducts=len(tiles),
                   excludedProducts=len(products)-len(tiles), selectedDeclaredBytes=total,
                   roadsWithWholeCandidate=sum(bool(r["wholeCandidateIds"]) for r in roads.values()),
                   roadCategories={key: categories[key] for key in CATEGORIES})
    return dict(schemaVersion=1, countyFips="20069", project=PROJECT,
                status="same-project-catalog-rectangles-only", rasterCoverageVerified=False,
                roadGeometryVerified=False, relativeAccuracyVerified=False, rasterDownloads=0,
                summary=summary, sources=list(tiles.values()), segments=list(roads.values()),
                excludedSourceIds=sorted(products.keys()-selected))


def run(plan_path, catalog_path=None, roads_path=None):
    plan_path = Path(plan_path)
    raw = plan_path.read_bytes()
    catalog_raw = Path(catalog_path or plan_path.with_name("catalog.json")).read_bytes()
    plan = json.loads(raw)
    hashes = plan["sourceHashes"]
    if (hashes["catalogSha256"] != sha256(catalog_raw).hexdigest()
            or not re.fullmatch("[0-9a-f]{64}", hashes["roadsSha256"])):
        raise ValueError("Catalog hash mismatch or missing registry hash")
    if roads_path is not None and sha256(Path(roads_path).read_bytes()).hexdigest() != hashes["roadsSha256"]:
        raise ValueError("Road hash mismatch")
    result = build(plan, json.loads(catalog_raw))
    result["sourceHashes"] = dict(hashes, planSha256=sha256(raw).hexdigest())
    result["registryHashRechecked"] = roads_path is not None
    return result


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("plan", type=Path)
    cli.add_argument("--catalog", type=Path)
    cli.add_argument("--roads", type=Path)
    args = cli.parse_args()
    print(json.dumps(run(args.plan, args.catalog, args.roads), sort_keys=True, allow_nan=False))
