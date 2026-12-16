// Shared by the static map and the offline comparison. No DOM or network calls.
export function selectStudy(h, options) {
  const {id="", period="pair", radius=100, from="", to="", shift="", first, through, crashes} = options;
  const result = {near:new Set(),during:new Set(),before:new Set(),after:new Set(),outside:new Set(),
    flagged:new Set(),both:new Set(),included:[],periods:new Map(),hits:new Map(),error:""};
  const fail = message=>{ result.error=message; return result; };
  if (!["pair","triple","calendar"].includes(period) || ![50,100,250,500,1000].includes(radius))
    return fail("Select a valid period and distance.");
  const month = value=>/^\d{4}-(0[1-9]|1[012])$/.test(value) && value>=first.slice(0,7) && value<=through.slice(0,7);
  if (period==="calendar" && ((from && !month(from)) || (to && !month(to))))
    return fail("Choose months within the crash record.");
  if (period==="calendar" && from && to && from>to) return fail("The start month must be on or before the end month.");
  const eligible = new Set();
  for (const [i,m,clock] of h.study.calendar) {
    if (shift!=="" && (clock===null || clock!==Number(shift))) continue;
    if (period==="calendar" && (from || to)) {
      const key = crashes[i].year + "-" + String(m).padStart(2,"0");
      if ((from && key<from) || (to && key>to)) continue;
    }
    eligible.add(i);
  }
  const definitions = id==="us50" ? [{id,start:"2024-07-01",end:"2025-07-06"}] :
    h.projects.filter(p=>!id || p.id===id);
  const iso = ms=>new Date(ms).toISOString().slice(0,10);
  for (const p of definitions) {
    const rows=h.study.lines[p.id];
    if (!rows || !p.start || !p.end || p.start<first || p.end>through) continue;
    const duration = Date.parse(p.end)-Date.parse(p.start)+86400000;
    const begin = iso(Date.parse(p.start)-duration), finish = iso(Date.parse(p.end)+duration);
    if (period!=="calendar" && (begin<first || (period==="triple" && finish>through))) continue;
    result.included.push(p.id);
    result.periods.set(p.id,{begin,finish,days:duration/86400000});
    for (const [i,band,phase] of rows) {
      if (!eligible.has(i) || band>radius) continue;
      if (period==="pair" && phase!==-1 && phase!==0) continue;
      if (period==="triple" && Math.abs(phase)>1) continue;
      result.near.add(i);
      if (phase===0) {
        result.during.add(i);
        if (!result.hits.has(i)) result.hits.set(i,[]);
        result.hits.get(i).push(p.id);
      } else if (phase<0) result.before.add(i);
      else result.after.add(i);
    }
  }
  if (!result.included.length) return fail("This comparison lacks full date coverage. Try the calendar range.");
  // A different project can be in another phase on the same day. Count each
  // index just once in the denominator. During takes priority over outside.
  for (const i of result.near) {
    if (result.during.has(i)) {
      result.before.delete(i);
      result.after.delete(i);
    } else result.outside.add(i);
  }
  for (const i of h.flagged || []) {
    if (result.near.has(i)) result.flagged.add(i);
    if (result.during.has(i)) result.both.add(i);
  }
  return result;
}

export function measureShare(study, include=()=>true) {
  const count = set=>Array.from(set).filter(include).length;
  const total=count(study.near), during=count(study.during);
  return {total,during,outside:total-during,flagged:count(study.both),
    percent:total ? (100*during/total).toFixed(1)+"%" : "—"};
}
