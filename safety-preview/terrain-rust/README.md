# GRRR terrain processing

The Rust library walks the raster grid, preserves masked and out-of-bounds intervals, computes relative elevations and evaluates terrain-only rays. Python retains Rasterio, projection, source verification, cohort selection and report generation. No source data, road classifications or map changes ship in this directory.

From the repository root, with Rust stable and Python 3.12 in a virtual environment, run

```sh
python -m pip install rasterio==1.4.3 numpy==2.2.6 pyproj==3.7.2
python -m pip install ./safety-preview/terrain-rust
cargo test --release --locked --manifest-path safety-preview/terrain-rust/Cargo.toml
GRRR_TERRAIN_ENGINE=rust python safety-preview/terrain-profile.py --test
GRRR_TERRAIN_ENGINE=rust python safety-preview/pinned-tile-road-batch.py --test
GRRR_TERRAIN_ENGINE=rust python -m unittest discover -s safety-preview -p 'test_relative_*.py'
```

The default mode uses the installed extension and retains Python for environments without it. Set `GRRR_TERRAIN_ENGINE=python` to force the reference or `rust` to require the extension. Errors from an installed engine propagate.

## December 17 comparison

Two local passes in opposite orders on one AMD EPYC 9V74 host, release build, one process per test. The two-pass medians use predownloaded, checksum-verified USGS tiles and projected road coordinates from the 22 retained batches through #96 at `405c8eb`. Source acquisition, reprojection, installation and final file writes are excluded. Timings vary with disk and cache state.

| Stage | Python | Rust adapter | Speedup |
| --- | ---: | ---: | ---: |
| Read and profile 1,388 road segments on 15 tiles | 21.48 s | 14.77 s | 1.45× |
| Same work including canonical JSON and SHA-256 | 24.75 s | 18.03 s | 1.37× |
| D Road relative model and 3,520 rays, excluding raster reads | 601 ms | 33 ms | 18.38× |

Both engines reproduced the retained digests for 4,945 pieces and 1,175,547 intervals, including 5,204 unknowns. All five offsets and both targets gave identical reports. In a separate check, 12 survey pairs gave the same results in both implementations. At 42–188 ft spacing, the largest deviation outside the modeled difference interval was 0.2194 ft. The numeric XY comparison retains the EPSG:3744 versus EPSG:26914 caveat in [the original study](../../docs/relative-road-elevation.md). It does not establish on-road accuracy or authorize visibility findings.

To repeat, supply nonoverlapping extracted cohort folders containing the retained result.json files, local TIFFs named as in the USGS URLs, and the #73 samples.json for the optional checkpoint check. The scripts make no downloads. Run from this directory with the variables set to your file paths.

```sh
python prepare.py "$COHORTS" --output selection.json
python benchmark.py selection.json "$TILES" --output replay.json
python checkpoints.py "$SAMPLES" "$TILES" --output checks.json
```

Compare the selection digest with [the recorded run](benchmark-results.json). The timed profile comparison checks each output against the retained cohort digest. File integrity and software parity do not independently qualify the roadway, elevations or the latest candidate selections.
