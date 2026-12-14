"""Gray County calendar comparison. KDOT server-side counts only, no crash rows."""
import calendar
from collections import Counter
from datetime import datetime, timezone
from hashlib import sha256
import json
from math import exp, sqrt
from urllib.parse import urlencode
from urllib.request import build_opener, HTTPRedirectHandler, Request

LAYER = "https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/Accidents/FeatureServer/0"
WHERE = "UPPER(ACC_COUNTY) = 'GRAY'"
YEARS = tuple(range(2016, 2026))
# Preselected calendar proxies. No height or parcel stage is inferred.
WINDOWS = {"jul-sep": (7,8,9), "aug-sep": (8,9), "jul-oct": (7,8,9,10),
           "jun-aug": (6,7,8)}
GROUP = ("ACC_YEAR", "ACC_MONTH_NUMBER", "EA_INTERSECTIONS", "EA_LOCAL_ROADS")
CELLS = ("all", "intersection", "other", "localIntersection")
MIN_REPORTS = 10  # descriptive pooling rule only
MAX_BYTES = 1024 * 1024


class RejectRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError("Unreviewed redirect")


def query(options):
    url = LAYER + "/query?" + urlencode({"f":"json", "where":WHERE,
                                         "returnGeometry":"false", **options})
    with build_opener(RejectRedirect()).open(Request(url, headers={
            "User-Agent":"GRRR county aggregate research"}), timeout=40) as response:
        data = response.read(MAX_BYTES + 1)
        if response.status != 200 or len(data) > MAX_BYTES:
            raise ValueError("Unexpected response or size")
    payload = json.loads(data)
    if "error" in payload:
        raise ValueError(f"KDOT aggregate query failed ({payload['error'].get('code')})")
    if payload.get("exceededTransferLimit"):
        raise ValueError("Incomplete KDOT groups")
    return payload


def counts(payload, fields):
    rows = payload.get("features")
    if not isinstance(rows, list) or not 1 <= len(rows) <= 1500:
        raise ValueError("Empty or excessive aggregate")
    result = {}
    for row in rows:
        if set(row) != {"attributes"}:
            raise ValueError("Geometry or unexpected feature properties")
        values = {k.upper():v for k,v in row["attributes"].items()}
        if set(values) != {*fields, "NREPORTS"} or len(values) != len(row["attributes"]):
            raise ValueError("Unexpected aggregate schema")
        year = values["ACC_YEAR"]
        if not isinstance(year, str) or len(year) != 4 or not year.isascii() or not year.isdigit():
            raise ValueError("Unknown report year")
        key = (int(year), *(values[k] for k in fields[1:]))
        n = values["NREPORTS"]
        if key in result or type(n) is not int or n <= 0:
            raise ValueError("Invalid or duplicate grouped count")
        result[key] = n
    return result


def fetch_groups(fields):
    return counts(query({"groupByFieldsForStatistics":",".join(fields),
                         "outStatistics":json.dumps([{"statisticType":"count",
                         "onStatisticField":"OBJECTID","outStatisticFieldName":"nreports"}],
                         separators=(",",":"))}), fields)


def acquire():
    first = query({"returnCountOnly":"true"})["count"]
    years = fetch_groups(GROUP[:1])
    grouped = fetch_groups(GROUP)
    repeat = fetch_groups(GROUP)
    last = query({"returnCountOnly":"true"})["count"]
    if type(first) is not int or not 1 <= first <= 25000 or first != last or first != sum(years.values()):
        raise ValueError("County inventory changed or is incomplete")
    if repeat != grouped:
        raise ValueError("Monthly aggregate changed during acquisition")
    totals = Counter()
    for (year, *_), n in grouped.items():
        totals[year,] += n
    if totals != years:
        raise ValueError("Year and month counts differ")
    return grouped


def aggregate(groups):
    monthly = {key:Counter() for key in CELLS}
    excluded = Counter()
    for (year, month, intersection, local), n in groups.items():
        if year not in YEARS:
            excluded[year] += n
            continue
        if type(month) is not int or month not in range(1,13):
            raise ValueError("Missing or invalid month")
        if any(type(v) is not int or v not in (0,1) for v in (intersection,local)):
            raise ValueError("Review nonbinary KDOT flags")
        monthly["all"][year,month] += n
        monthly["intersection" if intersection else "other"][year,month] += n
        if intersection and local:
            monthly["localIntersection"][year,month] += n
    if {y for y,m in monthly["all"]} != set(YEARS):
        raise ValueError("Missing comparison year. Review the rolling source.")
    return monthly, dict(sorted(excluded.items()))


