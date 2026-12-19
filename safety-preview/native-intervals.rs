//! One input line per chord part: length [tile:start:end ...] in grid metres.
//! Output spans are mask:start:end. Bit i records raw support from tile i.
//! Zero means unknown. Overlaps retain every source, without combining Z.
#![forbid(unsafe_code)]

use std::io::{self, BufRead, Read, Write};

const MAX_RUNS: usize = 65_536;
const MAX_LINE: usize = 8 * 1024 * 1024;
type Span = (u64, f64, f64);

fn number(s: &str) -> Result<f64, &'static str> {
    let v = s.parse::<f64>().map_err(|_| "expected number")?;
    if !v.is_finite() {
        return Err("nonfinite station");
    }
    // Give signed zeros the same ordering under total_cmp.
    Ok(if v == 0.0 { 0.0 } else { v })
}

fn sweep(line: &str) -> Result<Vec<Span>, &'static str> {
    let mut fields = line.split_ascii_whitespace();
    let length = number(fields.next().ok_or("missing length")?)?;
    if !(0.0 < length && length <= 2000.0) {
        return Err("invalid part length");
    }
    let mut events = Vec::new();
    for (i, run) in fields.enumerate() {
        if i >= MAX_RUNS {
            return Err("too many support runs");
        }
        let mut parts = run.split(':');
        let tile = parts.next().unwrap().parse::<u32>().map_err(|_| "invalid tile")?;
        let a = number(parts.next().ok_or("missing start")?)?;
        let b = number(parts.next().ok_or("missing end")?)?;
        if parts.next().is_some() || tile >= 35 || !(0.0 <= a && a < b && b <= length) {
            return Err("invalid support run");
        }
        let bit = 1u64 << tile;
        events.push((a, true, bit));
        events.push((b, false, bit));
    }
    // End before start at identical stations. Never round distinct crossings.
    events.sort_unstable_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
    let mut out: Vec<Span> = Vec::new();
    let (mut cursor, mut active) = (0.0, 0u64);
    for (station, entering, bit) in events {
        if cursor < station {
            match out.last_mut() {
                Some(last) if last.0 == active => last.2 = station,
                _ => out.push((active, cursor, station)),
            }
            cursor = station;
        }
        if entering == (active & bit != 0) {
            return Err("overlapping or unmatched runs from the same tile");
        }
        active ^= bit;
    }
    if cursor < length {
        out.push((0, cursor, length));
    }
    Ok(out)
}

fn run(mut input: impl BufRead, mut output: impl Write) -> io::Result<()> {
    let mut line = String::new();
    for row in 1usize.. {
        line.clear();
        let n = (&mut input).take(MAX_LINE as u64 + 1).read_line(&mut line)?;
        if n == 0 {
            break;
        }
        if n > MAX_LINE {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "line too long"));
        }
        let spans = sweep(&line).map_err(|msg| {
            io::Error::new(io::ErrorKind::InvalidData, format!("part {row}: {msg}"))
        })?;
        for (i, (mask, a, b)) in spans.into_iter().enumerate() {
            if i > 0 {
                write!(output, " ")?;
            }
            write!(output, "{mask}:{a:?}:{b:?}")?;
        }
        writeln!(output)?;
    }
    output.flush()
}

fn main() -> io::Result<()> {
    run(io::stdin().lock(), io::BufWriter::new(io::stdout().lock()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_and_full_support() {
        assert_eq!(sweep("2").unwrap(), vec![(0, 0., 2.)]);
        assert_eq!(sweep("2000 34:-0:2000").unwrap(), vec![(1u64 << 34, 0., 2000.)]);
    }

    #[test]
    fn unsorted_nested_overlap_and_explicit_gaps() {
        let actual = sweep("9 2:4:8 0:1:5 1:2:3 1:4:6").unwrap();
        assert_eq!(actual, vec![
            (0, 0., 1.), (1, 1., 2.), (3, 2., 3.), (1, 3., 4.),
            (7, 4., 5.), (6, 5., 6.), (4, 6., 8.), (0, 8., 9.),
        ]);
    }

    #[test]
    fn adjacent_same_tile_coalesces_but_source_change_remains() {
        assert_eq!(
            sweep("4 1:2:4 0:1:2 0:0:1 2:0:4").unwrap(),
            vec![(5, 0., 2.), (6, 2., 4.)]
        );
    }

    #[test]
    fn roundtrip_preserves_one_ulp_gap_and_overlap() {
        let next = f64::from_bits(1f64.to_bits() + 1);
        let lines = format!("2 0:0:1 1:{next}:2\n2 0:0:{next} 1:1:2");
        let mut out = Vec::new();
        run(lines.as_bytes(), &mut out).unwrap();
        assert_eq!(String::from_utf8(out).unwrap(), format!(
            "1:0.0:1.0 0:1.0:{next} 2:{next}:2.0\n1:0.0:1.0 3:1.0:{next} 2:{next}:2.0\n"
        ));
    }

    #[test]
    fn duplicate_overlapping_and_malformed_runs_fail() {
        for line in [
            "", "0", "-1", "2000.01", "inf", "NaN", "1 0:0:1 0:0:1",
            "2 1:0:1.5 1:1:2", "2 1:0:2 1:0.5:1", "1 35:0:1", "1 -1:0:1",
            "1 0:0:0", "1 0:1:0", "1 0:-1:1", "1 0:0:2", "1 0:NaN:1",
            "1 0:0:inf", "1 0:1", "1 0:0:1:0", "1 bad",
        ] {
            assert!(sweep(line).is_err(), "accepted {line}");
        }
        assert_eq!(sweep(&format!("1{}", " 0:0:1".repeat(MAX_RUNS + 1))),
                   Err("too many support runs"));
        assert!(run(" ".repeat(MAX_LINE + 1).as_bytes(), io::sink()).is_err());
    }
}
