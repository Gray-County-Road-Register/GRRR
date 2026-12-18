//! Relative elevation and terrain-only sensitivity on a single nominal grid chord.
//! Match relative_profile.py, including closed interval contacts and the order
//! of floating point operations. A sensitivity allowance is not an accuracy claim.

const M_PER_FT: f64 = 0.3048;
const EPS: f64 = 1e-9;

/// Start and end station (ft), lower and upper terrain elevation (m) or both absent.
pub type Cell = (f64, f64, Option<f64>, Option<f64>);

pub struct Chord {
    cells: Vec<Cell>,
    pub length: f64,
}

#[derive(Debug, PartialEq)]
pub struct Ray {
    pub base_low_ft: Option<f64>,
    pub base_high_ft: Option<f64>,
    pub low_ft: Option<f64>,
    pub high_ft: Option<f64>,
    pub relation: &'static str,
}

const MISSING: Ray = Ray {
    base_low_ft: None,
    base_high_ft: None,
    low_ft: None,
    high_ft: None,
    relation: "missing",
};

impl Chord {
    pub fn new(cells: Vec<Cell>) -> Result<Self, &'static str> {
        if cells.is_empty() {
            return Err("Empty chord");
        }
        let mut length = 0.;
        for &(a, b, low, high) in &cells {
            let valid = match (low, high) {
                (None, None) => true,
                (Some(lo), Some(hi)) => lo.is_finite() && hi.is_finite() && lo <= hi,
                _ => false,
            };
            if a != length || !b.is_finite() || b <= a || !valid {
                return Err("Invalid or noncontiguous chord");
            }
            length = b;
        }
        Ok(Self { cells, length })
    }

    /// Output stations and both difference bounds in international feet.
    /// A missing first interval leaves the entire relative profile unknown.
    pub fn relative_rows(&self) -> Result<Vec<Cell>, &'static str> {
        let (_, _, rlo, rhi) = self.cells[0];
        self.cells
            .iter()
            .map(|&(a, b, lo, hi)| {
                let low = lo.zip(rhi).map(|(l, r)| (l - r) / M_PER_FT);
                let high = hi.zip(rlo).map(|(h, r)| (h - r) / M_PER_FT);
                if low.is_some_and(|v| !v.is_finite()) || high.is_some_and(|v| !v.is_finite()) {
                    return Err("Nonfinite relative elevation");
                }
                Ok((a, b, low, high))
            })
            .collect()
    }

    fn overlap(&self, left: f64, right: f64) -> &[Cell] {
        let i = self.cells.partition_point(|c| c.1 < left - EPS);
        let j = self.cells.partition_point(|c| c.0 <= right + EPS);
        &self.cells[i..j]
    }

    fn endpoint(&self, x: f64) -> Option<(f64, f64)> {
        let touched = self.overlap(x, x);
        let mut lo = f64::INFINITY;
        let mut hi = f64::NEG_INFINITY;
        for &(_, _, a, b) in touched {
            lo = lo.min(a?);
            hi = hi.max(b?);
        }
        (!touched.is_empty()).then_some((lo, hi))
    }

    /// Minimum signed clearance bounds. All inputs except direction are feet.
    /// Offset is measured from the corresponding end of the chord.
    pub fn ray(
        &self,
        direction: &str,
        offset: f64,
        distance: f64,
        allowance: f64,
        eye: f64,
        target: f64,
    ) -> Result<Ray, &'static str> {
        if ![offset, distance, allowance, eye, target]
            .into_iter()
            .all(f64::is_finite)
            || offset < 0.
            || distance <= 0.
            || offset + distance > self.length
            || allowance < 0.
            || eye <= 0.
            || target <= 0.
        {
            return Err("Invalid station, height, distance or range");
        }
        let (x, y) = match direction {
            "forward" => (offset, offset + distance),
            "reverse" => (self.length - offset, self.length - offset - distance),
            _ => return Err("Invalid direction"),
        };
        if x == y {
            return Err("Ray shorter than station precision");
        }
        let (Some(start), Some(end)) = (self.endpoint(x), self.endpoint(y)) else {
            return Ok(MISSING);
        };
        let (left, right) = (x.min(y), x.max(y));
        let (mut low, mut high) = (f64::INFINITY, f64::INFINITY);
        for &(a, b, lo, hi) in self.overlap(left, right) {
            let (Some(zlo), Some(zhi)) = (lo, hi) else {
                return Ok(MISSING);
            };
            // Each bound is linear across the interval. Subtract terrain first
            // to cancel a common vertical translation and avoid counting it twice.
            for pos in [a.max(left), b.min(right)] {
                let u = ((pos - x) / (y - x)).clamp(0., 1.);
                let h = (1. - u) * eye + u * target;
                let l = h + ((1. - u) * (start.0 - zhi) + u * (end.0 - zhi)) / M_PER_FT;
                let r = h + ((1. - u) * (start.1 - zlo) + u * (end.1 - zlo)) / M_PER_FT;
                if !l.is_finite() || !r.is_finite() {
                    return Err("Nonfinite clearance");
                }
                low = low.min(l);
                high = high.min(r);
            }
        }
        // A pairwise allowance applies once to the difference.
        let (lo, hi) = (low - allowance, high + allowance);
        if !lo.is_finite() || !hi.is_finite() || low > high + EPS {
            return Err("Invalid clearance bounds");
        }
        let relation = if lo > EPS {
            "positive"
        } else if hi < -EPS {
            "negative"
        } else {
            "includes-zero"
        };
        Ok(Ray {
            base_low_ft: Some(low),
            base_high_ft: Some(high),
            low_ft: Some(lo),
            high_ft: Some(hi),
            relation,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn level(a: f64, b: f64, z: f64) -> Cell {
        (a, b, Some(z), Some(z))
    }

    #[test]
    fn python_reference_both_directions_and_common_shift() {
        // Direct relative_profile.py results at offset 5 ft on a 50 ft chord.
        for z in [838.5, 0., -10.] {
            let c = Chord::new(vec![
                (0., 15., Some(z), Some(z + 0.25)),
                (15., 25., Some(z + 0.5), Some(z + 0.625)),
                (25., 50., Some(z + 0.25), Some(z + 0.375)),
            ])
            .unwrap();
            let rows = c.relative_rows().unwrap();
            assert_eq!(
                rows[0],
                (0., 15., Some(-0.8202099737532808), Some(0.8202099737532808))
            );
            assert_eq!(rows[2], (25., 50., Some(0.), Some(1.2303149606299213)));
            let f = c.ray("forward", 5., 40., 1., 3.5, 2.).unwrap();
            assert_eq!(f.base_low_ft, Some(1.1095800524934385));
            assert_eq!(f.base_high_ft, Some(2.1348425196850394));
            assert_eq!(f.relation, "positive");
            let r = c.ray("reverse", 5., 40., 1., 3.5, 2.).unwrap();
            assert_eq!(r.low_ft, Some(-0.4704724409448817));
            assert_eq!(r.high_ft, Some(2.6573162729658795));
            assert_eq!(r.relation, "includes-zero");
        }
    }

    #[test]
    fn unknown_endpoint_interior_and_near_contact() {
        let c = Chord::new(vec![
            level(0., 10., 2.),
            (10., 20., None, None),
            level(20., 30., 2.),
        ])
        .unwrap();
        for direction in ["forward", "reverse"] {
            for d in [10., 10. - EPS / 2., 30.] {
                assert_eq!(c.ray(direction, 0., d, 0., 3.5, 2.).unwrap(), MISSING);
            }
            assert_eq!(
                c.ray(direction, 0., 10. - EPS * 2., 0., 3.5, 2.)
                    .unwrap()
                    .relation,
                "positive"
            );
        }
        let c = Chord::new(vec![(0., 1., None, None), level(1., 10., 2.)]).unwrap();
        assert!(c
            .relative_rows()
            .unwrap()
            .iter()
            .all(|v| v.2.is_none() && v.3.is_none()));
        assert_eq!(
            c.ray("forward", 2., 8., 0., 3.5, 2.).unwrap().relation,
            "positive"
        );
    }

    #[test]
    fn crest_and_single_pairwise_allowance() {
        let c = Chord::new(vec![
            level(0., 10., 0.),
            level(10., 20., 4. * M_PER_FT),
            level(20., 30., 0.),
        ])
        .unwrap();
        for direction in ["forward", "reverse"] {
            let r = c.ray(direction, 0., 30., 1., 2., 2.).unwrap();
            assert_eq!(r.relation, "negative");
            assert_eq!((r.low_ft, r.high_ft), (Some(-3.), Some(-1.)));
            assert_eq!(
                c.ray(direction, 0., 30., 2. - EPS / 2., 2., 2.)
                    .unwrap()
                    .relation,
                "includes-zero"
            );
        }
    }

    #[test]
    fn reject_bad_cells_and_parameters() {
        for cells in [
            vec![],
            vec![level(0., 0., 1.)],
            vec![level(0., 1., 1.), level(1.1, 2., 1.)],
            vec![(0., 1., Some(0.), None)],
            vec![(0., 1., Some(2.), Some(1.))],
            vec![level(0., 1., f64::NAN)],
        ] {
            assert!(Chord::new(cells).is_err());
        }
        let c = Chord::new(vec![level(0., 10., 1.)]).unwrap();
        assert!(c.ray("other", 0., 2., 1., 3., 2.).is_err());
        assert!(c.ray("reverse", 9., 2., 1., 3., 2.).is_err());
        assert!(c.ray("forward", 0., 2., -1., 3., 2.).is_err());
        assert!(c.ray("forward", 0., 2., 1., 3., f64::INFINITY).is_err());
        assert!(c.ray("forward", 9., 1e-30, 1., 3., 2.).is_err());
    }
}
