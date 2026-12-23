//! Native NOAA GHCN-Daily v3.35 fixed-width precipitation inventory.
//! No retrieval, event join, imputation, or qualified wet/dry classification.
use std::collections::BTreeMap;
use std::io::{self, Write};

const ELEMENTS: [&str; 4] = ["PRCP", "MDPR", "DAPR", "DWPR"];
// Case-sensitive source codes from the v3.35 native codebook, in priority order.
const SOURCE_CODES: &[u8] = b"ZRWDd106CXK7FBMfmrEzubsaGQIANTUH2S";
const LABELS: [&str; 14] = [
    "absent_row", "missing_value", "quality_flag", "missing_presumed_or_no_report",
    "no_source", "partial", "occurrence_unquantified", "trace", "other_measurement",
    "candidate_zero", "candidate_positive", "companion_present",
    "synoptic_derived_candidate", "unrecognized_source",
];
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Day { value: i32, m: u8, q: u8, s: u8 }
type Rows = BTreeMap<(u32, u32, String), Vec<Day>>;

fn days(year: u32, month: u32) -> Option<usize> {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => Some(31),
        4 | 6 | 9 | 11 => Some(30),
        2 => Some(if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) {29} else {28}),
        _ => None,
    }
}

fn identifier(s: &str, len: usize) -> bool {
    s.len() == len && s.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit())
}

fn parse(text: &str, station: &str) -> Result<Rows, String> {
    if !identifier(station, 11) { return Err("invalid station ID".into()); }
    let mut rows = Rows::new();
    for (i, line) in text.lines().enumerate() {
        let fail = |message: &str| format!("line {}: {}", i + 1, message);
        if line.len() != 269 || !line.is_ascii() {
            return Err(fail("expected 269 ASCII columns"));
        }
        if &line[..11] != station { return Err(fail("station mismatch")); }
        let year: u32 = line[11..15].parse().map_err(|_| fail("invalid year"))?;
        let month: u32 = line[15..17].parse().map_err(|_| fail("invalid month"))?;
        if year == 0 { return Err(fail("invalid year")); }
        let n = days(year, month).ok_or_else(|| fail("invalid month"))?;
        let element = &line[17..21];
        if !identifier(element, 4) { return Err(fail("invalid element")); }
        let mut values = Vec::with_capacity(n);
        for j in 0..31 {
            let start = 21 + 8*j;
            let value: i32 = line[start..start+5].trim().parse().map_err(|_| fail("invalid value"))?;
            let b = line.as_bytes();
            let d = Day {value, m:b[start+5], q:b[start+6], s:b[start+7]};
            if [d.m,d.q,d.s].iter().any(|c| *c != b' ' && !c.is_ascii_alphanumeric()) {
                return Err(fail("invalid flag character"));
            }
            if j >= n {
                if d != (Day {value:-9999,m:b' ',q:b' ',s:b' '}) {
                    return Err(fail("nonempty calendar padding"));
                }
            } else { values.push(d); }
        }
        // Keep all rows, including companion elements, so duplicate keys cannot
        // be hidden and original value/flag triples remain available in memory.
        if rows.insert((year,month,element.to_owned()),values).is_some() {
            return Err(fail("duplicate station/year/month/element"));
        }
    }
    if rows.is_empty() { return Err("empty station file".into()); }
    Ok(rows)
}

// Exclusive diagnostic buckets; these are NOT accepted observations.
// Missing flags take priority over numeric zeros. Quality and all other flags
// remain in the parsed Day even where the summary bucket has a different cause.
fn bucket(d: Day, element: &str) -> usize {
    if d.q != b' ' { return 2; }
    if matches!(d.m, b'P' | b'I') { return 3; }
    if element == "PRCP" && d.m == b'H' {
        // Native H describes reported zero or an unavailable amount with
        // observed occurrence; a positive or other negative value conflicts.
        return if matches!(d.value, 0 | -9999) {6} else {8};
    }
    if d.value == -9999 { return 1; }
    if d.s == b' ' { return 4; }
    if !SOURCE_CODES.contains(&d.s) { return 13; }
    if element != "PRCP" {
        // Companion presence is diagnostic only; reject physically impossible
        // amounts and day counts rather than treating them as valid presence.
        // A nonblank measurement flag on a companion does not establish
        // the meaning or completeness of its multiday interval. Keep it
        // separate until element-specific flag semantics are qualified.
        if d.m != b' ' || d.value < 0 || (element == "DAPR" && d.value == 0) { return 8; }
        return 11;
    }
    if d.value < 0 { return 8; }
    match d.m {
        b'A' | b'C' | b'E' => 5,
        b'T' if d.value == 0 => 7,
        b' ' | b'B' | b'D' | b'F' | b'G' => {
            // 2 is SSOD v2, the successor to GSOD (S). Conservatively
            // withhold both pending observation-window qualification.
            if matches!(d.s, b'S' | b'2') {12} else if d.value == 0 {9} else {10}
        }
        _ => 8,
    }
}

