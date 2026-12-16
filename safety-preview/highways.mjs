import {readFileSync} from "node:fs";
import {distanceToRoad} from "../road-distance.mjs";
import {loadCrashes} from "./data.mjs";
import {loadProjects, day} from "./projects.mjs";

const DAY = 86400000;
const signature = p => [p.year,p.severity,p.lat,p.lng].join("/");
const startYear = rows => Math.min(...rows.map(c=>c.year)) + "-01-01";

// Reconcile multisets, not individual identities. Identical display rows are interchangeable.
// Never borrow an unmatched date or flag from the nearest point.
export function align(rows, points, evidence) {
  const available = new Map();
  for (const [i,row] of rows.entries()) {
    const key = signature(row);
    if (!available.has(key)) available.set(key,[]);
    available.get(key).push(i);
  }
  const matched = new Map();
  for (const point of points) {
    const i = available.get(signature(point))?.pop();
    const detail = evidence.get(point);
    if (i == null || !detail) throw Error("Cannot reconcile KDOT crash inventories");
    if (detail.state) matched.set(i,detail);
  }
  return matched;
}

export function period(project, first, through) {
  const {start,end} = project;
  if (!start || !end || start < first || end > through || start > end) return null;
  const days = (Date.parse(end) - Date.parse(start)) / DAY + 1;
  const before = day(Date.parse(start) - days * DAY);
  return {days, before:before < first ? null : before};
}

// Narrower time and distance filters operate on these categories. Keep the
// source location, calendar day and hour out of the published release.
export const radii = [50,100,250,500,1000];

export function makeStudy(state, matched, projects, first, through, us50Line) {
  const calendar = [], lines = {};
  for (const i of state) {
    const {day,shift} = matched.get(i);
    if (day && day <= through && day >= first) calendar.push([i,+day.slice(5,7),shift ?? null]);
  }
  function add(p, line) {
    const span = period(p,first,through);
    if (!span) return;
    const after = day(Date.parse(p.end) + span.days * DAY);
    const rows = [];
    for (const [i] of calendar) {
      const {day:date,x,y} = matched.get(i);
      const distance = distanceToRoad(line,y,x);
      const band = radii.find(m=>distance<=m);
      if (!band) continue;
      const phase = date < p.start ? (span.before && date >= span.before ? -1 : -2)
        : date <= p.end ? 0 : date <= after ? 1 : 2;
      rows.push([i,band,phase]);
    }
    lines[p.id] = rows;
  }
  for (const p of projects) if (p.during) add(p,{geometry:{type:"MultiLineString",coordinates:p.paths}});
  if (us50Line) add({id:"us50",start:"2024-07-01",end:"2025-07-06"},us50Line);
  return {calendar,lines};
}

export function screen(rows, matched, projects, through) {
  const first = startYear(rows);
  const state = [...matched.keys()].sort((a,b)=>a-b);
  const flagged = state.filter(i=>matched.get(i).flagged);
  const undated = state.filter(i=>!matched.get(i).day);
  const result = projects.filter(p=>!p.end || p.end >= first).map(p=>{
    const span = period(p, first, through);
    if (!span) return {...p,during:null,prior:null};
    const line = {geometry:{type:"MultiLineString",coordinates:p.paths}};
    const during = [], prior = span.before ? [] : null;
    for (const i of state) {
      const {day,x,y} = matched.get(i);
      if (!day || day > p.end || day < (span.before || p.start)) continue;
      if (distanceToRoad(line,y,x) > 100) continue;
      if (day >= p.start) during.push(i);
      else prior.push(i);
    }
    return {...p,during,prior};
  });
  const highways = {state,flagged,undated,projects:result};
  if (result.some(p=>p.id==="KA-2383-01" && !p.end) && first <= "2024-07-01" && through >= "2025-07-07") {
    const roads = JSON.parse(readFileSync(new URL("../data/gray-roads.geojson",import.meta.url)));
    const line = corridor(result,roads);
    if (line) {
      // Dates of the Ford County engineer updates, not asserted dates of lane closures.
      highways.us50 = state.filter(i=>{
        const {day,x,y} = matched.get(i);
        return day && day >= "2024-07-01" && day < "2025-07-07" && distanceToRoad(line,y,x)<=100;
      });
    }
  }
  const us50Line = highways.us50 && corridor(result,JSON.parse(readFileSync(new URL("../data/gray-roads.geojson",import.meta.url))));
  highways.study = makeStudy(state,matched,result,first,through,us50Line);
  return highways;
}

// The public release has rounded points and no keys. Allow a separately dated state
// inventory only if every mapped state point fits the existing county snapshot.
export async function supplement(snapshot, fetcher=fetch) {
  const evidence = new WeakMap();
  const source = await loadCrashes(fetcher,{stateOnly:true,evidence});
  const projects = await loadProjects(fetcher);
  const matched = align(snapshot.crashes,source.crashes,evidence);
  return {...screen(snapshot.crashes,matched,projects,snapshot.asOf),
    checkedAt:new Date().toISOString()};
}

