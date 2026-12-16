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
  return {state,flagged,undated,projects:result};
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
      count:during?.length ?? null,
      flagged:during?.filter(i=>flagged.has(i)).length ?? null
    }))};
}
