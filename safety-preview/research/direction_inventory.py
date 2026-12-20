"""Countywide NG911 centerline coverage. No verified movements or sight classifications."""
from collections import Counter
from itertools import permutations
import json

import numpy as np

from corners import MAX_DEVIATION, cross_corner, station
from panel import get_inputs, operation, project

STATIONS = (125, 150, 175)  # Same station sensitivity as the five-tile pilot, here on EPSG:6468.
SIDES = ("left", "right")
CATEGORIES = ("gradeConflict", "complexJunction", "shortPart", "geometryExcluded", *SIDES)


def _side(node, center, observer, target, distance):
    if node["grade"] == "conflicting_elevation_codes":
        return "gradeConflict"
    if len(node["legs"]) not in (3, 4):
        return "complexJunction"
    if observer is None or target is None:
        return "shortPart"
    if not cross_corner(center, observer, target, distance):
        return "geometryExcluded"
    # Looking inward along the observer chord, classify the other arm in grid E,N.
    dx, dy = center - observer
    tx, ty = target - center
    return "left" if dx * ty - dy * tx > 0 else "right"


def junctions(inputs, transform):
    """Yield local arm and directed pair records. Do not publish the point list."""
    segments = {s["id"]: s["parts"] for s in inputs["segments"]}
    if not segments or len(segments) != len(inputs["segments"]) or not inputs["nodes"]:
        raise ValueError("Empty or duplicate road inventory")
    seen_nodes, seen_ends = set(), set()
    centers = project(transform, [node["xy"] for node in inputs["nodes"]])
    for node, center in zip(inputs["nodes"], centers, strict=True):
        if (node["id"] in seen_nodes or len(node["legs"]) < 3 or
                node["grade"] not in ("unverified", "conflicting_elevation_codes")):
            raise ValueError("Invalid junction")
        seen_nodes.add(node["id"])
        arms = {}
        for leg in node["legs"]:
            segment, part, end = leg["id"], leg["part"], leg["end"]
            key = (segment, part, end)
            if (key in seen_ends or end not in ("start", "end") or segment not in segments
                    or type(part) is not int or not 0 <= part < len(segments[segment])):
                raise ValueError("Invalid or repeated NG911 part endpoint")
            seen_ends.add(key)
            path = project(transform, segments[segment][part])
            endpoint = path[0 if end == "start" else -1]
            if np.linalg.norm(endpoint - center) > .02 or not np.any(path != endpoint):
                raise ValueError("Mismatched or degenerate approach")
            arms[key] = {d: station(path, end, d) for d in STATIONS}
        pairs = {(i, j): tuple(_side(node, center, arms[i][d], arms[j][d], d)
                               for d in STATIONS) for i, j in permutations(arms, 2)}
        yield node["id"], arms, pairs


def inventory(inputs, transform):
    counts = Counter()
    degrees = Counter()
    reach = Counter()
    classes = {d: Counter() for d in STATIONS}
    for _, arms, pairs in junctions(inputs, transform):
        degrees[len(arms)] += 1
        counts["arms"] += len(arms)
        counts["orderedPairs"] += len(pairs)
        for k, d in enumerate(STATIONS):
            reach[d] += sum(stations[d] is not None for stations in arms.values())
            classes[d].update(status[k] for status in pairs.values())
        stable = {pair for pair, status in pairs.items()
                  if status[0] in SIDES and len(set(status)) == 1}
        observers = {i for i, _ in stable}
        counts["stablePairs"] += len(stable)
        counts["representedObservers"] += len(observers)
        counts["representedNodes"] += int(bool(stable))
        counts["nodesEveryObserver"] += int(len(observers) == len(arms))
    total = sum(n * degree * (degree - 1) for degree, n in degrees.items())
    if (counts["orderedPairs"] != total or
            any(c.total() != total or c["left"] != c["right"] for c in classes.values())):
        raise ValueError("Directed pair accounting mismatch")
    return {
        "nodes": sum(degrees.values()), "nodesByArmCount": dict(sorted(degrees.items())),
        **counts,
        "stations": [{"gridM": d, "armsReaching": reach[d],
                      "orderedPairs": {key: classes[d][key] for key in CATEGORIES}}
                     for d in STATIONS],
    }


def report():
    data = get_inputs()
    transform, crs = operation(6468)
    return {
        "schema": 1,
        "source": {k: data["source"][k] for k in ("roadItem", "roadsSHA256", "roadsExtracted")},
        "crs": crs, "segments": len(data["segments"]),
        "maxDeviationFromRightAngleDeg": MAX_DEVIATION, "minChordFraction": .9,
        "inventory": inventory(data, transform),
        "candidateOnly": True, "verifiedMovements": None, "fieldControl": None,
        "terrain": None, "sightDistance": None, "crashesJoined": False,
    }


if __name__ == "__main__":
    print(json.dumps(report(), indent=2, allow_nan=False))
