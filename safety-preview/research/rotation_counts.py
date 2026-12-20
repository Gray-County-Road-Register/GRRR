"""Read-only KDOT spatial counts for pooled public candidate locations."""
import calendar
from datetime import datetime, timezone
from hashlib import sha256
import json
import math
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, build_opener

from season import LAYER, WHERE, YEARS, MIN_REPORTS, RejectRedirect, fetch_groups, GROUP

SIDES = ("higher","lower")
LIMIT = 250


def parameters(points,year,summer,intersection):
    if year not in YEARS or type(year)!=int or type(summer)!=bool or type(intersection)!=bool:
        raise ValueError("Invalid comparison stratum")
    if not 1 <= len(points) <= LIMIT or len({tuple(p) for p in points}) != len(points):
        raise ValueError("Empty, excessive or duplicate locations")
    if not all(len(p)==2 and -101 < p[0] < -99.9 and 37.3 < p[1] < 38.1 for p in points):
        raise ValueError("Unexpected public coordinates")
    where = WHERE + f" AND ACC_YEAR = '{year}'"
    if summer:
        where += " AND ACC_MONTH_NUMBER IN (7,8,9)"
    if intersection:
        where += " AND EA_INTERSECTIONS = 1"
    return {"f":"json", "where":where, "returnCountOnly":"true", "returnGeometry":"false",
            "inSR":"4326", "geometryType":"esriGeometryMultipoint",
            "geometry":json.dumps({"points":points,"spatialReference":{"wkid":4326}},
                                  separators=(",",":"),allow_nan=False),
            "spatialRel":"esriSpatialRelIntersects", "distance":"250", "units":"esriSRUnit_Meter"}


def checked_response(payload):
    if not isinstance(payload,dict) or "error" in payload or "features" in payload:
        raise ValueError("Expected only a spatial count")
    n = payload.get("count")
    if type(n)!=int or not 0 <= n <= 25000 or payload.get("exceededTransferLimit"):
        raise ValueError("Invalid KDOT count")
    return n


def spatial_count(points,year,summer=False,intersection=False):
    # Read-only POST to the public query endpoint avoids putting a large
    # multipoint in a GET URL. No event geometry, IDs or attributes requested.
    data = urlencode(parameters(points,year,summer,intersection)).encode()
    req = Request(LAYER+"/query",data=data,headers={"User-Agent":"GRRR pooled spatial counts"})
    for attempt in range(3):
        try:
            with build_opener(RejectRedirect()).open(req,timeout=25) as res:
                raw = res.read(8193)
                if len(raw)>8192 or res.status!=200:
                    raise ValueError("Invalid spatial count response")
                return checked_response(json.loads(raw))
        except (URLError,TimeoutError) as exc:
            if (isinstance(exc,HTTPError) and exc.code not in (429,500,502,503,504)) or attempt==2:
                raise
            time.sleep(2**(attempt+1))


def annual_check(release):
    years = fetch_groups(GROUP[:1])
    public = {y:sum(r["year"]==y for r in release["crashes"]) for y in YEARS}
    if sum(years.values()) != release["total"] or any(
            years.get((y,),-1)<public[y] for y in YEARS):
        raise ValueError("KDOT and GRRR inventory changed. Review before matching.")
    return years


def checked_cell(points,year,limits,request=spatial_count):
    if not points:
        if limits != (0,0):
            raise ValueError("Reports without sites")
        return (0,0,0,0)
    total = request(points,year,False,False)
    if not limits[0] <= total <= limits[1]:
        raise ValueError("Spatial count outside rounded-release bounds")
    summer = request(points,year,True,False)
    flagged = request(points,year,False,True)
    joint = request(points,year,True,True)
    if not (0<=joint<=summer<=total and joint<=flagged<=total
            and flagged-joint<=total-summer):
        raise ValueError("Inconsistent seasonal counts")
    return (total,summer,flagged,joint)


