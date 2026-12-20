"""Gray County traffic context. Spatial matches are review candidates only."""
import calendar
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
import json
import os
import math
from pathlib import Path
import sys

from traffic_sources import digest, encode, require, FEDERAL, LAYERS
from traffic_count_dates import reported_count_dates

FIPS='20069'
SHAS={'AADT_Flow_Map':'7f0ee77f41c64b1a810ea744a4b76efb',
      'AADT_NonState':'cc05252d8a724d7580e0a7a14437d00c',
      'Speed_Limits':'9d642d977f5f4525be1c51c47dc2f9ed'}

# Reviewed for reproducibility only. Never a baseline for rate estimation.
BASELINE={
    "AADT_Flow_Map": "1b026c04b0d727d8b7d769962db464bdc445e96c7af419391d306bc0bd68a1ed",
    "AADT_NonState": "2f1850a16a5b557bfc4d5fd086079c742fbbae1b06ad5406d232488b81fc5399",
    "Speed_Limits": "c4d76c3276fb339fc4327fa33f0e954e545bff2ec60040ce60f9052cf3a66579",
    "crossings": "186c74d65c8a57c2b0154e93800869f2424a2e9b4c8fc74f0731af70488809e8",
    "daily": "0200cd7e6006785fc5fd38cbff5ab9a5f887f41a900b0e26d14bde004d63d890",
    "freight": "95bbad45c735322e8538096e17297755851bd634c76f8abe9872e4acba07d949",
    "rail_reports": "db5ab885be033a15eb945af4d34f772a26fee8f657ef5aa126491f33a17f7d54",
    "links": "f2b163095731e775c60d3c36954e84540aa09244eb7eed7c3b4c53c6bf59cc81"
}


def changes(current):
    require(set(current)==set(BASELINE), 'analysis manifest missing or added a source')
    return sorted(k for k,v in current.items() if v!=BASELINE[k])


def number(v):
    require(type(v) in (str,int,float) and math.isfinite(float(v)) and float(v)>=0,'invalid nonnegative number')
    return float(v)

def unique(rows,key):
    require(rows and len(set(map(key,rows)))==len(rows),'empty or duplicate records')

def monthly(rows):
    unique(rows,lambda r:r['date'][:10])
    by=defaultdict(list)
    for row in rows:
        require((row['county_fips'],row['state_code'],row['level'])==(FIPS,'KS','County'),'wrong mobility geography')
        day=date.fromisoformat(row['date'][:10])
        by[day.strftime('%Y-%m')].append(number(row['trips']) if row.get('trips') is not None else None)
    first,last=sorted(by)[0],sorted(by)[-1]
    periods=[]
    for y in range(int(first[:4]),int(last[:4])+1):
        for m in range(1,13):
            key=f'{y:04d}-{m:02d}'
            if first<=key<=last:
                values=[v for v in by[key] if v is not None]
                days=calendar.monthrange(y,m)[1]
                periods.append(dict(month=key,expectedDays=days,reportedDays=len(values),
                                    meanDailyTrips=sum(values)/days if len(values)==days else None))
    return periods

def freight(rows):
    def pair(r):
        ids=(r['orig_county_fips'].zfill(5),r['dest_ctfips'].zfill(5))
        require(FIPS in ids and all(v.isdigit() and len(v)==5 for v in ids) and str(r['year'])=='2025','wrong freight cohort')
        return ids
    unique(rows,pair)
    bins=Counter()
    for r in rows:
        times=[number(r['tt_percentile_'+k]) for k in ('25','50','75')]
        require(times==sorted(times) and r['pair_moves'],'invalid freight data')
        bins[r['pair_moves']]+=1
    return dict(directedPairs=len(rows),sampleMoveBands=dict(bins),year=2025)

def crossing_summary(rows):
    unique(rows,lambda r:r['crossingid'])
    years=Counter()
    n=0
    for r in rows:
        require(r['countycode']==FIPS and r['statecode']=='20','wrong crossing county')
        require(r['crossingclosed'] in ('Yes','No') and r['crossingtype'] in ('Public','Private'),'unknown crossing code')
        if (r['crossingclosed'],r['crossingtype'],r['crossingposition'],r['crossingpurpose'])!=('No','Public','At Grade','Highway'):
            continue
        n+=1
        if r.get('annualaveragedailytrafficcount') and r.get('annualaveragedailytrafficyear'):
            number(r['annualaveragedailytrafficcount'])
            year=int(r['annualaveragedailytrafficyear'])
            require(1900<=year<=date.today().year,'invalid count year')
            years[str(year)]+=1
    return dict(inventory=len(rows),openPublicHighwayAtGrade=n,datedTrafficCounts=dict(years),undatedOrMissing=n-sum(years.values()))

