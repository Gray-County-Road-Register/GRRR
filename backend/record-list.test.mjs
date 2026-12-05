import assert from "node:assert/strict";
import {visibleRecords} from "../record-list.mjs";
const rows=[
{id:"a",segment_id:"13",observed_on:"2026-12-04",published_on:"2026-12-05",category:"surface",condition:"poor",description:"Rutting",has_approved_photo:true},
{id:"b",segment_id:"12",observed_on:"2026-12-05",published_on:"2026-12-05",category:"maintenance",condition:"good",description:"Grading",has_approved_photo:false},
{id:"c",segment_id:"14",observed_on:"2026-12-03",published_on:"2026-12-04",category:"drainage",condition:"unknown",description:"Standing water",has_approved_photo:true}];
const ids=x=>x.map(r=>r.id);
assert.deepEqual(ids(visibleRecords(rows)),["b","a","c"]);
assert.deepEqual(ids(visibleRecords(rows,{sort:"oldest"})),["c","a","b"]);
assert.deepEqual(ids(visibleRecords(rows,{sort:"condition"})),["a","b","c"]);
assert.deepEqual(ids(visibleRecords(rows,{sort:"road"})),["b","a","c"]);
assert.deepEqual(ids(visibleRecords(rows,{photos:true})),["a","c"]);
assert.deepEqual(ids(visibleRecords(rows,{query:"RUTTING"})),["a"]);
assert.deepEqual(ids(visibleRecords(rows,{query:"Road 14",roadName:r=>"Road "+r.segment_id})),["c"]);
assert.deepEqual(ids(visibleRecords(rows,{category:"maintenance",photos:true})),[]);
assert.deepEqual(ids(rows),["a","b","c"]);
console.log("PASS: observation sorting, search, category, approved photo filter and no input mutation");
