# Reproduce the Gray County terrain rays

Run from this directory on Linux with Bash, Rust, GDAL development libraries, curl and GNU coreutils. The reference run used x86-64, Rust 1.100.1 and GDAL 3.10.3. Allow about 8 GB for 35 USGS GeoTIFFs and 170 MB for output. Set `TILES` to an absolute directory of already downloaded tiles for an offline run. Otherwise the commands download missing tiles to temporary storage.

```bash
set -euo pipefail
work=$(mktemp -d)
echo "Working directory $work"
TILES=${TILES:-"$work/dem"}
mkdir -p "$TILES" "$work/run"
ln -s "$TILES" "$work/tiles"
cp inputs/{roads,nodes,grids}.tsv "$work/run/"
while IFS=$'\t' read -r file bytes digest url; do
  path="$TILES/$file"
  if [[ ! -f "$path" ]]; then
    curl -fSL --retry 3 "$url" -o "$path.part"
    mv "$path.part" "$path"
  fi
  test "$(stat -c %s "$path")" = "$bytes"
  printf '%s  %s\n' "$digest" "$path" | sha256sum --check -
done < <(tail -n +2 inputs/tiles.tsv)
rustc --edition=2021 -O sight.rs -o "$work/sight"
(
  cd "$work"
  ./sight
  sha256sum --check <<'HASHES'
73eb0035c11eafe95c61c45e26250172f38e2475f4deb5424a14396c5ac545a4  run/traces.tsv
a4cee58dd889d3b760ed4852bc5e1c5377dfd10c39085b54c73daaed657d7af9  run/exclusions.tsv
HASHES
)
```

Keep the TSV rows in their original order. The zero-based row numbers identify roads, junctions and tiles. Only the tile manifest has a header.

- `roads.tsv` contains 1,985 Kansas NG911 segment IDs, prior uncovered length in meters, duplicate flag and ordered easting/northing pairs in NAD83 UTM zone 14N (EPSG 26914).
- `nodes.tsv` lists 955 shared endpoints, topology flag and incident road IDs suffixed with `_start` or `_end`.
- `grids.tsv` gives tile paths and upper-left grid corners in meters. The code expects the exact 10,012 × 10,012 north-up 1 m rasters in `tiles.tsv`. It converts elevation meters to feet using 0.3048 m/ft.
- `run/traces.tsv` contains 545,979 requests. Columns give R (road) or J (junction), its row number, observer and target road rows, observer reverse flag, station and test distance in feet, observer and target XY in meters, geometry flag and tile row or hold reason. Successful rows append five groups for lateral offsets 0, −2, +2, −4, +4 m. Each group gives endpoint rise, minimum signed clearance to a 2 ft object and to a 3.5 ft vehicle (all in feet), then the two positions of minimum clearance as fractions of the ray.
- `run/exclusions.tsv` gives the 16,545 excluded junction combinations by node, observer road, target road, distance in feet and reason.

These are raw historic terrain calculations. See [terrain and sight lines](../../docs/terrain-sight.md) for public sources, post-processing, additional holds, uncertainty and field review. This analysis cannot certify visibility.

## Rebuild the public map snapshot

Continue in the same shell after the Rust run. Use Python 3.10 or newer with GDAL bindings and allow another 200 MB for intermediate files.

```bash
cp link.py tally.py ../../data/gray-roads.geojson inputs/checks.csv "$work/"
cp -R inputs/{bridges,junctions,rebuilds} "$work/"
cp inputs/{lanes,longer-exceedances}.csv "$work/run/"
python3 "$work/link.py"
python3 "$work/tally.py"
python3 export.py "$work" "$work/gray-roads.geojson" "$work/screen.json"
cmp "$work/screen.json" ../../terrain/screen.json
```

The replay starts with the reviewed project, bridge, junction, lane and overlap records in `inputs/`. The lane inputs contain the 372 flagged comparisons and the eight matched starts that crossed the threshold. They do not recreate the entire external KDOT survey or the initial selection of those records. Bridge buffers include alternate coordinates and nearby structures across the county line. Only the 99 in-county inventory IDs get public markers.

`link.py` measures distances to each ray and records source holds. `tally.py` writes the decisions, scenario counts, feature priorities and field list under `$work/run`. `export.py` checks the original road order and geometry digest, then produces the compact map data. The comparison should be silent on an identical build. Review any differences before replacing a snapshot. Remove the temporary working directory after inspection.
