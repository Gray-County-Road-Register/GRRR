import test from "node:test";
import assert from "node:assert/strict";
import {loadCrashes} from "./data.mjs";
import {loadProjects} from "./projects.mjs";
import {align, period, screen, supplement, summary} from "./highways.mjs";

const paths = [[[-100.50,37.7],[-100.48,37.7]], [[-100.4,37.7],[-100.38,37.7]]];
const project = {id:"KA-1234-01", route:"US-50", title:"Overlay", limits:"Test road",
  start:"2024-02-29", end:"2024-03-02", basis:"actual", paths};
const asOf = "2024-12-01";
const display = {year:2024, severity:"serious", lat:37.7, lng:-100.39};

test("inclusive windows count leap day and require calendar coverage", () => {
  const span = change=>period({...project,...change},"2024-01-01",asOf);
  assert.deepEqual(span({}),{days:3,before:"2024-02-26"});
  assert.deepEqual(span({start:project.end}),{days:1,before:"2024-03-01"});
  assert.deepEqual(span({start:"2024-01-01",end:"2024-01-02"}),{days:2,before:null});
  for (const change of [{start:null},{end:null},{start:"2023-12-31"},{end:"2024-12-02"},
    {start:"2024-03-03"}]) assert.equal(span(change),null);
});

test("only nearby dated state reports count, using original points and disjoint paths", () => {
  const point = (day,x=-100.39,meters=0,flagged=false)=>({day,x,y:37.7+meters/111320,state:true,flagged});
  const details = [
    point("2024-02-25"), point("2024-02-26"), point("2024-02-28"),
    point(project.start,-100.49,99.99,true), point(project.end), point("2024-03-03"),
    point(project.end,-100.39,100.01), point(project.end,-100.44), // in the gap
    point(null,-100.39,0,true), {...point(project.end,-100.39,0,true),state:false}
  ];
  const rows = details.map(({x,y})=>({...display,lat:+y.toFixed(3),lng:+x.toFixed(3)}));
  const matched = align(rows,rows,new WeakMap(rows.map((r,i)=>[r,details[i]])));
  const result = screen(rows,matched,[project,{...project,id:"KA-5678-01",start:null}],asOf);
  const [p,partial] = result.projects;
  const days = indexes=>indexes.map(i=>matched.get(i).day).sort();
  assert.deepEqual(days(p.during),[project.start,project.end]);
  assert.deepEqual(days(p.prior),["2024-02-26","2024-02-28"]);
  assert.equal(result.state.length,9);
  assert.equal(result.flagged.length,2);
  assert.equal(result.undated.length,1);
  assert.equal(partial.during,null);
  assert.equal(partial.prior,null);
  const overview = summary({...result,checkedAt:asOf});
  assert.deepEqual(overview.projects.map(p=>[p.count,p.flagged]),[[2,1],[null,null]]);
  assert.doesNotMatch(JSON.stringify(overview),/"(during|prior|state|undated)":/);
});

test("reconciliation consumes matching display rows once, never the nearest substitute", () => {
  const a = {...display}, b = {...display};
  const evidence = new WeakMap([[a,{state:true}],[b,{state:true}]]);
  assert.equal(align([a,b],[b,a],evidence).size,2);
  assert.throws(()=>align([a],[a,b],evidence));
  assert.throws(()=>align([{...a,lat:a.lat+.001}],[a],evidence));
  assert.throws(()=>align([a],[a],new WeakMap()));
});

function section(changes={},geometry={paths}) {
  return {geometry,attributes:{d_proj_full_num:project.id,RouteID:"0352000500000000",
    wtyp_name:project.title,prdc_friendly_loc_desc:project.limits,
    d_actual_start_date:Date.parse(project.start),d_actual_end_date:Date.parse(project.end),
    d_scheduled_start_date:Date.parse("2024-01-01"),d_proj_let_date:Date.parse("2023-12-01"),...changes}};
}
const payload = (features,extra={})=>Response.json({features,spatialReference:{wkid:4326},...extra});

