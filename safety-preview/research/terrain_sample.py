"""Five-tile raw terrain and crop diagnostics. Never assign heights to real corners."""
from collections import Counter
from hashlib import sha256, file_digest
import importlib
import json
from pathlib import Path
import subprocess
import sys

import numpy as np

from context import native_window, verified_tiles
from corners import identify, paired, switch, BLOCKS, RADIUS
from panel import get_inputs, operation, project
from pilot import configure_grid
from rotation import fraction, isolated, YEARS
from stage import PINS, ROOT, extract

CATALOG = {"artifact":16703359631,"run":49181879573,
           "sha256":"a834e8c3b5c6073acc3853a5115bb2548b5f87b7bda0f4838ee4f04906f7361d"}
CENTRAL = PINS["dem"]
PROJECT = "KS_StatewideFordGray_2018_A18"
CAP = 256*1024**2
POSITIONS = {"north":(.5,.8),"east":(.8,.5),"south":(.5,.2),"west":(.2,.5)}
KINDS = ("middleHigher","middleLower","other","unknown")


def stage_catalog(folder):
    data = subprocess.check_output(["gh","api",
        f"repos/Gray-County-Road-Register/GRRR/actions/artifacts/{CATALOG['artifact']}/zip"],
        timeout=60)
    extract(data,CATALOG,folder)


def choose(catalog):
    """Pick by geography alone, inside the county bounding box and same project."""
    if (catalog["countyFips"]!="20069" or catalog["total"]!=len(catalog["products"]) or
            len(set(p["sourceId"] for p in catalog["products"]))!=catalog["total"]):
        raise ValueError("Incomplete county inventory")
    w,s,e,n = catalog["countyBoundary"]["bounds"]
    if not -101<w<e<-99.9 or not 37.3<s<n<38.1:
        raise ValueError("Unexpected county extent")
    eligible = {}
    for p in catalog["products"]:
        url = p["downloadURL"]
        if (not url.endswith(PROJECT+".tif") or "/Projects/"+PROJECT+"/" not in url or
                type(p["sizeInBytes"])!=int or not 0<p["sizeInBytes"]<=CAP):
            continue
        a,b,c,d = p["bounds"]
        u,v = ((a+c)/2-w)/(e-w), ((b+d)/2-s)/(n-s)
        if 0<=u<=1 and 0<=v<=1:
            eligible[p["sourceId"]] = (p,u,v)
    central = eligible.pop(CENTRAL["sourceId"])[0]
    if central["downloadURL"]!=CENTRAL["url"] or central["sizeInBytes"]!=CENTRAL["bytes"]:
        raise ValueError("Reference tile mismatch")
    picks = {"center":central}
    for name,(tx,ty) in POSITIONS.items():
        matches = sorted(((u-tx)**2+(v-ty)**2,k) for k,(_,u,v) in eligible.items())
        if not matches or matches[0][0]>.25**2:
            raise ValueError("No bounded same-project sample for "+name)
        picks[name] = eligible.pop(matches[0][1])[0]
    return picks


def verified_path(folder, name, p, reader, pinned):
    path = folder/(name+".tif")
    if not path.exists():
        reader.fetch_asset(p["downloadURL"],path,p["sizeInBytes"])
    if not 0<path.stat().st_size==p["sizeInBytes"]<=CAP:
        raise ValueError("Unexpected tile size")
    with path.open("rb") as stream:
        digest = file_digest(stream,"sha256").hexdigest()
    descriptor = dict(sourceId=p["sourceId"],url=p["downloadURL"],bytes=p["sizeInBytes"],sha256=digest)
    if ((name=="center" and digest!=CENTRAL["sha256"]) or
            (pinned is not None and descriptor!=pinned[name]["source"])):
        raise ValueError("Terrain digest or source changed")
    return path,descriptor


def select_nodes(xy, nodes, bounds, seen):
    left,bottom,right,top = bounds
    chosen = [i for i,(x,y) in enumerate(xy)
              if left+300<=x<=right-300 and bottom+300<=y<=top-300
              and nodes[i]["grade"]=="unverified" and len(nodes[i]["legs"]) in (3,4)]
    if not 1<=len(chosen)<=200:
        raise ValueError(f"Unexpected eligible node count {len(chosen)}")
    if seen.intersection(chosen):
        raise ValueError("Duplicated sample between terrain tiles")
    seen.update(chosen)
    return chosen


