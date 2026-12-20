"""Stage public Gray County traffic context without publishing or estimating crash rates."""
import concurrent.futures
import datetime as dt
import hashlib
import json
from pathlib import Path
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

KDOT = 'https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/'
CENSUS = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/1/query'
DOT = 'https://data.transportation.gov/'
BTS = 'https://data.bts.gov/'
LAYERS = ['AADT_Flow_Map','AADT_NonState','Speed_Limits']
FEDERAL = {
    'daily': (BTS, 'w96p-f2qv', 'level,date,state_code,county_fips,county,trips', "county_fips='20069' AND level='County'", 'date'),
    'freight': (BTS, '77a8-zryr', 'orig_county_fips,orig_county_name,dest_ctfips,dest_county_name,year,pair_moves,tt_percentile_25,tt_percentile_50,tt_percentile_75', "orig_county_fips='20069' OR dest_ctfips='20069'", 'orig_county_fips,dest_ctfips'),
    'crossings': (DOT, 'm2f8-22s6', 'statecode,countycode,countyname,crossingid,crossingidsuffix,revisiondate,reportingagencytype,crossingtype,crossingpurpose,crossingposition,crossingclosed,latitude,longitude,annualaveragedailytrafficcount,annualaveragedailytrafficyear,estimatedpercenttrucks,highwayspeedlimit,highwayspeedlimittype,totaldaylightthrutrains,totalnighttimethrutrains', "statecode='20' AND countycode IN ('069','20069')", 'crossingid'),
    'rail_reports': (DOT, '7wn6-i5b9', 'date_extract_y(date) as calendar_year,count(*) as records,count(distinct reportkey) as reports,count(distinct gradecrossingid) as crossings', "statecode='20' AND countycode IN ('069','20069') AND date >= '2008-01-01T00:00:00'", 'calendar_year'),
}
LIMIT=10000
def require(cond, msg):
    if not cond:
        raise ValueError(msg)

def digest(raw):
    return hashlib.sha256(raw).hexdigest()

def encode(obj):
    return (json.dumps(obj, sort_keys=True, separators=(',',':'), allow_nan=False)+'\n').encode()

def fetch(log, url, **params):
    url += ('?' + urllib.parse.urlencode(params)) if params else ''
    for attempt in range(3):
        try:
            req=urllib.request.Request(url,headers={'User-Agent':'GRRR-public-road-research/1.0','Accept':'application/json'})
            with urllib.request.urlopen(req,timeout=45) as response:
                data=response.read(12_000_001)
            break
        except urllib.error.HTTPError as exc:
            if exc.code not in [408,429,500,502,503,504] or attempt==2:
                raise ValueError(f'HTTP {exc.code}') from exc
        except (TimeoutError,urllib.error.URLError):
            if attempt==2:
                raise
        time.sleep(2**attempt)
    require(len(data)<=12_000_000,'response too large')
    log.append(dict(url=url,sha256=digest(data),bytes=len(data)))
    obj=json.loads(data)
    if isinstance(obj,dict) and obj.get('error'):
        raise ValueError(str(obj['error'])[:240])
    return obj

def county(log):
    from shapely.geometry import shape
    geo=fetch(log,CENSUS,where="GEOID='20069'",outFields="GEOID,NAME",outSR=4326,f="geojson")
    require(len(geo['features'])==1 and geo['features'][0]['properties']['GEOID']=='20069','wrong county')
    poly=shape(geo['features'][0]['geometry'])
    require(poly.is_valid and -101 < poly.bounds[0]<poly.bounds[2]<-99 and 37<poly.bounds[1]<poly.bounds[3]<39,'invalid boundary')
    return poly

def federal(name,info):
    host,key,fields,where,order=FEDERAL[name]
    log=info['requests']
    meta=fetch(log,host+'api/views/'+key)
    types={f['fieldName']:f['dataTypeName'] for f in meta['columns']}
    info.update(title=meta['name'],sourceId=key,updated=meta.get('rowsUpdatedAt'),
                license=meta.get('license',{}).get('name'),schema=types)
    require(meta['id']==key and (info['license'] or '').startswith('Public Domain'),'unexpected source or terms')
    params={'$select':fields,'$where':where,'$order':order,'$limit':LIMIT}
    if name=='rail_reports':
        params['$group']='date_extract_y(date)'
    url=host+'resource/'+key+'.json'
    rows=fetch(log,url,**params)
    require(isinstance(rows,list) and 0<len(rows)<LIMIT,'empty or excessive federal results')
    count=fetch(log,url,**{'$select':'count(*) as n','$where':where})
    n=sum(int(x['records']) for x in rows) if name=='rail_reports' else len(rows)
    require(int(count[0]['n'])==n,'federal count mismatch')
    return rows