fn inventory(rows: &Rows, year: u32, element: &str) -> [usize; 14] {
    let mut counts = [0; 14];
    for month in 1..=12 {
        match rows.get(&(year,month,element.to_owned())) {
            Some(values) => for d in values { counts[bucket(*d,element)] += 1; },
            None => counts[0] += days(year,month).unwrap(),
        }
    }
    counts
}

// A separate marginal inventory retains source provenance even when QC or a
// missing flag takes precedence in the exclusive diagnostic bucket.
fn source_inventory(rows: &Rows, year: u32, element: &str) -> Vec<usize> {
    let mut counts = vec![0; SOURCE_CODES.len()+3];
    for month in 1..=12 {
        match rows.get(&(year,month,element.to_owned())) {
            None => counts[0] += days(year,month).unwrap(),
            Some(values) => for d in values {
                let index = if d.s == b' ' {1}
                    else if let Some(i) = SOURCE_CODES.iter().position(|&c| c == d.s) {i+3}
                    else {2};
                counts[index] += 1;
            }
        }
    }
    counts
}

fn source_labels() -> Vec<String> {
    let mut labels = vec!["source_absent_row".to_owned(), "source_blank".to_owned(),
                          "source_unrecognized".to_owned()];
    labels.extend(SOURCE_CODES.iter().map(|&c| format!("source_code_{}", c as char)));
    labels
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().collect();
    if args.len() != 3 {
        return Err("usage: ghcn_daily STATION_ID LOCAL_NATIVE_DLY".into());
    }
    let text = std::fs::read_to_string(&args[2])?;
    let rows = parse(&text,&args[1])?;
    let mut out = io::BufWriter::new(io::stdout().lock());
    writeln!(out,"station,year,element,calendar_days,{},{}",LABELS.join(","),source_labels().join(","))?;
    for year in 2008..=2025 {
        for element in ELEMENTS {
            let counts = inventory(&rows,year,element);
            let total: usize = counts.iter().sum();
            let cells = counts.iter().map(|n| n.to_string()).collect::<Vec<_>>().join(",");
            let sources = source_inventory(&rows,year,element);
            if sources.iter().sum::<usize>() != total {
                return Err("source inventory denominator mismatch".into());
            }
            let source_cells = sources.iter().map(|n| n.to_string()).collect::<Vec<_>>().join(",");
            writeln!(out,"{},{},{},{},{},{}",args[1],year,element,total,cells,source_cells)?;
        }
    }
    out.flush()?;
    Ok(())
}

