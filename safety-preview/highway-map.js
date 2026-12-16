// Keep project evidence separate from the KDOT flag. The current map, year bars,
// road panel, heat layer and clusters all use the same set of display rows.
function highwayControls(data, map, render, home, showFilters) {
  const get = id=>document.getElementById(id);
  const check = get("highway-layer"), pick = get("highway-project"), mode = get("highway-show");
  const h = data.highways, projects = h.projects;
  const matched = ids=>new Set(ids.map(i=>data.crashes[i]));
  const state = matched(h.state), flags = matched(h.flagged);
  const year = get("year");
  const group = L.layerGroup().addTo(map);
  const lookup = new Map(projects.map(p=>[p.id,p]));
  const first = Math.min(...data.crashes.map(c=>c.year))+"-01-01", through = data.asOf;
  const calendar=get("study-months"), period=get("study-period"), radius=get("study-radius"), shift=get("study-shift");
  const from=get("study-from"),to=get("study-to"), row=new Map(data.crashes.map((c,i)=>[c,i]));
  const fullRange=()=>{from.value=first.slice(0,7);to.value=through.slice(0,7);};
  for (const el of [from,to]) {el.min=first.slice(0,7);el.max=through.slice(0,7);}
  fullRange();
  const ctx = projects.find(p=>p.contextPaths);
  const missingHours=h.study.calendar.filter(r=>r[2]===null).length;
  let study, choices, range, caption="";
  for (const p of projects) {
    const status = p===ctx ? " · report period" : p.during ? "" : " · limited";
    pick.add(new Option([p.route,(p.start || p.end).slice(0,4),p.title,p.id].join(" · ")+status,p.id));
  }
  get("highway-coverage").textContent = "Checked " + h.checkedAt.slice(0,10) + ". " + state.size +
    " mapped state-system crashes. " + h.undated.length + " missing dates and " + missingHours +
    " missing or unrecognized hours. " + projects.length + " projects. Gaps in the lines or dates can hide overlap.";
  function describe(p) {
    const box = get("highway-description");
    box.replaceChildren();
    if (!p) {
      box.textContent=study.included.length+" of "+projects.length+" projects with full periods. Each crash counts once.";
      return;
    }
    const title=document.createElement("strong");
    title.textContent=p.route+" · "+p.id+" · "+p.title;
    box.append(title,p.limits,document.createElement("br"));
    if (p===ctx) {
      const a = document.createElement("a"), b=document.createElement("a");
      a.href="https://www.fordcounty.net/AgendaCenter/ViewFile/Minutes/_07012024-501#page=3";
      a.textContent="July 1, 2024";
      b.href="https://www.fordcounty.net/AgendaCenter/ViewFile/Minutes/_07072025-549#page=3";
      b.textContent="July 7, 2025";
      box.append("Actual end missing. Using engineer reports from ",a," to ",b," (end excluded). Purple dashes show estimated geometry.");
    } else {
      box.append((p.start||"Start unknown")+" – "+(p.end||"end unknown"));
      if (p.id==="KA-4454-01") box.append(" · Gaps excluded.");
      if (p.id==="KA-4402-01") box.append(" · KDOT text says Haskell. Route code and line are in Gray.");
    }
  }
  function configure(preferred) {
    const p=lookup.get(pick.value);
    const proxy=!!p && p===ctx;
    calendar.hidden=period.value!=="calendar";
    const id=proxy?"us50":pick.value;
    study=selectStudy(h,{id,period:period.value,radius:Number(radius.value),from:from.value,to:to.value,
      shift:shift.value,first,through,crashes:data.crashes});
    describe(p);
    choices = new Map([
      ["near",["All nearby crashes",study.near]],
      ["during",[proxy?"Between engineer reports":"During construction",study.during]],
      ["outside",["Outside the period",study.outside]],
      ["both",[proxy?"Flagged between reports":"During and KDOT flagged",study.both]],
      ["flagged",["Nearby KDOT flags",study.flagged]]
    ]);
    if (p) {
      choices.set("prior",["Before",study.before]);
      if (period.value!=="pair") choices.set("after",["After",study.after]);
    }
    // These separate context views cover complete years, independent of projects.
    if (!p) choices.set("flags",["All state flags · full years",new Set(h.flagged)]);
    if (p?.contextFlags) choices.set("context",["Corridor flags · "+p.contextPeriod,new Set(p.contextFlags)]);
    mode.replaceChildren(...[...choices].map(([key,[name]])=>new Option(name,key)));
    mode.value=choices.has(preferred)?preferred:"near";
  }
  function draw() {
    group.clearLayers();
    range = null;
    if (!check.checked) return;
    const selected = lookup.get(pick.value);
    // Keep the geometry fixed when filtering to a month without construction.
    const visible = selected ? [selected] : projects.filter(p=>study.included.includes(p.id));
    const layers = [];
    function plot(paths,color) {
      if (!paths.length) return;
      const lines = paths.map(path=>path.map(([x,y])=>[y,x]));
      const style = {interactive:false,lineCap:"butt",dashArray:"11 6",opacity:0.94};
      L.polyline(lines,{...style,color:"#fff7dc",weight:8}).addTo(group);
      const layer = L.polyline(lines,{...style,color,weight:5}).addTo(group);
      layers.push(layer);
    }
    plot(visible.flatMap(p=>p.paths),"#b6530a");
    if (selected?.contextPaths) plot(selected.contextPaths,"#765193");
    if (layers.length) range=L.featureGroup(layers).getBounds();
  }

  function update(eligible) {
    get("highway-controls").hidden=!check.checked;
    caption="";
    draw();
    if (!check.checked) return;
    const p=lookup.get(pick.value);
    const proxy=!!p && p===ctx;
    const ids=new Set(eligible.map(c=>row.get(c)));
    const share=measureShare(study,i=>ids.has(i));
    const {total,during,percent,flagged}=share;
    const subject=proxy?"between reports":"during construction";
    get("study-title").textContent="Share "+subject;
    get("study-share").textContent=percent;
    get("study-fraction").textContent=study.error?"Unavailable":total?
      during+" of "+total+" nearby crashes":"No nearby crashes";
    get("study-summary").classList.toggle("problem",!!study.error);
    get("study-bar").hidden=!total;
    get("study-bar").firstElementChild.style.width=total?percent:"0%";
    const info=[];
    const span=study.periods.get(proxy?"us50":pick.value);
    if (study.error) info.push(p && !proxy && !p.during?"Project dates are incomplete or outside coverage.":study.error);
    else {
      if (period.value==="calendar") info.push((from.value||from.min)+" to "+(to.value||to.max)+".");
      else if (span) info.push(span.begin+" to "+(period.value==="triple"?span.finish:proxy?"2025-07-06":p.end)+" · "+span.days+" days per period.");
      if (year.value) info.push("Limited to "+year.value+".");
      if (during) info.push("KDOT flagged "+flagged+" of the "+during+" for work zones.");
      if (!total) info.push("Try a wider range or change severity.");
    }
    get("study-info").textContent=info.join(" ");
    const bypass=["flags","context"].includes(mode.value);
    caption=bypass?"Full-year flags":total?percent+" "+subject:"No comparison";
    const counters=[];
    const metrics=p && period.value!=="pair"?[["prior","Before"],["during","During"],["after","After"]]:
      [[p?"prior":"outside",p?"Before":"Outside"],["during","During"],["near","Nearby"]];
    for (const [key,label] of metrics) {
      const button=document.createElement("button"), strong=document.createElement("strong");
      strong.textContent=String([...choices.get(key)[1]].filter(i=>ids.has(i)).length);
      button.append(strong,label);
      button.disabled=!!study.error;
      button.setAttribute("aria-pressed",String(key===mode.value));
      const index=counters.length;
      button.onclick=()=>{mode.value=key;render();get("highway-counts").children[index].focus({preventScroll:true});};
      counters.push(button);
    }
    get("highway-counts").replaceChildren(...counters);
    get("highway-note").textContent=bypass?
      "Map shows full-year flags at the selected severity. The share above still uses the study filters." :
      "Marker selection leaves the share unchanged. Amber rings mark matches. A match alone cannot establish cause.";
  }
  function change(zoom=false, preferred=mode.value) {
    configure(preferred);
    render();
    if (zoom) {
      if (pick.value && range) map.fitBounds(range,{maxZoom:15,padding:[34,34],animate:false});
      else home();
    }
  }
  function reset(){
    check.checked=false;pick.value="";period.value="pair";radius.value="100";shift.value="";fullRange();
  }
  check.onchange=()=>check.checked?change(false,"near"):render();
  pick.onchange=()=>change(true,"near");
  mode.onchange=render;
  for (const control of [from,to,shift,radius,period]) control.onchange=()=>{
    if (control===period && period.value==="calendar") year.value="";
    change(false,["flags","context"].includes(mode.value)?"near":mode.value);
  };
  get("study-full").onclick=()=>{fullRange();year.value="";change(false,"near");};
  function openLink() {
    const parts = location.hash.split("/");
    if (parts[0]!=="#work-zones") return;
    reset();
    year.value="";
    check.checked=true;
    pick.value=lookup.has(parts[1])?parts[1]:"";
    change(true,"near");
    if (get("open-filters").offsetWidth) showFilters(true);
    get("filters").scrollTop=0;
  }
  window.addEventListener("hashchange",openLink);
  return {
    update,openLink,flags,reset,
    caption:()=>caption,
    matches(c){return !check.checked || choices.get(mode.value)[1].has(row.get(c));},
    during(c){return check.checked && study.during.has(row.get(c));},
    details(c){
      if (!check.checked) return [];
      const i=row.get(c);
      const lines=[flags.has(c)?"KDOT work-zone flag":"No KDOT work-zone flag"];
      for(const id of study.hits.get(i)||[]) {
        const p=lookup.get(id);
        lines.push(p ? p.route+" · "+p.title+" · "+id+" · "+p.start+" – "+p.end : "US-50 · between engineer reports");
      }
      if (study.outside.has(i)) lines.push("Nearby, outside the selected work period.");
      if (h.undated.includes(i)) lines.push("Crash date unavailable.");
      return lines;
    }
  };
}