test("project service merges Gray sections without treating scheduled or letting dates as actual", async () => {
  const result = await loadProjects(async (url,init)=>{
    assert.equal(init.redirect,"error");
    assert.match(url.pathname,/Projects_KHUB\/MapServer\/2\/query$/);
    assert.doesNotMatch(url.search,/scheduled|proj_let/i);
    return payload([section({},{paths:[paths[0]]}),section({},{paths:[paths[1]]}),
      section({RouteID:"0292000500000000"}),section({d_proj_full_num:"KA-1235-01",d_actual_start_date:null})]);
  });
  assert.equal(result.length,2);
  assert.deepEqual(result.find(p=>p.id===project.id),project);
  assert.equal(result.find(p=>p.id!==project.id).start,null);
});

test("bad project services, ambiguous dates and invalid geometry fail closed", async () => {
  for (const response of [new Response("",{status:503}),payload([section()],{exceededTransferLimit:true}),
    payload([section()],{spatialReference:{wkid:3857}}),payload([]),
    payload([section({d_actual_start_date:Date.parse("2024-03-03")})]),
    payload([section(),section({d_actual_end_date:null})]),
    payload([section({},{paths:[[[-104,38],[-104,39]]]})])])
    await assert.rejects(loadProjects(async()=>response));
});

function source(change={}) {
  return async url=>{
    if (url.pathname.includes("Projects_KHUB")) return payload([section()]);
    assert.match(url.pathname,/Accidents_State\/MapServer\/0\/query$/);
    const q = url.searchParams;
    if (q.has("returnCountOnly")) return Response.json({count:1});
    if (q.has("returnIdsOnly")) return Response.json({objectIds:[1]});
    const fields = q.get("outFields").split(",");
    for (const key of ["WORK_ZONE_ACCS","ACC_MONTH_NUMBER","ACC_DAY_OF_MONTH","STATE_SYSTEM_IND"])
      assert.ok(fields.includes(key));
    return payload([{geometry:{x:-100.390123,y:37.700123},attributes:{
      OBJECTID:1,ACCIDENT_KEY:"private-key",ACC_COUNTY:"GRAY",ACC_YEAR:"2024",
      ACC_SEVERITY:"INJURY",MOST_SERIOUS_INJURY:"D",STATE_SYSTEM_IND:"Y",
      ACC_MONTH_NUMBER:3,ACC_DAY_OF_MONTH:1,WORK_ZONE_ACCS:1,...change}}]);
  };
}

test("raw evidence stays out of the release and missing dates never manufacture overlaps",async ()=>{
  const snapshot = {asOf,crashes:[display]};
  const result = await supplement(snapshot,source());
  assert.deepEqual(result.projects[0].during,[0]);
  assert.deepEqual(result.flagged,[0]);
  assert.doesNotMatch(JSON.stringify([snapshot,result]),/private-key|100\.390123|37\.700123|2024-03-01|ACCIDENT_KEY/);
  const unknown = await supplement(snapshot,source({ACC_DAY_OF_MONTH:null}));
  assert.deepEqual(unknown.undated,[0]);
  assert.deepEqual(unknown.projects[0].during,[]);
  for (const change of [{ACC_MONTH_NUMBER:13},{ACC_MONTH_NUMBER:2,ACC_DAY_OF_MONTH:30},
    {ACC_MONTH_NUMBER:"3"},{WORK_ZONE_ACCS:2},{STATE_SYSTEM_IND:"N"}])
    await assert.rejects(loadCrashes(source(change),{stateOnly:true,evidence:new WeakMap()}));
});

test("invalid evidence, missing geometry or coverage loss stop publication",async()=>{
  const {validateHighways} = await import("./highways.mjs");
  const snap = {asOf,crashes:[display]};
  snap.highways = await supplement(snap,source());
  const previous = {...snap.highways,rows:snap.crashes};
  validateHighways(snap,previous);
  for (const change of [{state:[]},{flagged:[1]},{undated:[0]},{report:"private"}])
    assert.throws(()=>validateHighways({...snap,highways:{...snap.highways,...change}},previous));
  assert.throws(()=>validateHighways(snap,{...previous,projects:[{id:"KA-9999-01",end:null}]}));
  await assert.rejects(supplement(snap,source({ACC_DAY_OF_MONTH:undefined})));
  await assert.rejects(loadProjects(async()=>payload([section({},{paths:[]})])));
});