fn main() {
    if let Err(err) = run() {
        eprintln!("GHCN inventory rejected: {err}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const STATION: &str = "USC00141522";
    const MISSING: Day = Day {value:-9999,m:b' ',q:b' ',s:b' '};
    fn d(value:i32,m:u8,q:u8,s:u8)->Day { Day {value,m,q,s} }
    fn row(year:u32,month:u32,element:&str,values:&[Day])->String {
        let mut s = format!("{STATION}{year:04}{month:02}{element}");
        for i in 0..31 {
            let v=values.get(i).copied().unwrap_or(MISSING);
            s.push_str(&format!("{:5}{}{}{}",v.value,v.m as char,v.q as char,v.s as char));
        }
        s
    }
    #[test]
    fn calendar_and_absent_months() {
        let rows=parse(&row(2008,2,"PRCP",&[]),STATION).unwrap();
        let n=inventory(&rows,2008,"PRCP");
        assert_eq!(n[0],337); assert_eq!(n[1],29); assert_eq!(n.iter().sum::<usize>(),366);
        assert_eq!(inventory(&rows,2009,"PRCP")[0],365);
        assert_eq!(days(1900,2),Some(28)); assert_eq!(days(2000,2),Some(29));
    }
    #[test]
    fn presumed_zero_pattern_synthetic() {
        let mut values=vec![d(0,b'P',b' ',b'0');22];
        values.extend(vec![d(0,b'T',b' ',b'0');6]);
        values.extend(vec![d(10,b' ',b' ',b'0');3]);
        let rows=parse(&row(2008,1,"PRCP",&values),STATION).unwrap();
        let n=inventory(&rows,2008,"PRCP");
        assert_eq!(n[3],22); assert_eq!(n[7],6); assert_eq!(n[10],3); assert_eq!(n[9],0);
        assert_eq!(rows.get(&(2008,1,"PRCP".into())).unwrap()[0],values[0]);
    }
    #[test]
    fn flag_and_unit_boundary() {
        for (value,m,q,s,expected) in [
            (0,b'I',b' ',b'7',3),(0,b' ',b'X',b'7',2),
            (0,b' ',b' ',b' ',4),(0,b' ',b' ',b'7',9),
            (12,b'A',b' ',b'7',5),(12,b'C',b' ',b'7',5),
            (12,b'E',b' ',b'7',5),(12,b'D',b' ',b'7',10),
            (-9999,b'H',b' ',b'7',6),(0,b'H',b' ',b'7',6),
            (0,b'T',b' ',b'7',7),(1,b'T',b' ',b'7',8),
            (12,b'Z',b' ',b'7',8),(-1,b' ',b' ',b'7',8),
        ] { assert_eq!(bucket(d(value,m,q,s),"PRCP"),expected); }
    }
    #[test]
    fn companion_not_distributed() {
        let text=[row(2025,7,"MDPR",&[d(120,b' ',b' ',b'7')]),
                  row(2025,7,"DAPR",&[d(3,b' ',b' ',b'7')]),
                  row(2025,7,"PRCP",&[d(0,b' ',b' ',b'7')])].join("\n");
        let rows=parse(&text,STATION).unwrap();
        assert_eq!(inventory(&rows,2025,"MDPR")[11],1);
        assert_eq!(inventory(&rows,2025,"DAPR")[11],1);
        assert_eq!(inventory(&rows,2025,"PRCP")[9],1);
        assert_eq!(inventory(&rows,2025,"DWPR")[0],365);
    }
    #[test]
    fn source_provenance_is_case_sensitive_and_independent_of_quality() {
        let values = [d(0,b' ',b' ',b'S'),d(0,b' ',b' ',b's'),
                      d(10,b' ',b'X',b'S'),d(0,b'P',b' ',b'0'),
                      d(10,b' ',b' ',b'9')];
        let rows=parse(&row(2025,1,"PRCP",&values),STATION).unwrap();
        let n=inventory(&rows,2025,"PRCP");
        assert_eq!(n[12],1); assert_eq!(n[9],1); assert_eq!(n[2],1);
        assert_eq!(n[3],1); assert_eq!(n[13],1);
        let sources=source_inventory(&rows,2025,"PRCP");
        let labels=source_labels();
        let count=|label:&str| sources[labels.iter().position(|l|l==label).unwrap()];
        assert_eq!(count("source_code_S"),2);
        assert_eq!(count("source_code_s"),1);
        assert_eq!(count("source_code_0"),1);
        assert_eq!(count("source_unrecognized"),1);
        assert_eq!(count("source_blank"),26);
        assert_eq!(count("source_absent_row"),334);
        assert_eq!(sources.iter().sum::<usize>(),365);
        assert_eq!(SOURCE_CODES.iter().copied().collect::<std::collections::BTreeSet<_>>().len(), SOURCE_CODES.len());
    }
    #[test]
    fn companion_measurement_flags_do_not_count_as_ordinary_presence() {
        for element in ["MDPR", "DAPR", "DWPR"] {
            assert_eq!(bucket(d(1,b' ',b' ',b'7'),element),11);
            for flag in [b'Z', b'A', b'H', b'T', b'K'] {
                assert_eq!(bucket(d(1,flag,b' ',b'7'),element),8);
            }
            assert_eq!(bucket(d(0,b'P',b' ',b'0'),element),3);
            assert_eq!(bucket(d(1,b'Z',b'X',b'7'),element),2);
        }
    }
    #[test]
    fn conflicting_occurrence_and_companion_values_stay_withheld() {
        assert_eq!(bucket(d(12,b'H',b' ',b'7'),"PRCP"),8);
        assert_eq!(bucket(d(-1,b'H',b' ',b'7'),"PRCP"),8);
        assert_eq!(bucket(d(0,b'H',b' ',b'7'),"PRCP"),6);
        assert_eq!(bucket(d(-9999,b'H',b' ',b'7'),"PRCP"),6);
        for element in ["MDPR","DAPR","DWPR"] {
            assert_eq!(bucket(d(-1,b' ',b' ',b'7'),element),8);
            assert_eq!(bucket(d(-9999,b' ',b' ',b'7'),element),1);
        }
        assert_eq!(bucket(d(0,b' ',b' ',b'7'),"DAPR"),8);
        assert_eq!(bucket(d(1,b' ',b' ',b'7'),"DAPR"),11);
        assert_eq!(bucket(d(0,b' ',b' ',b'7'),"DWPR"),11);
        for source in [b'S',b'2'] {
            assert_eq!(bucket(d(0,b' ',b' ',source),"PRCP"),12);
            assert_eq!(bucket(d(10,b'G',b' ',source),"PRCP"),12);
        }
        assert_eq!(bucket(d(0,b' ',b' ',b's'),"PRCP"),9);
    }
    #[test]
    fn malformed_and_duplicates_fail() {
        let valid=row(2025,2,"PRCP",&[]);
        assert!(parse(&format!("{valid}\n{valid}"),STATION).is_err());
        assert!(parse(&valid[..268],STATION).is_err());
        assert!(parse(&valid,"USC00145421").is_err());
        assert!(parse(&row(2025,13,"PRCP",&[]),STATION).is_err());
        assert!(parse(&row(2025,2,"PRCP",&vec![d(0,b' ',b' ',b'7');29]),STATION).is_err());
        assert!(parse("",STATION).is_err());
        assert!(parse(&format!("{valid}\r\n"),STATION).is_ok());
    }
}