def sample(folder, inputs, picks, pinned):
    import rasterio
    reader = importlib.import_module("terrain-pilot")
    profile = importlib.import_module("terrain-profile").pixel_profile
    datum = importlib.import_module("spatial-reference")
    tr,op = operation(CENTRAL["nativeEPSG"])
    crop,crs = operation(5070)
    xy = project(tr,[node["xy"] for node in inputs["nodes"]])
    tiles,points,kinds,seen,keys = {},[],[],set(),[]
    alternatives = {125:{},175:{}}
    for name,p in picks.items():
        path,src = verified_path(folder,name,p,reader,pinned)
        print("Source",name,json.dumps(src),flush=True)
        with rasterio.open(path) as ds:
            if (ds.driver!="GTiff" or ds.crs.to_epsg()!=CENTRAL["nativeEPSG"] or
                    ds.width*ds.height>reader.MAX_PIXELS or ds.count!=1 or
                    ds.scales!=(1.0,) or ds.offsets!=(0.0,)):
                raise ValueError("Unexpected terrain product")
            _,gate = datum.evaluate_manifest(dict(nativeHorizontalEPSG=ds.crs.to_epsg(),
                       documentedHorizontalEPSG=CENTRAL["reportedEPSG"],containsElevations=True),.25)
            if gate["status"]!="blocked":
                raise ValueError("Re-review reference before proceeding")
            idx = select_nodes(xy,inputs["nodes"],ds.bounds,seen)
            read = lambda a,b:profile(ds,a,b)
            centers,types,audit = identify(inputs,idx,tr,crop,read,keys)
            for d in alternatives:
                names = []
                pts,patterns,_ = identify(inputs,idx,tr,crop,read,names,d)
                for key,pt,pattern in zip(names,pts,patterns,strict=True):
                    if key in alternatives[d]:
                        raise ValueError("Duplicate corner identity")
                    alternatives[d][key] = (pt,pattern)
            audit["selectedNodes"]=len(idx)
            tiles[name] = {"source":src,"geometry":audit,"datum":gate,"patterns":dict(Counter(types)),
                           "bounds":list(ds.bounds),"bandUnit":ds.units[0]}
            points.extend(centers)
            kinds.extend(types)
    return tiles,points,kinds,op,crs,keys,alternatives


def majority(kinds,windows,year):
    """Corn only. Never transfer district timing to a different crop."""
    result = {}
    for k in KINDS:
        cells = [windows[year,i] for i,v in enumerate(kinds) if v==k]
        count = robust = missing = 0
        for w in cells:
            x = fraction(w,(1,))
            if x is None:
                missing+=1
            elif x>=.5:
                count+=1
                if x-1/w["centers"]>=.5-1e-12:
                    robust+=1
        result[k] = {"atLeastHalfCorn":count,"afterOnePixel":robust,"missing":missing}
    return result


def station_check(kinds,keys,alternatives,windows,extra):
    """Compare the same corner and same year pair across stations. Count once."""
    if set(alternatives)!={125,175}:
        raise ValueError("Missing comparison stations")
    audit = Counter({k:0 for k in (
        "baseHigher","geometryAtBoth","higherAtBoth","changedAtBase","changedAllStations",
        "stressAtBase","stressAllStations","stressWith2025Corn","stressWith2025CornAll",
        "stressWith2024Corn","coarsePairs","coarseTooFewForLow","finePairs",
        "signalPairs30m","signalPairs10m","robustPairs30m","robustPairs10m","missingAlternates")})
    for i,(kind,key) in enumerate(zip(kinds,keys,strict=True)):
        if kind!="middleHigher":
            continue
        audit["baseHigher"]+=1
        eligible = all(key in others for others in alternatives.values())
        raised = eligible and all(others[key][1]=="middleHigher" for others in alternatives.values())
        audit["geometryAtBoth"]+=int(eligible)
        audit["higherAtBoth"]+=int(raised)
        found = set()
        for y,z in BLOCKS:
            w,v = windows[y,i],windows[z,i]
            if fraction(w) is None or fraction(v) is None:
                raise ValueError("Missing primary coverage")
            if w["resolutionM"]==30:
                audit["coarsePairs"]+=1
                low = w if fraction(w)<fraction(v) else v
                if low["centers"]<10:
                    audit["coarseTooFewForLow"]+=1
            else:
                audit["finePairs"]+=1
            if not switch(w,v):
                continue
            found.add("changedAtBase")
            audit[f"signalPairs{w['resolutionM']}m"]+=1
            alts = [(extra[d,y,i],extra[d,z,i]) for d in alternatives] if eligible else []
            if eligible and any(switch(a,b) is None for a,b in alts):
                audit["missingAlternates"]+=1
                alts = []
            # Require identical high/low order. Rotations in other years cannot substitute.
            same = raised and len(alts)==2 and all(switch(a,b) and
                (fraction(a)>fraction(b))==(fraction(w)>fraction(v)) for a,b in alts)
            if same:
                found.add("changedAllStations")
            if not switch(w,v,True):
                continue
            audit[f"robustPairs{w['resolutionM']}m"]+=1
            found.add("stressAtBase")
            robust = same and all(switch(a,b,True) for a,b in alts)
            if robust:
                found.add("stressAllStations")
            if y==2024:
                for yr,cell in ((2024,w),(2025,v)):
                    if fraction(cell,(1,))>=.5:
                        found.add(f"stressWith{yr}Corn")
                        if yr==2025 and robust and all(fraction(b,(1,))>=.5 for a,b in alts):
                            found.add("stressWith2025CornAll")
        audit.update(found)
    return dict(audit)


