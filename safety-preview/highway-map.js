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
  const all = matched(projects.flatMap(p=>p.during || []));
  const covered = projects.filter(p=>p.during).length;
  const hits = new Map(projects.map(p=>[p,matched(p.during || [])]));
  const ctx = projects.find(p=>p.contextPaths);
  const period = p=>(p.start || "Start unknown") + " – " + (p.end || "end unknown");
  let choices = {}, range;
  for (const p of projects) {
    const title = [p.route, (p.start || p.end).slice(0,4), p.title, p.id].join(" · ");
    pick.add(new Option(title + (p.during ? "" : " (limited)"),p.id));
  }
  get("highway-coverage").textContent = "Checked " + h.checkedAt.slice(0,10) + ". " +
    state.size + " mapped state-system crashes, " + h.undated.length + " missing a date. " +
    covered + " of " + projects.length + " projects have both dates inside crash coverage. " +
    "Project lines can have gaps. Missing matches do not rule out work.";

  function configure(preferred) {
    const p = lookup.get(pick.value);
    const during = p ? hits.get(p) : all;
    const both = new Set([...during].filter(c=>flags.has(c)));
    const box = get("highway-description");
    box.replaceChildren();
    const heading = document.createElement("strong");
    heading.textContent = p ? p.title + " · " + p.id : covered + " comparable projects of " + projects.length;
    box.append(heading);
    choices = {county:["All county crashes",null]};
    if (!p) {
      box.append("Counts include each crash once, even at overlapping projects.");
      choices.state = ["State-system crashes",state];
      choices.flags = ["KDOT work-zone flags",flags];
    } else {
      box.append(p.limits,document.createElement("br"),period(p));
      if (p.id==="KA-4454-01") box.append(document.createElement("br"),"KDOT line has a gap. Only mapped portions count.");
      if (p.id==="KA-4402-01") box.append(document.createElement("br"),"Source text says Haskell. Route code and mapped segment are in Gray.");
    }
    if (!p || p.during) {
      choices.during = ["Project overlaps",during];
      choices.both = ["Overlaps with KDOT flag",both];
      if (p?.prior) choices.prior = ["Before this project",matched(p.prior)];
    } else {
      const note = document.createElement("p");
      note.textContent = p.start && p.end ? "Project dates extend beyond crash coverage." :
        "Incomplete KDOT dates. No project overlap calculated.";
      box.append(note);
    }
    if (p?.contextPaths) {
      if (h.us50) {
        choices.reports = ["Between engineer reports",matched(h.us50)];
        choices.reportFlags = ["Flagged between reports",matched(h.us50.filter(i=>flags.has(data.crashes[i])))];
      }
      choices.context = ["Corridor flags · " + p.contextPeriod,matched(p.contextFlags)];
      const note = document.createElement("p");
      note.textContent = "Purple dashes trace the NG911 gap estimate. The separate US-50 screen uses 100 m from the combined line and July 1, 2024 through July 6, 2025. These reports do not establish daily closures.";
      box.append(note);
      const link = document.createElement("a");
      link.href = "https://www.fordcounty.net/AgendaCenter/ViewFile/Minutes/_07072025-549#page=3";
      link.textContent = "Four lanes open by July 7, 2025";
      const first = document.createElement("a");
      first.href = "https://www.fordcounty.net/AgendaCenter/ViewFile/Minutes/_07012024-501#page=3";
      first.textContent = "Traffic shifted by July 1, 2024";
      box.append(first,document.createElement("br"),link);
    }
    mode.replaceChildren(...Object.entries(choices).map(([key,[name]])=>new Option(name,key)));
    mode.value = Object.hasOwn(choices,preferred) ? preferred :
      choices.reports ? "reports" : p?.contextPaths ? "context" : choices.during ? "during" : "county";
  }

  function draw() {
    group.clearLayers();
    range = null;
    if (!check.checked) return;
    const selected = lookup.get(pick.value);
    const visible = projects.filter(p=>(!selected || p===selected) &&
      (!year.value || selected || (p.start && p.end && p.start.slice(0,4)<=year.value && p.end.slice(0,4)>=year.value)));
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
    if (ctx && (selected===ctx || (!selected && (!year.value || (+year.value>=2022 && +year.value<=2025))))) {
      if (!visible.includes(ctx)) plot(ctx.paths,"#b6530a");
      plot(ctx.contextPaths,"#765193");
    }
    if (layers.length) range = L.featureGroup(layers).getBounds();
  }

  function update(eligible) {
    get("highway-controls").hidden = !check.checked;
    draw();
    if (!check.checked) return;
    const p = lookup.get(pick.value);
    const counters = [];
    const metrics = p ? [["prior","Before"],["during","During"],["both","Flagged"],["reports","In period"],["reportFlags","Flagged"]]
      : [["flags","Flagged"],["during","Overlaps"],["both","Both"]];
    for (const [id,name] of metrics) {
      if (!choices[id]) continue;
      const count = eligible.filter(c=>choices[id][1].has(c)).length;
      const b = document.createElement("button");
      b.setAttribute("aria-pressed",String(mode.value===id));
      b.title = choices[id][0];
      const strong = document.createElement("strong");
      strong.textContent = count;
      b.append(strong,name);
      const index = counters.length;
      b.onclick = ()=>{mode.value=id;render();get("highway-counts").children[index].focus({preventScroll:true});};
      counters.push(b);
    }
    get("highway-counts").replaceChildren(...counters);
    const notes = [];
    if (p?.during) {
      const days = (Date.parse(p.end)-Date.parse(p.start))/86400000+1;
      notes.push(p.prior ? days + " days in each period. Flagged is a subset of During." : "Earlier period unavailable.");
    }
    if (p?.contextPaths && mode.value==="context") notes.push("Whole-year flags use rounded points. The counts above cover only the engineer report period.");
    if (year.value) notes.push("Counts limited to " + year.value + ". Clear year for full periods.");
    notes.push("Historical limits. Overlap alone cannot establish cause.");
    get("highway-note").textContent = notes.join(" ");
  }
  function change(preferred) {
    year.value = "";
    configure(preferred);
    render();
    if (pick.value && range) map.fitBounds(range,{maxZoom:15,padding:[34,34],animate:false});
    else home();
  }
  check.onchange = ()=>{
    if (!check.checked) { pick.value="";render();return; }
    configure("flags");
    render();
  };
  mode.onchange = render;
  pick.onchange = ()=>change();
  function openLink() {
    const parts = location.hash.split("/");
    if (parts[0] !== "#work-zones") return;
    check.checked = true;
    pick.value = lookup.has(parts[1]) ? parts[1] : "";
    change(pick.value ? "" : "flags");
    if (get("open-filters").offsetWidth) showFilters(true);
    get("filters").scrollTop = 0;
  }
  window.addEventListener("hashchange",openLink);
  return {
    update, openLink, flags,
    reset(){check.checked=false;pick.value="";},
    matches(c){return !check.checked || !choices[mode.value]?.[1] || choices[mode.value][1].has(c);},
    details(c){
      if (!check.checked) return [];
      if (!state.has(c)) return ["Outside the state-system comparison."];
      const lines = [flags.has(c) ? "KDOT work-zone flag" : "No KDOT work-zone flag"];
      for (const p of projects) if (hits.get(p).has(c)) lines.push(p.route + " · " + p.title + " · " + p.id + " · " + period(p));
      if (h.undated.includes(data.crashes.indexOf(c))) lines.push("Crash date unavailable.");
      else if (!all.has(c)) lines.push("No overlap in the dated project inventory.");
      if (h.us50?.includes(data.crashes.indexOf(c))) lines.push("US-50 corridor · between engineer reports");
      if (ctx?.contextFlags.includes(data.crashes.indexOf(c))) lines.push("US-50 corridor flag · year-level context only");
      return lines;
    }
  };
}
