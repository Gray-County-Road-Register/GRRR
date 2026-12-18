"""BTS historical county-pair context only; no roadway exposure or growth inference."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
import re
import sys
import unittest
from unittest.mock import patch

from traffic_sources import BTS, LIMIT, fetch, require, encode, digest

FIPS = "20069"
DATASETS = {2018:"xx4g-5dg2",2019:"sn4k-eiea",2020:"dggd-bg3y",
            2021:"mayv-2qfz",2022:"d7b8-pmxm",2023:"ez58-m3b4",
            2024:"uta5-4eu5",2025:"77a8-zryr"}
DEST_FIELDS = ("dest_county_fips","dest_ctfips")
ORIGIN = "orig_county_fips"

def origin_field(columns, year):
    # Accept nonstandard names only when explicitly identified by source metadata.
    semantic = [f["fieldName"] for f in columns
                if " ".join(str(f.get("name","")).lower().split()) in
                    ("origin ctfips","origin county fips")
                and " ".join(str(f.get("description","")).lower().split()) ==
                    "origin county fips"]
    known = [f["fieldName"] for f in columns if f["fieldName"] == ORIGIN]
    choices = set(semantic + known)
    require(len(choices)==1,
            f"BTS {year} missing/ambiguous origin county FIPS: "
            f"{[(f.get('fieldName'),f.get('name'),f.get('description'),f.get('dataTypeName')) for f in columns]!r}")
    origin = next(iter(choices))
    require(re.fullmatch(r"[a-z_][a-z0-9_]*", origin) is not None,
            "unsafe BTS origin API field")
    return origin

def schema(meta, year):
    require(meta["id"] == DATASETS[year] and str(year) in meta["name"]
            and "county-to-county" in meta["name"].lower()
            and (meta.get("license",{}).get("name") or "").startswith("Public Domain"),
            "unexpected BTS identity or terms")
    columns = meta["columns"]
    types = {f["fieldName"]:f["dataTypeName"] for f in columns}
    require(len(types)==len(columns), "duplicate BTS metadata fields")
    origin = origin_field(columns,year)
    require(origin not in DEST_FIELDS and origin not in ("year","pair_moves"),
            "BTS origin conflicts with another required field")
    choices = [k for k in DEST_FIELDS if k in types]
    require(len(choices)==1,"missing or ambiguous destination field")
    dest = choices[0]
    required = {k: types.get(k) for k in (origin,dest,"year","pair_moves")}
    require(all(required[k] in ("number","text") for k in (origin,dest,"year"))
            and required["pair_moves"]=="text",
            f"BTS {year} schema changed: {required!r}")
    return origin, dest, required

def county_filter(origin, dest, types):
    def clause(field):
        literal = f"'{FIPS}'" if types[field]=="text" else FIPS
        return f"{field}={literal}"
    return f"({clause(origin)} OR {clause(dest)})"

def county_id(v):
    require(type(v) in (str,int) and re.fullmatch(r"[0-9]{1,5}",str(v)) is not None,
            "invalid county FIPS")
    result = str(v).zfill(5)
    require(result[:2]!="00" and result[2:]!="000","invalid county FIPS")
    return result

def summarize(rows,year,dest,origin=ORIGIN):
    require(isinstance(rows,list) and 0<len(rows)<LIMIT,"empty or truncated BTS subset")
    seen=set()
    bins=Counter()
    for row in rows:
        pair=(county_id(row[origin]),county_id(row[dest]))
        require(FIPS in pair and pair[0]!=pair[1] and str(row["year"])==str(year),
                "wrong freight geography or year")
        require(pair not in seen,"duplicate directed pair")
        seen.add(pair)
        band=row["pair_moves"]
        require(type(band) is str and 0<len(band.strip())<=40 and band==band.strip(),
                "missing or malformed movement band")
        bins[band]+=1
    return dict(year=year,periodStart=f"{year}-{'10' if year==2018 else '01'}-01",
                periodEnd=f"{year}-12-31",partialYear=year==2018,
                directedPairs=len(seen),sampleMoveBands=dict(bins),
                missingPairs="unknown or suppressed, not zero",
                roadExposure=False,yearOverYearComparable=False)

def acquire(year):
    key=DATASETS[year]
    log=[]
    meta_url=BTS+"api/views/"+key
    meta=fetch(log,meta_url)
    origin, dest, types=schema(meta,year)
    url=BTS+"resource/"+key+".json"
    where=county_filter(origin, dest, types)
    count_params={"$select":"count(*) as n","$where":where}
    before=fetch(log,url,**count_params)
    rows=fetch(log,url,**{"$select":f"{origin},{dest},year,pair_moves",
                        "$where":where,"$order":f"{origin},{dest}","$limit":LIMIT})
    stats=summarize(rows,year,dest,origin)
    after=fetch(log,url,**count_params)
    require(int(before[0]["n"])==int(after[0]["n"])==len(rows),"BTS count mismatch")
    latest=fetch(log,meta_url)
    require(schema(latest,year)==(origin,dest,types) and latest.get("rowsUpdatedAt")==meta.get("rowsUpdatedAt"),
            "BTS metadata changed during retrieval")
    return {**stats,"sourceId":key,"sourceTitle":meta["name"],"originField":origin,"destinationField":dest,"fieldTypes":types,
            "rowsUpdatedAt":meta.get("rowsUpdatedAt"),"license":meta["license"]["name"],
            "subsetSHA256":digest(encode(rows)),"requests":log}

def main(output):
    require(not output.exists(),"refusing to overwrite historical snapshot")
    with ThreadPoolExecutor(max_workers=3) as pool:
        results=list(pool.map(acquire,sorted(DATASETS)))
    doc=dict(county=FIPS,retrievedUTC=datetime.now(timezone.utc).isoformat(),
             releaseApproved=False,rateEstimationAllowed=False,years=results,
             methodology="https://www.bts.gov/freight-mobility-initiative")
    output.write_bytes(encode(doc))

class Fixtures(unittest.TestCase):
    def meta(self,year,dest):
        return dict(id=DATASETS[year],name=f"County-to-county travel times ({year})",
                    license={"name":"Public Domain"},
                    columns=[dict(fieldName=k,dataTypeName=t) for k,t in
                        [("orig_county_fips","number"),(dest,"number"),
                         ("year","number"),("pair_moves","text")]])

    def test_schema_aliases(self):
        for year,dest in [(2018,DEST_FIELDS[0]),(2025,DEST_FIELDS[1])]:
            self.assertEqual(schema(self.meta(year,dest),year)[1],dest)
        m=self.meta(2018,DEST_FIELDS[0])
        m["columns"].append(dict(fieldName=DEST_FIELDS[1],dataTypeName="number"))
        with self.assertRaises(ValueError): schema(m,2018)

    def test_text_and_mixed_schema(self):
        d=DEST_FIELDS[0]
        m=self.meta(2018,d)
        for col in m["columns"]:
            if col["fieldName"] in (d,"year"):
                col["dataTypeName"]="text"
        origin, dest, types=schema(m,2018)
        self.assertEqual(county_filter(origin,dest,types),f"(orig_county_fips=20069 OR {d}='20069')")
        m["columns"][0]["dataTypeName"]="calendar_date"
        with self.assertRaisesRegex(ValueError,"2018 schema changed"):
            schema(m,2018)

    def test_metadata_origin_semantics(self):
        d=DEST_FIELDS[0]
        m=self.meta(2023,d)
        # Synthetic alias: not a claim about the live 2023 API.
        m["columns"][0].update(fieldName="origin_example",name="Origin CTFIPS",
                               description="Origin county FIPS",dataTypeName="text")
        origin,dest,types=schema(m,2023)
        self.assertEqual(origin,"origin_example")
        self.assertEqual(county_filter(origin,dest,types),
                         "(origin_example='20069' OR dest_county_fips=20069)")
        row={"origin_example":"20069",d:"1015","year":"2023","pair_moves":"<1K"}
        self.assertEqual(summarize([row],2023,d,origin)["directedPairs"],1)
        m["columns"].append(dict(m["columns"][0],fieldName="another_origin"))
        with self.assertRaisesRegex(ValueError,"ambiguous origin"):
            schema(m,2023)
        m["columns"].pop()
        m["columns"][0]["description"]="Destination county FIPS"
        with self.assertRaisesRegex(ValueError,"missing/ambiguous origin"):
            schema(m,2023)

    def test_period_direction_and_bands(self):
        d=DEST_FIELDS[0]
        a={"orig_county_fips":"20069",d:"1015","year":"2018","pair_moves":"<1K"}
        b={**a,"orig_county_fips":"01015",d:"20069"}
        s=summarize([a,b],2018,d)
        self.assertEqual(s["sampleMoveBands"],{"<1K":2})
        self.assertEqual(s["periodStart"],"2018-10-01")
        self.assertTrue(s["partialYear"])
        self.assertFalse(s["roadExposure"])
        for rows in ([a,a],[a,{**a,d:"01015"}],[{**a,"year":"2019"}],
                     [{**a,d:"20069"}],[{**a,"orig_county_fips":"20055"}],
                     [{**a,"pair_moves":None}],[]):
            with self.assertRaises(ValueError): summarize(rows,2018,d)

    def test_count_guard(self):
        d=DEST_FIELDS[0]
        m=self.meta(2018,d)
        row={"orig_county_fips":"20069",d:"1015","year":"2018","pair_moves":"<1K"}
        with patch(__name__+".fetch",side_effect=[m,[{"n":"1"}],[row],[{"n":"2"}]]):
            with self.assertRaisesRegex(ValueError,"count mismatch"): acquire(2018)

if __name__=="__main__":
    if sys.argv[1:]==["--test"]:
        unittest.main(argv=[sys.argv[0]])
    elif len(sys.argv)==2:
        main(Path(sys.argv[1]))
    else:
        raise SystemExit("Expected OUTPUT or --test")
