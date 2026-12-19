"""Reduce retained result.json cohorts to geometry, provenance and profile digests."""

import argparse
import hashlib
import json
import math
from pathlib import Path


def canonical(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def prepare(roots):
    batches, seen, tiles = [], set(), {}
    for path in sorted(p for root in roots for p in root.rglob("result.json")):
        raw = path.read_bytes()
        result = json.loads(raw)
        tile = result["asset"]
        name = tile["url"].split("/")[-1]
        if tiles.setdefault(name, tile) != tile:
            raise ValueError("Tile metadata conflict")
        pieces, lengths, gaps = [], [], []
        count = missing = parts = 0
        for road in result["roads"]:
            if road["roadId"] in seen:
                raise ValueError("Overlapping cohorts")
            seen.add(road["roadId"])
            for p in road["pieces"]:
                profile = {k: p[k] for k in ("lengthGridM", "knownGridM", "unknownGridM", "parts")}
                start = p.get("startXY", p["parts"][0]["endpoints"][0])
                end = p.get("endXY", p["parts"][-1]["endpoints"][1])
                pieces.append([start, end, hashlib.sha256(canonical(profile)).hexdigest()])
                lengths.append(p["lengthGridM"])
                gaps.append(p["unknownGridM"])
                for part in p["parts"]:
                    parts += 1
                    rows = part["profile"]["intervals"]
                    count += len(rows)
                    missing += sum(r["status"] == "unknown" for r in rows)
        batches.append(dict(tile=name, sourceId=result["sourceId"],
                            resultSHA256=hashlib.sha256(raw).hexdigest(),
                            selectionSHA256=result["selectionSHA256"],
                            roads=len(result["roads"]), pieces=pieces, parts=parts,
                            intervals=count, unknown=missing,
                            gridM=math.fsum(lengths), unknownM=math.fsum(gaps)))
    if not seen:
        raise ValueError("No retained profiles")
    batches.sort(key=lambda b: (b["tile"], b["selectionSHA256"]))
    return dict(tiles=tiles, batches=batches)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("roots", type=Path, nargs="+")
    p.add_argument("--output", type=Path, required=True)
    args = p.parse_args()
    args.output.write_bytes(canonical(prepare(args.roots)))