def run(folder,wp1):
    sys.path.insert(0,str(wp1/"safety-preview"))
    catalog = json.loads((folder/"gray-terrain-candidates.json").read_text())
    picks = choose(catalog)
    grid = configure_grid(folder)
    ref = ROOT/"terrain-sample-reference.json"
    frozen = json.loads(ref.read_text()) if ref.exists() else None
    inputs = get_inputs()
    tiles,points,kinds,op,crs,keys,alternatives = sample(folder,inputs,picks,frozen["tiles"] if frozen else None)
    owners = [k[0] for k in keys]
    if len(set(keys))!=len(keys):
        raise ValueError("Repeated road pair")
    windows,sources,extra = {},[],{}
    for year in YEARS:
        data,res,source = verified_tiles(folder,year)
        if res!=(10 if year>=2024 else 30):
            raise ValueError("Unexpected crop resolution")
        sources.append(source["manifestSHA256"])
        for i,p in enumerate(points):
            windows[year,i] = native_window(data,p,res,RADIUS)
        # Sensitivity is restricted to the original higher-middle corners.
        for d,others in alternatives.items():
            for i,key in enumerate(keys):
                if kinds[i]=="middleHigher" and key in others:
                    extra[d,year,i] = native_window(data,others[key][0],res,RADIUS)
        del data
    original = json.loads((ROOT/"rotation-reference.json").read_text())["corners"]
    count = sum(tiles["center"]["patterns"].values())
    if (any(tiles["center"]["geometry"][k]!=v for k,v in original["geometry"].items()) or
            paired(kinds[:count],windows)!=original["byProfile"]):
        raise ValueError("Failed to reproduce original tile")
    tr,_ = operation(6468)
    nodes = inputs["nodes"]
    spaced = set(isolated(nodes,project(tr,[n["xy"] for n in nodes])))
    if len(owners)!=len(points) or len(points)!=len(kinds):
        raise ValueError("Unmatched corner membership")
    def cohort(indices):
        types = [kinds[i] for i in indices]
        subset = {(y,j):windows[y,i] for j,i in enumerate(indices) for y in YEARS}
        return {"nodes":len({owners[i] for i in indices}),"corners":len(indices),
                "byProfile":paired(types,subset),"onePixel":paired(types,subset,True),
                "corn":{str(y):majority(types,subset,y) for y in (2024,2025)}}
    metrics = {"all":cohort(range(len(owners))),
               "separated":cohort([i for i,n in enumerate(owners) if n in spaced])}
    sensitivity = station_check(kinds,keys,alternatives,windows,extra)
    print("Station check",json.dumps(sensitivity))
    report = {"stationCheck":sensitivity,"catalog":CATALOG,"tiles":tiles,"metrics":metrics,
              "roadsSHA256":inputs["source"]["roadsSHA256"],"rasterManifests":sources,
              "grid":grid,"terrainCRS":op,"cropCRS":crs,"clearance":None,"crashJoin":False}
    if frozen and "stationCheck" in frozen and frozen["stationCheck"]!=sensitivity:
        raise ValueError("Station check changed")
    if frozen and any(report[k]!=frozen[k] for k in
                      ("tiles","metrics","roadsSHA256","catalog","rasterManifests")):
        raise ValueError("Terrain evidence changed")
    for name,t in tiles.items():
        print("Tile",name,json.dumps(t,allow_nan=False))
    print("Patterns",json.dumps(metrics,allow_nan=False))
    blob = json.dumps(report,indent=2,allow_nan=False)+"\n"
    (folder/"terrain-sample.json").write_text(blob)
    print("Terrain sample digest",sha256(blob.encode()).hexdigest())


if __name__=="__main__":
    folder = Path(sys.argv[1]).resolve()
    if folder.is_relative_to(ROOT.parents[1]) or not folder.is_dir():
        raise ValueError("Use temporary staging outside repository")
    if sys.argv[2]=="--catalog":
        stage_catalog(folder)
    else:
        run(folder,Path(sys.argv[2]))