export function summary(highways) {
  const flagged = new Set(highways.flagged);
  return {asOf:highways.checkedAt.slice(0,10),
    projects:highways.projects.map(({during,prior,...project})=>({...project,
      ...(project.contextFlags ? {contextFlags:project.contextFlags.length} : {}),
      count:during?.length ?? null,
      flagged:during?.filter(i=>flagged.has(i)).length ?? null
    }))};
}

function only(obj,keys) {
  if (!obj || Object.keys(obj).sort().join() !== keys.split(" ").sort().join()) throw Error("Invalid public highway fields");
}
function validDate(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && day(s) === s;
}

export function validateHighways({highways:h,crashes,asOf}, previous) {
  only(h,"checkedAt state flagged undated projects study" + (h.us50 ? " us50" : ""));
  const first = startYear(crashes);
  const indices = (list, parent) => {
    if (!Array.isArray(list) || list.some((x,i)=> !Number.isInteger(x) || x < 0 || x >= crashes.length ||
        (i && list[i-1] >= x) || (parent && !parent.has(x)))) throw Error("Invalid highway index");
    return new Set(list);
  };
  const state = indices(h.state);
  if (new Date(h.checkedAt).toISOString() !== h.checkedAt || !state.size || !h.projects.length ||
      (previous && state.size < previous.state.filter(i=>previous.rows[i].year >= +first.slice(0,4)).length * 0.9))
    throw Error("Check highway coverage");
  indices(h.flagged,state);
  const unavailable = indices(h.undated,state);
  if (unavailable.size >= state.size || (previous && unavailable.size > previous.undated.length+5))
    throw Error("Review date coverage");
  if (h.us50) {
    for (const i of indices(h.us50,state)) if (unavailable.has(i) || ![2024,2025].includes(crashes[i].year))
      throw Error("Invalid US-50 review window");
  }
  const ids = new Set();
  for (const p of h.projects) {
    only(p,"id route title limits start end basis paths during prior");
    if (!/^[A-Z]{1,3}-\d{4}-\d{2}$/.test(p.id) || ids.has(p.id) ||
        p.basis !== "actual" || ![p.title,p.route,p.limits].every(v=>typeof v === "string" && v.trim() && v.length <= 300) ||
        (!p.start && !p.end) || ![p.start,p.end].every(v=>v===null || validDate(v)) ||
        (p.start && p.end && p.start > p.end) || !p.paths.length ||
        p.paths.some(path=>path.length<2 || path.some(pt=>pt.length!==2 || !pt.every(Number.isFinite) ||
          pt[0]<-100.7 || pt[0]>-100.18 || pt[1]<37.44 || pt[1]>38.04))) throw Error("Invalid highway project");
    ids.add(p.id);
    const span = period(p,first,asOf);
    const check = (list,from,to)=>{
      if (!from) {
        if (list !== null) throw Error("Missing period must be unavailable");
        return;
      }
      for (const i of indices(list,state)) {
        const c = crashes[i];
        if (unavailable.has(i) || c.year<+from.slice(0,4) || c.year>+to.slice(0,4) ||
            distanceToRoad({geometry:{type:"MultiLineString",coordinates:p.paths}},c.lat,c.lng)>173)
          throw Error("Implausible match");
      }
    };
    check(p.during,span && p.start,p.end);
    check(p.prior,span?.before,span?.before && day(Date.parse(p.start)-DAY));
    if (p.during?.some(i=>p.prior?.includes(i))) throw Error("Overlapping comparison groups");
  }
  if (previous?.projects.some(p=>(!p.end || p.end >= first) && !ids.has(p.id))) throw Error("Review lost KDOT project");
}

// KDOT's linear reference leaves a 3.98-mile gap east of Cimarron. Bridge it ONLY
// for the separate corridor views. Never use this for the actual-date project screen.
function corridor(projects,collection) {
  const p = projects.find(p=>p.id==="KA-2383-01");
  if (!p || p.end || p.paths.length !== 2) return;
  const [west,east] = [...p.paths].sort((a,b)=>a[0][0]-b[0][0]);
  const left = west.at(-1), right = east[0];
  if (Math.abs(left[0]+100.332923) > 0.0001 || Math.abs(right[0]+100.261772)>0.0001) return;
  const ids = ["14132477291903","14132477291909","14132477291816","1413247728779"];
  const line = ids.flatMap(id=>{
    const f = collection.features.find(f=>f.properties.NGSEGID.trim()===id);
    if (f?.properties.LABEL!=="Us Highway 50") throw Error("Recheck US-50 corridor");
    return f.geometry.coordinates.filter(([x])=>x>left[0] && x<right[0]);
  });
  return {geometry:{type:"MultiLineString",coordinates:[...p.paths,[left,...line,right]]}};
}

export function addCorridor(data,collection) {
  const h = data.highways;
  const road = corridor(h.projects,collection);
  if (!road) return;
  const p = h.projects.find(p=>p.id==="KA-2383-01");
  p.contextPaths = [road.geometry.coordinates.at(-1)];
  p.contextPeriod = "2022–2025";
  p.contextFlags = h.flagged.filter(i=>{
    const c=data.crashes[i];
    return c.year>=2022 && c.year<=2025 && distanceToRoad(road,c.lat,c.lng)<=100;
  });
}
