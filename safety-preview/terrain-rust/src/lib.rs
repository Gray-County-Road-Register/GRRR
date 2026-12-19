#![forbid(unsafe_code)]
pub mod grid;
pub mod relative;

#[cfg(feature = "python")]
mod bindings {
    use super::{grid, relative};
    use pyo3::{exceptions::PyValueError, prelude::*};
    use relative::Cell;

    #[pyfunction]
    fn sample(
        start: (f64, f64),
        end: (f64, f64),
        length: f64,
        origin: (i64, i64),
        shape: (usize, usize),
        values: &[u8],
        mask: &[u8],
    ) -> PyResult<Vec<grid::Interval>> {
        let window = grid::Window {
            origin,
            shape,
            values,
            mask,
        };
        grid::profile(window, start, end, length).map_err(PyValueError::new_err)
    }

    #[pyclass(frozen)]
    struct Chord(relative::Chord);

    type Bounds = (
        Option<f64>,
        Option<f64>,
        Option<f64>,
        Option<f64>,
        &'static str,
    );

    #[pymethods]
    impl Chord {
        #[new]
        fn new(cells: Vec<Cell>) -> PyResult<Self> {
            relative::Chord::new(cells)
                .map(Self)
                .map_err(PyValueError::new_err)
        }
        #[getter]
        fn length(&self) -> f64 {
            self.0.length
        }

        fn rows(&self) -> PyResult<Vec<Cell>> {
            self.0.relative_rows().map_err(PyValueError::new_err)
        }

        fn ray(
            &self,
            direction: &str,
            offset: f64,
            distance: f64,
            allowance: f64,
            eye: f64,
            target: f64,
        ) -> PyResult<Bounds> {
            let r = self
                .0
                .ray(direction, offset, distance, allowance, eye, target)
                .map_err(PyValueError::new_err)?;
            Ok((
                r.base_low_ft,
                r.base_high_ft,
                r.low_ft,
                r.high_ft,
                r.relation,
            ))
        }
    }

    #[pymodule]
    fn _native(m: &Bound<'_, PyModule>) -> PyResult<()> {
        m.add_function(wrap_pyfunction!(sample, m)?)?;
        m.add_class::<Chord>()?;
        Ok(())
    }
}
