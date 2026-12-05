import assert from 'node:assert/strict';import fs from 'node:fs';import {distanceToRoad,sortRoadsByDistance,formatRoadDistance} from '../road-distance.mjs';
const road=(id,coordinates,type='LineString')=>({properties:{NGSEGID:id},geometry:{type,coordinates}});
const long=road('long',[[-100,37.01],[-100,37.05]]),near=road('near',[[-100.1,37],[-99.9,37]]),multi=road('multi',[[[-100,37.02],[-100,37.03]],[[-100.01,37.001],[-99.99,37.001]]],'MultiLineString');
const ranked=sortRoadsByDistance([long,multi,near],37,-100);assert.deepEqual(ranked.map(x=>x.road.properties.NGSEGID),['near','multi','long']);assert.equal(ranked[0].distance,0);assert(Math.abs(ranked[1].distance-111.32)<.01);assert(Math.abs(distanceToRoad(long,37,-100)-1113.2)<.01);
assert.equal(distanceToRoad(long,NaN,-100),Infinity);assert.equal(formatRoadDistance(1609.344),'≈ 1.00 mi');assert.equal(formatRoadDistance(30.48),'≈ 100 ft');
assert.deepEqual(sortRoadsByDistance([near,{...near,properties:{NGSEGID:'tie'}}],37,-100).map(x=>x.road.properties.NGSEGID),['near','tie']);
const roads=JSON.parse(fs.readFileSync('data/gray-roads.geojson','utf8')).features;const sorted=sortRoadsByDistance(roads,37.6,-100.4);assert.equal(sorted.length,1985);assert(sorted.every((x,i)=>Number.isFinite(x.distance)&&(!i||x.distance>=sorted[i-1].distance)));
const html=fs.readFileSync('index.html','utf8'),app=fs.readFileSync('app.js','utf8');assert(html.includes('id="road-sort-near"'));assert(html.includes('id="road-sort-name"'));assert(app.includes('state.roadSortRequest'));assert(app.includes('function applyRoadSortGPS'));assert(app.includes('state.roadSortDistances.get(seg(road))'));
console.log('PASS: nearest line and multiline distances, stable ties, display units, and sorted distances for all 1985 road sections');
