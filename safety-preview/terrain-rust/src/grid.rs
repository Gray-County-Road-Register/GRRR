//! Conservative 1 m pixel support for one projected GRRR chord.
//! The Python adapter supplies a clipped window with a one-cell halo. Pixel
//! coordinates remain global so window offsets cannot perturb boundary tests.
const EPS: f64 = 1e-8;
type Point = (f64, f64);
type Index = (i64, i64);

pub struct Window<'a> {
    pub origin: Index,         // column, row
    pub shape: (usize, usize), // height, width
    pub values: &'a [u8],      // native-endian doubles in row-major order
    pub mask: &'a [u8],
}

impl Window<'_> {
    fn validate(&self) -> Result<(), &'static str> {
        let count = self.shape.0.checked_mul(self.shape.1);
        if count != Some(self.mask.len())
            || self.mask.len().checked_mul(8) != Some(self.values.len())
            || self.origin.0 < 0
            || self.origin.1 < 0
        {
            return Err("Invalid DEM window");
        }
        Ok(())
    }

    fn read(&self, (col, row): Index) -> Option<f64> {
        let (h, w) = self.shape;
        let x = usize::try_from(col.checked_sub(self.origin.0)?).ok()?;
        let y = usize::try_from(row.checked_sub(self.origin.1)?).ok()?;
        if x >= w || y >= h || self.mask[y * w + x] != 0 {
            return None;
        }
        let i = (y * w + x) * 8;
        let v = f64::from_ne_bytes(self.values[i..i + 8].try_into().ok()?);
        v.is_finite().then_some(v)
    }
}

fn crossings(a: f64, b: f64, cuts: &mut Vec<f64>) {
    if a != b {
        for k in (a.min(b).floor() as i64 + 1)..(a.max(b).ceil() as i64) {
            let t = (k as f64 - a) / (b - a);
            if t > 0. && t < 1. {
                cuts.push(t);
            }
        }
    }
}

fn axis(v: f64) -> std::ops::RangeInclusive<i64> {
    let n = v.round();
    if (v - n).abs() <= EPS {
        n as i64 - 1..=n as i64
    } else {
        v.floor() as i64..=v.floor() as i64
    }
}

// start/end grid metres, touched-cell count, lower and upper raw Z
pub type Interval = (f64, f64, usize, Option<f64>, Option<f64>);

pub fn profile(
    grid: Window<'_>,
    start: Point,
    end: Point,
    length: f64,
) -> Result<Vec<Interval>, &'static str> {
    grid.validate()?;
    let ((c, r), (d, s)) = (start, end);
    // Bound allocations even for malformed transforms or direct module calls.
    if !(length > 0. && length <= 2000.)
        || ![c, r, d, s].iter().all(|v| v.is_finite() && v.abs() < 1e12)
        || (c - d).abs().max((r - s).abs()) > 2021.
    {
        return Err("Invalid pixel coordinates or chord length");
    }
    let mut cuts = vec![0., 1.];
    crossings(c, d, &mut cuts);
    crossings(r, s, &mut cuts);
    cuts.sort_unstable_by(f64::total_cmp);
    cuts.dedup(); // Do not coalesce distinct crossings near a corner.
    let mut out = Vec::with_capacity(cuts.len() - 1);
    for pair in cuts.windows(2) {
        let (a, b) = (pair[0], pair[1]);
        let mut touched = [(0, 0); 12]; // at most 4 cells per evaluation
        let mut n = 0;
        let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
        let mut known = true;
        for t in [a, (a + b) / 2., b] {
            for row in axis(r + t * (s - r)) {
                for col in axis(c + t * (d - c)) {
                    let key = (col, row);
                    if touched[..n].contains(&key) {
                        continue;
                    }
                    touched[n] = key;
                    n += 1;
                    // Count all touched cells even after encountering a gap.
                    match grid.read(key) {
                        None => known = false,
                        Some(z) => {
                            lo = lo.min(z);
                            hi = hi.max(z);
                        }
                    }
                }
            }
        }
        out.push((
            a * length,
            b * length,
            n,
            known.then_some(lo),
            known.then_some(hi),
        ));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture(values: [f64; 4], mask: &[u8], a: Point, b: Point) -> Vec<Interval> {
        let bytes: Vec<_> = values.into_iter().flat_map(f64::to_ne_bytes).collect();
        let grid = Window {
            origin: (0, 0),
            shape: (2, 2),
            values: &bytes,
            mask,
        };
        profile(grid, a, b, (a.0 - b.0).hypot(a.1 - b.1)).unwrap()
    }

    #[test]
    fn corner_and_reverse() {
        let (a, b) = ((0.5, 0.5), (1.5, 1.5));
        for (start, end) in [(a, b), (b, a)] {
            let rows = fixture([1., 7., 8., 2.], &[0; 4], start, end);
            assert_eq!(rows.len(), 2);
            assert!(rows
                .iter()
                .all(|i| (i.2, i.3, i.4) == (4, Some(1.), Some(8.))));
        }
    }

    #[test]
    fn missing_at_edges_masks_and_nonfinite() {
        for cell in [
            fixture([0.; 4], &[0; 4], (0.5, 0.), (1.5, 0.)),
            fixture([0.; 4], &[0, 0, 1, 0], (0.5, 1.), (1.5, 1.)),
            fixture([0., f64::NAN, 2., 3.], &[0; 4], (0.5, 0.5), (1., 0.5)),
            fixture([0.; 4], &[0; 4], (-1., 0.1), (-0.1, 0.1)),
        ] {
            assert!(cell.iter().all(|i| i.3.is_none() && i.4.is_none()));
        }
    }

    #[test]
    fn malformed_window() {
        let grid = Window {
            origin: (0, 0),
            shape: (1, 1),
            values: &[0; 7],
            mask: &[0],
        };
        assert!(profile(grid, (0., 0.), (1., 1.), 1.).is_err());
    }
}
