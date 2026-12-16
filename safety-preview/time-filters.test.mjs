import test from "node:test";
import assert from "node:assert/strict";
import {makeStudy, screen} from "./highways.mjs";
import {measureShare, selectStudy} from "./study.mjs";

const first = "2023-01-01", through = "2026-12-01";
const area = {id:"KA-1234-01",start:"2024-02-29",end:"2024-03-02",
  paths:[[[-100.5,37.7],[-100.48,37.7]]]};
const point = (day,meters=0,shift=0,x=-100.49)=>({
  day,x,y:37.7+meters/111320,shift,state:true,flagged:false
});
function study(details, projects=[area]) {
  const crashes = details.map(({day,x,y})=>({
    year:day ? +day.slice(0,4) : 2024,lat:+y.toFixed(3),lng:+x.toFixed(3),severity:"damage"
  }));
  const h = screen(crashes,new Map(details.entries()),projects,through);
  return options=>selectStudy(h,{crashes,first,through,id:"",period:"pair",radius:100,
    from:"",to:"",shift:"",...options});
}
function expectShare(result,near,during) {
  assert.deepEqual(result.near,new Set(near));
  assert.deepEqual(result.during,new Set(during));
  assert.deepEqual(result.outside,new Set(near.filter(i=>!during.includes(i))));
}

test("study records distance bands and calendar categories without source dates or coordinates",()=>{
  const points=[49.99,50.01,99.99,100.01,249.99,250.01,499.99,500.01,999.99,1000.01]
    .map(m=>point("2024-02-29",m));
  points.push(point(null),point("2022-12-31"),point("2026-12-02"));
  const {calendar,lines} = makeStudy([...points.keys()],new Map(points.entries()),
    [{...area,during:[]},{...area,id:"KA-0001-01",end:null,during:null}],first,through);
  assert.deepEqual(calendar,Array.from({length:10},(_,i)=>[i,2,0]));
  assert.deepEqual(lines,{[area.id]:[50,100,100,250,250,500,500,1000,1000].map((m,i)=>[i,m,0])});
});

test("equal-day windows include leap day and the two endpoints, excluding adjacent days",()=>{
  const select = study(["2024-02-25","2024-02-26","2024-02-28","2024-02-29","2024-03-02",
    "2024-03-03","2024-03-05","2024-03-06",null].map(day=>point(day)));
  const pair = select({id:area.id});
  expectShare(pair,[1,2,3,4],[3,4]);
  assert.deepEqual(pair.before,new Set([1,2]));
  const triple = select({id:area.id,period:"triple"});
  expectShare(triple,[1,2,3,4,5,6],[3,4]);
  assert.deepEqual(triple.after,new Set([5,6]));
  expectShare(select({period:"calendar"}),[0,1,2,3,4,5,6,7],[3,4]);
});

test("calendar, time of day and distance constrain both sides of the share",()=>{
  const select = study([point("2023-02-28"),point("2024-02-26",95),point("2024-02-29",45),
    point("2024-03-01",220),point("2024-03-02",40,3),point("2024-03-15",30,null),
    point("2024-04-01"),point("2025-03-01")]);
  const range = {period:"calendar",from:"2024-02",to:"2024-03"};
  expectShare(select(range),[1,2,4,5],[2,4]);
  expectShare(select({...range,shift:"0"}),[1,2],[2]);
  expectShare(select({...range,shift:"0",radius:250}),[1,2,3],[2,3]);
  expectShare(select({...range,shift:"3",radius:50}),[4],[4]);
  expectShare(select({...range,shift:"1"}),[],[]);
  expectShare(select({...range,from:"2024-04",to:"2024-04"}),[6],[]);
  const reversed = select({...range,from:"2024-04"});
  expectShare(reversed,[],[]);
  assert.ok(reversed.error);
});

test("multiple projects count each report once and require dates and distance on the same project",()=>{
  const later = {...area,id:"KA-1235-01",start:"2024-03-03",end:"2024-03-05"};
  const remote = {...area,id:"KA-1236-01",start:"2024-02-26",end:"2024-02-28",
    paths:[[[-100.3,37.7],[-100.28,37.7]]]};
  const select = study([point("2024-02-26"),point("2024-03-01"),point("2024-03-04"),
    point("2024-02-26",0,0,-100.29)],[area,later,remote]);
  expectShare(select({id:area.id}),[0,1],[1]);
  expectShare(select({id:later.id}),[1,2],[2]);
  expectShare(select({}),[0,1,2,3],[1,2,3]);
});

test("a project with an incomplete comparison period is excluded from matched comparisons",()=>{
  const select=study([point("2023-01-01"),point("2023-01-02")],
    [{...area,start:"2023-01-01",end:"2023-01-02"}]);
  expectShare(select({id:area.id,period:"pair"}),[],[]);
  expectShare(select({id:area.id,period:"calendar"}),[0,1],[0,1]);
  expectShare(select({id:"unknown"}),[],[]);
});

test("shares count flagged overlaps separately, distinguish zero from unavailable and filter both groups",()=>{
  const select = study([
    {...point("2024-02-26"),flagged:true},point("2024-02-27"),
    {...point("2024-02-29"),flagged:true},point("2024-03-02")
  ]);
  const result = select({});
  assert.deepEqual(result.flagged,new Set([0,2]));
  assert.deepEqual(measureShare(result,i=>i!==3),
    {total:3,during:1,outside:2,flagged:1,percent:"33.3%"});
  assert.equal(measureShare(result,i=>i<2).percent,"0.0%");
  assert.doesNotMatch(measureShare(result,()=>false).percent,/[%0-9]|NaN|Infinity/);
  assert.equal(measureShare(result).percent,"50.0%");
});

test("US-50 reporting dates are a separate comparison, with the reopening report excluded",()=>{
  const points = ["2024-06-30","2024-07-01","2025-07-06","2025-07-07"].map(day=>point(day));
  const crashes = points.map(p=>({year:+p.day.slice(0,4)}));
  const line = {geometry:{type:"MultiLineString",coordinates:area.paths}};
  const study = makeStudy([...points.keys()],new Map(points.entries()),[],first,through,line);
  const h = {projects:[],study};
  const opts = {first,through,crashes,period:"calendar"};
  expectShare(selectStudy(h,opts),[],[]);
  expectShare(selectStudy(h,{...opts,id:"us50"}),[0,1,2,3],[1,2]);
});