def roads(name,info,poly):
    from shapely.geometry import shape, mapping
    log=info['requests']
    base=KDOT+name+'/FeatureServer/0'
    meta=fetch(log,base,f='json')
    schema={v['name']:v['type'] for v in meta['fields']}
    use=next(v for v in meta['fields'] if v['name']=='KDOTUseOnly')
    info.update(title=meta['name'],updated=meta.get('editingInfo',{}).get('lastEditDate'),schema=schema,
                useDomain=use.get('domain'),sourceId=meta.get('serviceItemId'),license='Public layer. Redistribution not cleared.')
    if name != 'Speed_Limits':
        # Preserve provider declarations verbatim in the private manifest;
        # missing metadata is unknown and never supplies measurement evidence.
        field=next((f for f in meta['fields'] if f['name']=='AADTCountDate'),{})
        info['countDateTimeReference']={
            'fieldType':field.get('type'),
            'fieldTimeReference':field.get('timeReference'),
            'dateFieldsTimeReference':meta.get('dateFieldsTimeReference'),
            'datesInUnknownTimezone':meta.get('datesInUnknownTimezone'),
            'layerTimeReference':meta.get('timeReference'),
        }
    ext=','.join(map(str,poly.bounds))
    q=dict(geometry=ext,geometryType='esriGeometryEnvelope',inSR=4326,spatialRel='esriSpatialRelIntersects',where='1=1')
    url=base+'/query'
    ids=fetch(log,url,**q,returnIdsOnly='true',f='json')['objectIds']
    require(ids and len(ids)==len(set(ids)) and len(ids)<5000,'unexpected id count')
    info['envelopeCount']=len(ids)
    vals='SpeedLimit,TruckSpeedLimit,NightSpeedLimit' if name=='Speed_Limits' else 'AADTCount,AADTCountYear,AADTCountDate,CombinationTruck,SingleUnitTruck'
    fields='OBJECTID,EventID,RouteID,FromMeasure,ToMeasure,LRSFromDate,LRSToDate,LocError,LastEditedDate,KDOTUseOnly,'+vals
    require(set(fields.split(','))<=set(schema),'layer fields changed')
    result=[]
    seen=set()
    for i in range(0,len(ids),200):
        group=sorted(ids)[i:i+200]
        doc=fetch(log,url,f='geojson',objectIds=','.join(map(str,group)),outFields=fields,outSR=4326,returnM='false',returnZ='false',returnGeometry='true')
        require(not doc.get('exceededTransferLimit') and len(doc['features'])==len(group),'arc transfer mismatch')
        for feature in doc['features']:
            props=feature['properties']
            oid=props['OBJECTID']
            require(oid in group and oid not in seen,'duplicate or wrong ID')
            require(props['KDOTUseOnly'] is None,'unexpected usage flag')
            seen.add(oid)
            geom=shape(feature['geometry'])
            require(geom.geom_type in ('LineString','MultiLineString') and geom.is_valid,'invalid line')
            clip=geom.intersection(poly)
            if clip.is_empty or clip.length==0:continue
            result.append(dict(properties=props,geometry=mapping(clip),type='Feature'))
    after=fetch(log,url,**q,returnIdsOnly='true',f='json')['objectIds']
    require(sorted(ids)==sorted(after) and seen==set(ids) and result,'incomplete or changing roads')
    return sorted(result,key=lambda v:v['properties']['OBJECTID'])

def main(out):
    out.mkdir(exist_ok=False)
    metadata={}
    boundary_log=[]
    boundary=county(boundary_log)
    def work(name):
        entry=metadata[name]={'requests':[],'status':'failed'}
        try:
            if name in FEDERAL:
                rows=federal(name,entry)
            else:
                entry['requests'].extend(boundary_log)
                rows=roads(name,entry,boundary)
            raw=encode(rows)
            (out/(name+'.json')).write_bytes(raw)
            entry.update(status='staged',count=len(rows),sha256=digest(raw))
            print(name,len(rows),flush=True)
        except Exception as e:
            entry['reason']=str(e)[:420]
            print('failed',name,type(e).__name__,flush=True)
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        list(pool.map(work,LAYERS+list(FEDERAL)))
    complete=all(v['status']=='staged' for v in metadata.values())
    manifest=dict(sources=metadata,county='20069',completedUTC=dt.datetime.now(dt.timezone.utc).isoformat(),complete=complete,releaseApproved=False)
    (out/'manifest.json').write_bytes(encode(manifest))
    if not complete:raise SystemExit('Incomplete inventory. Preserve the previous accepted snapshot.')

if __name__=='__main__':
    main(Path(sys.argv[1]))