def summarize(cells,sites):
    # Each event can appear only once because no two candidate buffers touch
    # and the five year-pairs are disjoint. Keep only pooled outcome counts.
    totals = {}
    for side in SIDES:
        rows = [cells[y,side] for y in YEARS]
        n = sum(sites[y,side] for y in YEARS)
        days = sum(sites[y,side]*(365+calendar.isleap(y)) for y in YEARS)
        if not n:
            raise ValueError("Empty matched arm")
        total,summer,flag,joint = map(sum,zip(*rows,strict=True))
        totals[side] = {"siteYears":n,"summerSiteDays":92*n,"otherSiteDays":days-92*n,
                        "annual":total, "summer":summer, "other":total-summer,
                        "intersectionAnnual":flag, "intersectionSummer":joint,
                        "intersectionOther":flag-joint}
    if totals["higher"]["siteYears"] != totals["lower"]["siteYears"]:
        raise ValueError("Unbalanced site-years")
    for year in YEARS[::2]:
        if any(sites[year,k]!=sites[year+1,SIDES[1-i]] for i,k in enumerate(SIDES)):
            raise ValueError("Unbalanced comparison block")
    for keys in (("annual","summer","other"),
                 ("intersectionAnnual","intersectionSummer","intersectionOther")):
        if min(totals[s][keys[0]] for s in SIDES)<MIN_REPORTS:
            for s in SIDES:
                totals[s][keys[0]]=None
        if any(totals[s][keys[0]] is None or
               min(totals[s][k] for k in keys[1:]) < MIN_REPORTS for s in SIDES):
            for k in keys[1:]:
                for s in SIDES:
                    totals[s][k]=None
    return totals


def contrast(pooled):
    """Calendar site-day frequency ratios, not traffic-adjusted risk estimates."""
    def ratio(keys):
        logs, variance = 0., 0.
        for sign,key in zip((1,-1),keys,strict=False):
            for side,direction in zip(SIDES,(1,-1),strict=True):
                row = pooled[side]
                count = row[key]
                if count is None or count < MIN_REPORTS:
                    return None
                days = (row["summerSiteDays"] if key=="summer" else row["otherSiteDays"]
                        if key=="other" else row["summerSiteDays"]+row["otherSiteDays"])
                logs += direction*sign*math.log(count/days)
                variance += 1/count
        delta = 1.96*math.sqrt(variance)
        return [round(math.exp(logs+x),4) for x in (0,-delta,delta)]

    return {**{key:ratio([key]) for key in ("annual","summer","other","intersectionAnnual")},
            "summerRelativeToOther":ratio(["summer","other"])}


def stability(cells,sites,pooled):
    """Only return whether direction is stable, never counts for a small block."""
    out = {}
    for name,pos in (("annual",0),("summer",1)):
        if any(pooled[s][name] is None for s in SIDES):
            out[name] = None
            continue
        def difference(years):
            counts = [sum(cells[y,s][pos] for y in years) for s in SIDES]
            days = [sum(sites[y,s]*(92 if pos else 365+calendar.isleap(y)) for y in years)
                    for s in SIDES]
            if min(days) <= 0:
                return None
            return counts[0]*days[1]-counts[1]*days[0]
        full = difference(YEARS)
        reduced = [difference([y for y in YEARS if y not in (a,a+1)]) for a in YEARS[::2]]
        out[name] = (None if not full or None in reduced else
                     all(x*full>0 for x in reduced))
    return out


def verify_counts(nodes, groups, limits, release, request=spatial_count):
    first = annual_check(release)
    cells,sites = {},{}
    for year in YEARS:
        for side in SIDES:
            idx = groups[year][side]
            points = [nodes[i]["xy"] for i in idx]
            sites[year,side] = len(points)
            cells[year,side] = checked_cell(points,year,limits[year,side],request)
        if sum(cells[year,s][0] for s in SIDES)>first[(year,)]:
            raise ValueError("Exceeded annual KDOT reports")
        print("Reconciled pooled spatial counts",year,flush=True)
    if first != annual_check(release):
        raise ValueError("County inventory changed during analysis")
    records = [[year,side,*cells[year,side]] for year in YEARS for side in SIDES]
    pooled = summarize(cells,sites)
    return {"checkedAt":datetime.now(timezone.utc).isoformat(),"source":LAYER,
            "cellsSHA256":sha256(json.dumps(records,separators=(",",":")).encode()).hexdigest(),
            "yearGroupsVerified":len(records), "suppressBelow":MIN_REPORTS,
            "pooled":pooled, "ratiosApprox95":contrast(pooled),
            "directionRetainedAfterDroppingAnyBlock":stability(cells,sites,pooled)}
