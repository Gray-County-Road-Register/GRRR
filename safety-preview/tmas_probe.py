"""Check public NTAD permanent stations geographically. Never substitute outside counters."""
import json
from pathlib import Path
import sys
from traffic_sources import county, encode, fetch, require

URL=('https://services.arcgis.com/xOi1kZaI0eWDREZv/ArcGIS/rest/services/'
     'NTAD_Travel_Monitoring_Analysis_System_Stations/FeatureServer/0')

def classify(features,boundary):
    from shapely.geometry import shape
    from pyproj import Transformer
    from shapely.ops import transform
    project=Transformer.from_crs(4326,6468,always_xy=True,allow_ballpark=False).transform
    polygon=transform(project,boundary)
    rows=[]
    ids=set()
    for row in features:
        p=row['properties']
        point=shape(row['geometry'])
        require(point.geom_type=='Point' and point.is_valid and p['Station_Id'] and p['state'],'invalid station')
        require(p['OBJECTID'] not in ids,'duplicate station record')
        ids.add(p['OBJECTID'])
        require(-103<point.x<-94 and 36<point.y<41,'unexpected station coordinates')
        if boundary.covers(point):
            status='inside-or-on-boundary'
        else:
            status='outside'
        dist=polygon.distance(transform(project,point))
        rows.append(dict(station=p['Station_Id'],state=p['state'],position=status,
                         distanceToCountyGridM=round(dist,1),lon=point.x,lat=point.y))
    return sorted(rows,key=lambda x:(x['distanceToCountyGridM'],x['station']))

def run(directory):
    log=[]
    poly=county(log)
    info=fetch(log,URL,f='json')
    require(info['name']=='Travel Monitoring Analysis System Stations' and
            'unrestricted public use' in info['copyrightText'].lower(),'station layer or terms changed')
    q=dict(where='1=1',geometry='-102.05,37.0,-94.62,40.0',inSR=4326,
           geometryType='esriGeometryEnvelope',spatialRel='esriSpatialRelIntersects')
    url=URL+'/query'
    count=fetch(log,url,**q,returnCountOnly='true',f='json')['count']
    rows=fetch(log,url,**q,outFields='OBJECTID,Station_Id,state',outSR=4326,returnGeometry='true',f='geojson')
    require(0<count<2000 and not rows.get('exceededTransferLimit') and len(rows['features'])==count,'station inventory incomplete')
    ordered=classify(rows['features'],poly)
    inside=[r for r in ordered if r['position']!='outside']
    report=dict(source=URL,county='20069',sourceUpdated=info.get('editingInfo',{}).get('lastEditDate'),
                recordsInQueryWindow=count,insideOrBoundary=inside,requests=log,
                nearestOutside=[r for r in ordered if r['position']=='outside'][:3],
                caveat='State-submitted inventory only. No inference of station uptime or roadway volumes.')
    (directory/'tmas.json').write_bytes(encode(report))
    print('TMAS:',len(inside),'points inside or on county boundary')

if __name__=='__main__':
    run(Path(sys.argv[1]))