def roadway(name,rows,source_reference=None,as_of=None):
    props=[x['properties'] for x in rows]
    unique(props,lambda p:p['EventID'])
    limit=name=='Speed_Limits'
    fields=['SpeedLimit'] if limit else ['AADTCount','CombinationTruck','SingleUnitTruck']
    for p in props:
        require(p['RouteID'] and p['EventID'] and p['FromMeasure']<p['ToMeasure'],'invalid event')
        require(p['KDOTUseOnly'] is None and p['LocError']=='NO ERROR' and p['LRSToDate'] is None,'review event status')
        require(p['LRSFromDate'] is not None and
                datetime.fromtimestamp(number(p['LRSFromDate'])/1000,timezone.utc).date()<=date.today(),'future or missing effective date')
        if limit:
            require(0<number(p['SpeedLimit'])<=100,'implausible speed')
        else:
            require(p['AADTCount'] is not None and
                    sum(number(p[k]) for k in fields[1:] if p[k] is not None)<=number(p['AADTCount']),'invalid volume or truck classes')
            require(1990<=int(p['AADTCountYear'])<=date.today().year,'invalid AADT year')
        for field in fields:
            if p[field] is not None:
                number(p[field])
    stat=dict(records=len(rows),missing={k:sum(p[k] is None for p in props) for k in fields})
    if not limit:
        stat['countYears']=dict(Counter(str(p['AADTCountYear']) for p in props))
        stat['estimateYears']=dict(stat['countYears'])
        stat['countDateProvenance']=reported_count_dates(
            name,props,as_of if as_of is not None else datetime.now(timezone.utc),source_reference)
    return stat

def summary(data,source_metadata=None,as_of=None):
    metadata=source_metadata or {}
    result={k:roadway(k,data[k],metadata.get(k,{}).get('countDateTimeReference'),as_of) for k in LAYERS}
    periods=monthly(data['daily'])
    dates=[x['date'][:10] for x in data['daily']]
    result['daily']=dict(first=min(dates),last=max(dates),records=len(dates),
                         usableDays=sum(p['reportedDays'] for p in periods),
                         completeMonths=sum(p['meanDailyTrips'] is not None for p in periods))
    result['freight']=freight(data['freight'])
    result['crossings']=crossing_summary(data['crossings'])
    rail=data['rail_reports']
    unique(rail,lambda r:r['calendar_year'])
    for x in rail:
        require(2008<=int(x['calendar_year'])<=date.today().year and
                0<int(x['reports'])<=int(x['records']) and 0<=int(x['crossings'])<=int(x['records']),'invalid FRA totals')
    result['rail_reports']=dict(recordsSince2008=sum(int(x['records']) for x in rail),mergeWithCrashTotals=False)
    return result, periods

def candidates(data,raw):
    from pyproj import CRS, Transformer, network
    from shapely.geometry import shape
    from shapely.ops import transform
    from shapely import STRtree
    network.set_network_enabled(False)
    crs=CRS.from_epsg(6468)
    scale=crs.axis_info[0].unit_conversion_factor
    require('Kansas South' in crs.name and scale>0,'unexpected projected CRS')
    op=Transformer.from_crs(4326,crs,always_xy=True,allow_ballpark=False)
    def project(feature):
        line=transform(op.transform,shape(feature['geometry']))
        require(line.is_valid and not line.is_empty and line.length>0 and
                line.geom_type in ('LineString','MultiLineString'),'invalid geometry')
        return line
    require(digest(raw)=='4bb0e02ddcef1527c02415bf179b97a8666f46fbbf542852460b9997ee6aba52','review new registry geometry')
    segments=json.loads(raw)['features']
    unique(segments,lambda f:f['properties']['NGSEGID'].strip())
    require(len(segments)==1985,'road inventory changed; rebaseline')
    paths=[project(f) for f in segments]
    index=STRtree(paths)
    links=[{'roadId':'ng911:'+s['properties']['NGSEGID'].strip(),'candidates':{},'accepted':False} for s in segments]
    for key in LAYERS:
        for event in data[key]:
            line=project(event)
            zone=line.buffer(15/scale,cap_style='flat')
            for i in index.query(zone):
                road=paths[i]
                overlap=road.intersection(zone).length
                if overlap*scale>=50 and overlap/road.length>=.5:
                    links[i]['candidates'].setdefault(key,[]).append(dict(eventId=event['properties']['EventID'],
                            coveredFraction=round(overlap/road.length,6)))
    return dict(crs=crs.name,epsg=6468,operationAccuracyM=op.accuracy,sourceSHA256=digest(raw),
                status='unverified proximity only',roads=sorted(links,key=lambda x:x['roadId']))

