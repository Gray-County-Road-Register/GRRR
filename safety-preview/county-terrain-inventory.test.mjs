import test from "node:test";
import assert from "node:assert/strict";
import {countyBounds,rectangleCoverage,countyInventory} from "./county-terrain-inventory.mjs";
const feature={type:"Feature",properties:{GEOID:"20069",STATE:"20",COUNTY:"069",NAME:"Gray County"},geometry:{type:"Polygon",coordinates:[[[-100.6,37.5],[-100.2,37.5],[-100.2,38],[-100.6,38],[-100.6,37.5]]]}};
const body={type:"FeatureCollection",features:[feature]};
test("pinned county extent",()=>assert.deepEqual(countyBounds(body),[-100.6,37.5,-100.2,38]));
test("reject wrong county, missing or unclosed geometry and CRS",()=>{
  assert.throws(()=>countyBounds({...body,features:[]}));
  assert.throws(()=>countyBounds({...body,crs:{properties:{name:"EPSG:3857"}}}));
  assert.throws(()=>countyBounds({...body,features:[{...feature,properties:{...feature.properties,GEOID:"20071"}}]}));
  assert.throws(()=>countyBounds({...body,features:[{...feature,geometry:{type:"Polygon",coordinates:[feature.geometry.coordinates[0].slice(0,4)]}}]}));
});
test("union of overlapping rectangles avoids double counting",()=>{
  assert.deepEqual(rectangleCoverage([0,0,2,2],[[0,0,1.5,2],[1,0,2,2]]),{rectangleFraction:1,rectangleGaps:0,boundingRectanglesCoverQuery:true,rasterCoverageVerified:false});
});
test("sliver gaps and disjoint rectangles never imply full cover",()=>{
  const a=rectangleCoverage([0,0,2,2],[[0,0,1,2],[1.01,0,2,2],[4,4,5,5]]);
  assert.ok(a.rectangleFraction<1);assert.equal(a.boundingRectanglesCoverQuery,false);
  assert.equal(rectangleCoverage([0,0,2,2],[]).rectangleFraction,0);
});
test("vertical gaps and invalid boxes",()=>{
  assert.equal(rectangleCoverage([0,0,2,2],[[0,0,2,1],[0,1.1,2,2]]).boundingRectanglesCoverQuery,false);
  assert.throws(()=>rectangleCoverage([0,0,0,2],[]));
});
test("live-shaped mock ties exact boundary to query and preserves unknown raster coverage",async()=>{
  const result=await countyInventory({fetcher:async u=>{
    if(u.hostname==="tigerweb.geo.census.gov"){
      assert.equal(u.searchParams.get("where"),"GEOID = '20069'");
      return {ok:true,text:async()=>JSON.stringify(body)};
    }
    assert.equal(u.searchParams.get("bbox"),[-100.6-.02,37.5-.02,-100.2+.02,38+.02].join(","));
    return {ok:true,json:async()=>({total:0,items:[]})};
  }});
  assert.equal(result.countyBoundary.sha256.length,64);
  assert.equal(result.coverageScreen.rasterCoverageVerified,false);
  assert.equal(result.coverageVerified,false);
});
