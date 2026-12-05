import assert from 'node:assert/strict';import {photoLocations} from '../photo-map.mjs';
const road={properties:{NGSEGID:'test'},geometry:{type:'LineString',coordinates:[[-100,37],[-100,37.01],[-100,37.02]]}};
const r={id:'1',segment_id:'ng911:test',has_approved_photo:true,observed_on:'2026-12-05',position:'north'};
const groups=photoLocations([r,{...r,id:'2'},{...r,id:'3',has_approved_photo:false}],[road]);assert.equal(groups.length,1);assert.equal(groups[0].records.length,2);assert.equal(groups[0].approximate,true);assert(Math.abs(groups[0].lat-37.01)<1e-8);
const exact=photoLocations([{...r,position:'37.005000, -100.000000 (Photo GPS)'}],[road])[0];assert.equal(exact.approximate,false);assert.equal(exact.lat,37.005);
assert.equal(photoLocations([{...r,position:'38.000000, -100.000000 (Photo GPS)'}],[road])[0].approximate,true);
assert.equal(photoLocations([{...r,segment_id:'ng911:missing'}],[road]).length,0);
assert.equal(photoLocations([{...r,position:'37.005,-100 (Private GPS)'}],[road])[0].approximate,true);
console.log('PASS: approved-only markers, midpoint fallback, grouping, reviewed GPS and out-of-range denial');