def guard(stats):
    # Frozen initial cohort floors trigger review of deletions and changed scope.
    require(stats['daily']['completeMonths']>=62 and stats['daily']['usableDays']>=1922 and
            stats['daily']['first']=='2019-01-01' and stats['daily']['last']=='2024-04-06','historical mobility drift')
    require(stats['freight']['directedPairs']>=1336 and stats['crossings']['inventory']>=62 and
            stats['crossings']['openPublicHighwayAtGrade']>=42,'federal coverage loss')
    for key,floor in zip(LAYERS,(33,67,34)):
        require(floor<=stats[key]['records']<=floor*1.5,'review KDOT inventory change')
        if key!='Speed_Limits':
            require(len(stats[key]['countYears'])==1 and min(map(int,stats[key]['countYears']))>=2025,'mixed or obsolete traffic vintage')
    require(stats[LAYERS[0]]['countYears'].keys()==stats[LAYERS[1]]['countYears'].keys(),'unmatched count years')


def analyze(folder,registry):
    manifest=json.loads((folder/'manifest.json').read_bytes())
    require(manifest['complete'] and manifest['county']==FIPS,'incomplete stage')
    data={}
    for key in LAYERS+list(FEDERAL):
        item=manifest['sources'][key]
        expected=SHAS[key] if key in LAYERS else FEDERAL[key][1]
        require(item['sourceId']==expected and item['status']=='staged','unexpected source')
        raw=(folder/(key+'.json')).read_bytes()
        require(digest(raw)==item['sha256'],'digest mismatch')
        data[key]=json.loads(raw)
        require(len(data[key])==item['count'],'record count mismatch')
    stats,periods=summary(data,manifest['sources'],datetime.fromisoformat(manifest['completedUTC']))
    guard(stats)
    match=candidates(data,registry.read_bytes())
    coverage={}
    for which in [LAYERS[:2],LAYERS[2:]]:
        counts=Counter(sum(len(item['candidates'].get(k,[])) for k in which) for item in match['roads'])
        coverage['traffic' if len(which)==2 else 'speed']=dict(none=counts[0],one=counts[1],multiple=sum(counts.values())-counts[0]-counts[1])
    station=json.loads((folder/'tmas.json').read_bytes())
    require(station['county']==FIPS and station['recordsInQueryWindow']>0,'invalid station inventory')
    detected=changes({**{k:v['sha256'] for k,v in manifest['sources'].items()},'links':digest(encode(match))})
    if station['insideOrBoundary']:
        detected.append('station inventory — check local coverage')
    result=dict(changesFromPilot=detected,sourceSummary=stats,candidateLinks=coverage,county=FIPS,acceptedLinks=0,
                rateEstimationAllowed=False,publicRelease=False,manifestSHA256=digest((folder/'manifest.json').read_bytes()))
    for name,value in [('candidate-links',match),('monthly-mobility',periods),('analysis',result)]:
        (folder/(name+'.json')).write_bytes(encode(value))
    checks={k:{f:v[f] for f in ['sourceId','updated','count','sha256']} for k,v in manifest['sources'].items()}
    (folder/'checksums.json').write_bytes(encode(dict(sources=checks,completedUTC=manifest['completedUTC'],
        registry=match['sourceSHA256'],links=digest(encode(match)),stations=digest((folder/'tmas.json').read_bytes()))))
    if 'GITHUB_STEP_SUMMARY' in os.environ:
        with open(os.environ['GITHUB_STEP_SUMMARY'],'a') as step:
            print('## Gray County traffic context',file=step)
            print('Retrieved',manifest['completedUTC'],file=step)
            print('\n| Input | Records |\n| --- | ---: |',file=step)
            for k,v in checks.items():
                print('|',k,'|',v['count'],'|',file=step)
            print('\n### AADT estimate years and count-date provenance',file=step)
            print('| Layer | Estimate years (AADTCountYear) | Source-reported UTC dates (AADTCountDate) | Nominal candidates | Missing / invalid / future / ambiguous | Verified physical dates / unknown |',file=step)
            print('| --- | --- | --- | ---: | --- | --- |',file=step)
            for k in LAYERS[:2]:
                s=stats[k]
                p=s['countDateProvenance']
                c=p['statusCounts']
                d=p['physicalCountDates']
                years=', '.join(f'{y}: {n}' for y,n in sorted(s['estimateYears'].items()))
                dates=', '.join(f'{v}: {n}' for v,n in sorted(p['reportedUtcDates'].items())) or 'none'
                print(f"| {k} | {years} | {dates} | {c['nominalYearDateCandidate']} | {c['missing']} / {c['invalid']} / {c['future']} / {c['ambiguous']} | {d['verified']} / {d['unknown']} |",file=step)
                print(f"Year relation for {k}: {p['reportedYearRelation']}",file=step)
            print('Source epoch decoding is UTC only; physical count dates and source date semantics remain unknown absent explicit measurement evidence.',file=step)
            print('\nPermanent station points in or on Gray County',len(station['insideOrBoundary']),file=step)
            print('\nChanges since the December 2026 pilot',', '.join(detected) or 'none detected',file=step)
            print('\nNo accepted roadway links. No crash rates. Review all changes before use.',file=step)
    print('traffic',json.dumps(result,sort_keys=True))

if __name__=='__main__':
    analyze(Path(sys.argv[1]),Path(sys.argv[2]))
