import test from "node:test";
import assert from "node:assert/strict";
import {discoverTerrain, dataset, provisionalBbox} from "./terrain-catalog.mjs";
const item = id => ({sourceId: id, title: "Synthetic tile " + id,
  downloadURL: "https://example.invalid/" + id + ".tif",
  boundingBox: {minX:-100.6,minY:37.5,maxX:-100.5,maxY:37.6},
  publicationDate:"2020-01-01",sizeInBytes:123});
const response = (total,items) => ({ok:true,json:async()=>({total,items})});
test("bounded query and provenance do not imply coverage", async () => {
  const result = await discoverTerrain({fetcher:async url=>{
    assert.equal(url.searchParams.get("datasets"),dataset);
    assert.equal(url.searchParams.get("bbox"),provisionalBbox.join(","));
    assert.equal(url.searchParams.get("offset"),"0");
    return response(2,[item("b"),item("a")]);
  }});
  assert.deepEqual(result.products.map(x=>x.sourceId),["a","b"]);
  assert.equal(result.coverageVerified,false);
  assert.equal(result.acquisitionDatesVerified,false);
  assert.equal(result.rasterDownloads,0);
});
test("valid empty catalog remains unverified", async()=>{
  const r=await discoverTerrain({fetcher:async()=>response(0,[])});
  assert.equal(r.total,0); assert.equal(r.coverageVerified,false);
});
test("paging advances by actual page size",async()=>{
  const offsets=[];
  const r=await discoverTerrain({fetcher:async url=>{
    const offset=Number(url.searchParams.get("offset")); offsets.push(offset);
    return offset===0?response(2,[item("a")]):response(2,[item("b")]);
  }});
  assert.deepEqual(offsets,[0,1]);assert.equal(r.total,2);
});
test("reject missing and changing pages",async()=>{
  await assert.rejects(discoverTerrain({fetcher:async()=>response(2,[])}),/Incomplete/);
  let n=0;
  await assert.rejects(discoverTerrain({fetcher:async()=>n++?response(3,[item("b")]):response(2,[item("a")])}),/changing/);
});
test("reject duplicate, out of bounds and insecure assets",async()=>{
  await assert.rejects(discoverTerrain({fetcher:async()=>response(2,[item("a"),item("a")])}),/duplicate/);
  const bad={...item("b"),boundingBox:{minX:0,minY:0,maxX:1,maxY:1}};
  await assert.rejects(discoverTerrain({fetcher:async()=>response(1,[bad])}),/Invalid/);
  await assert.rejects(discoverTerrain({fetcher:async()=>response(1,[{...item("a"),downloadURL:"http://example.invalid/a"}])}),/Invalid/);
});
test("reject transport failure, excessive result and malformed bbox",async()=>{
  await assert.rejects(discoverTerrain({fetcher:async()=>({ok:false,status:503})}),/503/);
  await assert.rejects(discoverTerrain({fetcher:async()=>response(10001,[])}),/Invalid/);
  await assert.rejects(discoverTerrain({bbox:[0,0,0,0]}),/bounds/);
});

test("504 retries identical page once without duplicating earlier products",async()=>{
  const offsets=[],waits=[];
  let cancelled=0;
  const result=await discoverTerrain({wait:async ms=>waits.push(ms),fetcher:async(u,options)=>{
    assert.equal(options.redirect,"error");
    assert.ok(options.signal);
    offsets.push(u.searchParams.get("offset"));
    if(offsets.length===1)return response(2,[item("a")]);
    if(offsets.length===2)return {ok:false,status:504,body:{cancel:async()=>{cancelled++}}};
    return response(2,[item("b")]);
  }});
  assert.deepEqual(offsets,["0","1","1"]);
  assert.deepEqual(waits,[2000]);
  assert.equal(cancelled,1);
  assert.deepEqual(result.products.map(x=>x.sourceId),["a","b"]);
});
test("persistent 504 stops after one retry",async()=>{
  let calls=0;
  await assert.rejects(discoverTerrain({wait:async()=>{},fetcher:async()=>{calls++;return {ok:false,status:504}}}),/504/);
  assert.equal(calls,2);
});
test("429 and other HTTP failures are not retried",async()=>{
  for(const status of [400,429,503]){
    let calls=0;
    await assert.rejects(discoverTerrain({wait:async()=>assert.fail("unexpected wait"),fetcher:async()=>{calls++;return {ok:false,status}}}),new RegExp(String(status)));
    assert.equal(calls,1);
  }
});
test("successful retry still rejects changing inventory",async()=>{
  let calls=0;
  await assert.rejects(discoverTerrain({wait:async()=>{},fetcher:async()=>{
    calls++;
    return calls===1?response(2,[item("a")]):calls===2?{ok:false,status:504}:response(3,[item("b")]);
  }}),/changing/);
  assert.equal(calls,3);
});