def compare(monthly, months, years=YEARS):
    if not months or len(set(months)) != len(months) or len(months) >= 12 or any(
            type(m) is not int or not 1 <= m <= 12 for m in months):
        raise ValueError("Invalid month window")
    periods = [(y,m) for y in years for m in range(1,13)]
    result = {}
    for label, select in (("window", True), ("remainder", False)):
        keys = [k for k in periods if (k[1] in months) == select]
        days = sum(calendar.monthrange(*key)[1] for key in keys)
        values = {name:sum(monthly[name][key] for key in keys) for name in CELLS}
        if values["intersection"] + values["other"] != values["all"]:
            raise ValueError("Inconsistent intersection counts")
        result[label] = {"days":days, "counts":values}
    # Suppress the whole comparison if either period has a small count.
    for key in CELLS:
        if min(x["counts"][key] for x in result.values()) < MIN_REPORTS:
            for side in result.values():
                side["counts"][key] = None
    for side in result.values():
        side["per100Days"] = {k:round(n*100/side["days"],3) if n is not None else None
                              for k,n in side["counts"].items()}
    return result


def contrasts(data, months, comparison):
    """Calendar-day rate ratio with a descriptive independent-Poisson log interval."""
    result = {}
    for key in ("all","intersection","other"):
        a,b = (comparison[k] for k in ("window","remainder"))
        x,y = a["counts"][key],b["counts"][key]
        if x is None or y is None:
            result[key] = None
            continue
        ratio = x * b["days"] / (y * a["days"])
        margin = 1.96 * sqrt(1/x + 1/y)
        higher, equal, leave_out = 0, 0, []
        for year in YEARS:
            w = sum(data[key][year,m] for m in months)
            total = sum(data[key][year,m] for m in range(1,13))
            days = sum(calendar.monthrange(year,m)[1] for m in months)
            other_days = 365 + calendar.isleap(year) - days
            higher += int(w*other_days > (total-w)*days)
            equal += int(w*other_days == (total-w)*days)
            if min(x-w,y-total+w) >= MIN_REPORTS:
                leave_out.append((x-w)*(b["days"]-other_days)/((y-total+w)*(a["days"]-days)))
        result[key] = {"reportRatio":round(ratio,4),
                       "approxPoisson95":[round(ratio*exp(z*margin),4) for z in (-1,1)],
                       "higherYears":higher, "tiedYears":equal,
                       "leaveOneYearOutRange":([round(min(leave_out),4),round(max(leave_out),4)]
                                              if len(leave_out)==len(YEARS) else None)}
    return result


def flag_audit(data):
    # Separate calls avoid a cross-classification of infrequent crash attributes.
    result = {}
    for flag in ("URBAN_INDICATOR","VISIBILITY_IMPAIRMENT_ACCS"):
        grouped = fetch_groups(("ACC_YEAR","EA_INTERSECTIONS",flag))
        totals = Counter()
        covered = Counter()
        for (year, intersection, value), count in grouped.items():
            if year not in YEARS:
                continue
            if any(type(code) is not int or code not in (0,1) for code in (intersection,value)):
                raise ValueError("Nonbinary crash flag")
            covered[year,intersection] += count
            if intersection:
                totals[value] += count
        for year in YEARS:
            for code, name in enumerate(("other","intersection")):
                if covered[year,code] != sum(data[name][year,m] for m in range(1,13)):
                    raise ValueError("Flag audit inventory mismatch")
        result[flag] = {"bothCodesRepresented": bool(totals[0] and totals[1]),
                        "valueOne": totals[1] if min(totals[0],totals[1])>=MIN_REPORTS else None}
    return result


def report(groups):
    data, excluded = aggregate(groups)
    digest = sha256(json.dumps(sorted(groups.items()), separators=(",",":")).encode()).hexdigest()
    windows = {label:compare(data, months) for label,months in WINDOWS.items()}
    return {"source":LAYER,"checkedAt":datetime.now(timezone.utc).isoformat(),
            "sourceAggregateSHA256":digest, "inventory":sum(groups.values()),
            "included":sum(data["all"].values()), "excludedByYear":excluded,
            "startYear":min(YEARS), "endYear":max(YEARS), "trafficExposure":None,
            "cropOnCrashDate":None, "terrainVisibility":None,
            "windows":windows, "contrasts":{label:contrasts(data,months,windows[label])
                                         for label,months in WINDOWS.items()}}


if __name__ == "__main__":
    groups = acquire()
    result = report(groups)
    result["intersectionFlagAudit"] = flag_audit(aggregate(groups)[0])
    print("Seasonal summary", json.dumps(result, allow_nan=False))
