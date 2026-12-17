"""Read-only discovery of official public traffic sources. No crash microdata."""
import json,sys,hashlib,urllib.request,urllib.parse
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
KDOT='https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/'
CENSUS='https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/1/query'
DOT='https://data.transportation.gov/'
BTS='https://data.bts.gov/'
layers=['AADT_Flow_Map','AADT_NonState','Speed_Limits']
sources={'county':CENSUS+'?'+urllib.parse.urlencode(dict(where="GEOID='20069'",outFields="GEOID,NAME",outSR=4326,f="geojson")),
         **{k:KDOT+k+'/FeatureServer/0?f=json' for k in layers},
         **{k:host+'api/views/'+k for host,ks in [(BTS,['77a8-zryr','w96p-f2qv','p3sz-y9us']),(DOT,['m2f8-22s6','7wn6-i5b9'])] for k in ks}}
def inspect(item):
    key,url=item
    try:
        with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'GRRR-public-road-research/1.0'}),timeout=40) as r:
            raw=r.read(5000001)
        if len(raw)>5000000: raise ValueError("oversize")
        data=json.loads(raw)
        if 'error' in data:raise ValueError(str(data['error'])[:180])
        info=dict(url=url,digest=hashlib.sha256(raw).hexdigest(),name=data.get("name"),id=data.get("id"),license=data.get("license"),description=data.get("description","")[:1500],fields=[f.get('fieldName',f.get('name')) for f in data.get("columns",data.get("fields",[]))])
        if key=='county':info['geo']=data
        (out/(key+'.json')).write_text(json.dumps(info))
        print(key,info['name'],len(info['fields']),len(raw),flush=True)
    except Exception as exc:
        print(key,type(exc).__name__,str(exc)[:190],flush=True)
if __name__=='__main__':
    out=Path(sys.argv[1]);out.mkdir()
    with ThreadPoolExecutor(4) as pool:list(pool.map(inspect,sources.items()))
