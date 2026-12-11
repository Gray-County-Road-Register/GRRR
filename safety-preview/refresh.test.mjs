import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {refresh,validate} from "./refresh.mjs";

const row = {year:2026,severity:"damage",lat:37.75,lng:-100.3};
const sample = {asOf:"2026-12-01",total:100,missing:0,outside:0,
  crashes:Array.from({length:100},(_,i)=>({...row,year:i<50?2025:2026}))};

test("service errors and suspicious data leave the release unchanged", async t=>{
  const dir=await mkdtemp(join(tmpdir(),"grrr-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,"release.json");
  const before=JSON.stringify(sample);
  await writeFile(file,before);
  for (const acquire of [
    async()=>{throw Error("KDOT unavailable");},
    async()=>({...sample,total:90,crashes:sample.crashes.slice(10)}),
    async()=>({...sample,total:130,crashes:[...sample.crashes,...sample.crashes.slice(0,30)]}),
    async()=>({...sample,missing:1}),
    async()=>({...sample,crashes:sample.crashes.map(c=>({...c,ACCIDENT_KEY:"omit"}))}),
    async()=>({...sample,crashes:sample.crashes.map(c=>({...c,lat:37.754321}))}),
    async()=>({...sample,crashes:sample.crashes.map(c=>({...c,year:2027}))})
  ]) {
    await assert.rejects(refresh(file,acquire,"2026-12-08"));
    assert.equal(await readFile(file,"utf8"),before);
  }
  await refresh(file,async()=>({...sample,crashes:[...sample.crashes].reverse()}),"2026-12-08");
  assert.deepEqual(JSON.parse(await readFile(file)),{...sample,asOf:"2026-12-08",checkedAt:"2026-12-08"});
  await refresh(file,async()=>({...sample,total:101,crashes:[...sample.crashes,row]}),"2026-12-15");
  assert.equal(JSON.parse(await readFile(file)).crashes.length,101);
});

test("a rolling window can drop an expired year but cannot erase a retained year",()=>{
  const previous={...sample,crashes:sample.crashes.map(c=>c.year===2025?{...c,year:2016}:c)};
  const next={...sample,total:50,crashes:sample.crashes.slice(50)};
  assert.throws(()=>validate(next,previous,"2026-12-15"));
  assert.doesNotThrow(()=>validate(next,previous,"2027-01-10"));
});
