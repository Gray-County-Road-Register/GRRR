// Shared by the registry and the offline Road Safety build. No remote map requests.
export function installTerrain({map, host, roads, load, onFocus, canInspect = () => true}) {
  const fmt = n => n.toLocaleString("en-US");
  const colors = {low:"#00786b", mid:"#2764bf", steep:"#8337aa", road:"#c53629",
    junction:"#9b165b", review:"#a95a00", bridge:"#00648a", future:"#636472"};
  const create = (tag, text) => {
    const item = document.createElement(tag);
    if (text !== undefined) item.textContent = text;
    return item;
  };
  // Static markup only. Record labels, options and popups always use textContent.
  host.innerHTML = `<details>
    <summary>Terrain &amp; sight distance <span data-active></span></summary>
    <div class="tr-settings">
      <label class="tr-head">Sight and grade distance
        <select data-distance><option value="">All distances</option>
        <option>250 ft</option><option>360 ft</option><option>495 ft</option><option>645 ft</option></select>
      </label>
      <div class="tr-grid">
        <div>
          <label class="tr-toggle"><input type="checkbox" data-grade>Terrain grade</label>
          <div data-grade-options hidden>
            <select aria-label="Peak grade range" data-band>
              <option value="">All peak grades</option><option value="low">Under 1%</option>
              <option value="mid">1% to under 3%</option><option value="steep">3% and up</option>
            </select>
            <div class="tr-key"><span data-color="low">Under 1%</span><span data-color="mid">1–&lt;3%</span><span data-color="steep">3%+</span></div>
            <p>Steepest sampled span per road and distance. Colors show absolute grade.</p>
          </div>
        </div>
        <div>
          <label class="tr-toggle"><input type="checkbox" data-sight>Sight lines</label>
          <div data-sight-options hidden>
            <select aria-label="Sight line location" data-kind><option value="">Roads and junctions</option>
              <option value="R">Roads only</option><option value="J">Junctions only</option></select>
            <select aria-label="Terrain above sight line" data-margin>
              <option value="">Over 1 ft above line</option><option value="2">Over 2 ft above line</option>
            </select>
            <div class="tr-key"><span data-color="road">Road</span><span data-color="junction">Junction</span></div>
            <p>Historical ground above the line at all five test positions.</p>
          </div>
        </div>
        <div>
          <label class="tr-toggle"><input type="checkbox" data-field>Field verification</label>
          <div data-field-options hidden>
            <select aria-label="Field verification category" data-category>
              <option value="works">Bridges and roadwork</option><option value="bridge">Bridges and culverts</option>
              <option value="work">Roadwork and grading</option><option value="cimarron">US-50 east of Cimarron</option>
              <option value="lane">Lane differences ≥1 ft</option><option value="long">Crossed 1 ft with distance</option>
              <option value="slope">Possible grade drift</option><option value="seam">Tile and gap checks</option>
              <option value="priority">Priority roads and junctions</option><option value="missing">Incomplete or missing tests</option>
              <option value="sensitive">Uncertain or offset-sensitive</option><option value="all">All field sources</option>
              <option value="future">Planned work only</option>
            </select>
            <div class="tr-key"><span data-color="bridge">Structure</span><span data-color="review">Check</span><span data-color="future">Planned</span></div>
            <p>Approximate locations for every distance. Check work limits and current surfaces.</p>
          </div>
        </div>
      </div>
      <div data-results hidden>
        <input data-query type="search" aria-label="Search visible terrain layers" placeholder="Road, project or ID">
        <div class="tr-find"><select data-match aria-label="Matching map locations"></select><button type="button" data-go>Show</button></div>
      </div>
      <div data-count role="status" aria-live="polite"></div>
      <div class="tr-bottom"><a href="https://github.com/Gray-County-Road-Register/GRRR/blob/main/docs/terrain-sight.md" target="_blank" rel="noopener">Methods and sources ↗</a>
        <button data-clear type="button">Clear layers</button></div>
      <p>2018–19 ground model · Dec 2026 review. Crops, structures and later changes can alter visibility. No safety rating. Blank areas may lack data.</p>
    </div></details>`;
  const get = attr => host.querySelector("[data-"+attr+"]");
  const details = host.querySelector("details");
  for (const swatch of host.querySelectorAll("[data-color]")) {
    swatch.style.setProperty("--tr-color", colors[swatch.dataset.color]);
  }
  const switches = ["grade","sight","field"];
  const pane = map.createPane("terrainScreen");
  pane.style.zIndex = "415";
  pane.style.pointerEvents = "none";
  const renderer = L.canvas({pane:"terrainScreen",padding:0.25});
  const overlay = L.layerGroup().addTo(map);
  const highlight = L.layerGroup().addTo(map);
  const popup = L.popup({maxWidth:280});
  const base = {pane:"terrainScreen",renderer,interactive:false};
  let ready, generation = 0, matches = [], visible = [], pending;
  const norm = s => s.toLowerCase().replace(/[^a-z0-9]/g,"");
  const distance = () => parseInt(get("distance").value,10) || 0;

  function prepare(data) {
    if (data?.version !== 1 || roads.length !== 1985 || Object.keys(data.records).length !== 2940 ||
        data.grades.length !== 5448 || data.lines.length !== 4028 || data.sites.length !== 519)
      throw Error("Incompatible terrain snapshot");
    const items = [];
    function add(layer, id, type, name, text, path, color, span=0, stress=false) {
      items.push({layer,id,type,name,text,path,color,span,stress,search:norm(id+" "+name+" "+text)});
    }
    const names = new Map();
    for (const [id,[junction,priority,point,flags,total,held,uncertain,negative]] of Object.entries(data.records)) {
      const prop = id[0]==="R" ? roads[Number(id.slice(1))-1].properties : null;
      const name = junction || prop?.display || prop?.LABEL || prop?.name || prop?.RD || "Unnamed road";
      names.set(id,name);
      if (priority==="Base") continue;
      const reasons = [];
      if (negative) reasons.push("terrain above a tested line");
      if (flags.some(f=>["bridge_change","structure","rebuild","surface_work","local_grading","funding"].includes(f))) reasons.push("work or crossing nearby");
      if (flags.some(f=>["lane_delta","slope_watch"].includes(f))) reasons.push("check lane elevations");
      if (flags.some(f=>["split_tile","disagreement","data_gap","seam","prior_gap"].includes(f))) reasons.push("check terrain sources");
      if (flags.includes("alignment")) reasons.push("confirm alignment");
      if (flags.includes("short") || flags.includes("incomplete_645")) reasons.push("short section or approach");
      if (flags.includes("offset_sign")) reasons.push("sensitive to position");
      if (uncertain) reasons.push("uncertain clearance");
      if (!total) reasons.push("no eligible line");
      if (!reasons.length) reasons.push("limited coverage");
      const note = priority+" · "+reasons.join(", ")+". "+fmt(total)+" cases, "+fmt(held)+
        " held, "+fmt(uncertain)+" uncertain. "+(junction?"Node":"Road midpoint")+" only. See source layers for specific checks.";
      add("record",id,priority,name,note,[point],colors.review);
      const row = items[items.length-1];
      row.incomplete = !total || held>0 || flags.some(f=>["short","incomplete_645","prior_gap"].includes(f));
      row.sensitive = uncertain>0 || flags.includes("offset_sign");
    }
    for (const [id,ft,rise,a,b] of data.grades) {
      const grade = Math.abs(100*rise/ft);
      const band = grade<1 ? "low" : grade<3 ? "mid" : "steep";
      add("grade",id,band,names.get(id),grade.toFixed(2)+"% absolute grade. Elevation changes "+
        Math.abs(rise).toFixed(2)+" ft over "+ft+" ft along the road. The line joins the sample endpoints.",[a,b],colors[band],ft);
    }
    for (const [id,ft,strong,a,b,caseId] of data.lines) {
      const junction = id[0]==="J";
      const note = junction ? "Eye 30 ft from the mapped junction, vehicle "+ft+" ft down another arm." :
        "Eye to 2 ft object, "+ft+" ft along the road.";
      add("sight",id,id[0],names.get(id),note+" Ground crosses the line by more than "+(strong?2:1)+
        " ft at all five offsets. Verify today’s sight line. Case "+caseId+".",[a,b],junction?colors.junction:colors.road,ft,!!strong);
      items[items.length-1].caseId=caseId;
    }
    for (const [id,group,name,text,path] of data.sites)
      add("field",id,group,name,text,path,colors[group] || colors.review);
    return items;
  }

  function include(q) {
    if (q.layer==="grade" || q.layer==="sight") {
      if (!get(q.layer).checked || (distance() && q.span!==distance())) return false;
      if (q.layer==="grade") return !get("band").value || q.type===get("band").value;
      return (!get("kind").value || q.type===get("kind").value) && (!get("margin").value || q.stress);
    }
    if (!get("field").checked) return false;
    const group = get("category").value;
    if (q.layer==="record") return group==="priority" ? q.type==="P1" :
      group==="missing" ? q.incomplete : group==="sensitive" && q.sensitive;
    if (group==="works") return q.type==="bridge" || q.type==="work";
    if (group==="cimarron") return ["W10","W11","W24","W25"].includes(q.id);
    if (group==="lane") return q.type==="long" || q.type==="lane";
    if (group==="all") return q.type!=="future";
    return q.type===group;
  }

  function draw(q, focus=false) {
    const style = {...base,color:focus?"#152e33":q.color,opacity:0.9,
      weight:focus?8:q.layer==="grade"?6:4,dashArray:q.type==="future"?"7 5":null};
    const dest = focus ? highlight : overlay;
    if (q.path.length===1) {
      L.circleMarker(q.path[0],{...style,radius:focus?9:6,fillOpacity:1,fillColor:q.color,
        color:focus?"#152e33":"#fff",weight:2}).addTo(dest);
    } else {
      L.polyline(q.path,style).addTo(dest);
      if (focus) L.polyline(q.path,{...style,color:q.color,weight:4}).addTo(dest);
    }
  }
  function clearFocus() {
    if (map.hasLayer(popup)) map.closePopup(popup);
    highlight.clearLayers();
  }
  function identify(q,zoom) {
    clearFocus();
    if (!q) return;
    const bounds = L.latLngBounds(q.path);
    if (zoom) {
      onFocus?.();
      map.invalidateSize({pan:false});
      map.fitBounds(bounds,{maxZoom:16,padding:[36,36],animate:false});
    }
    draw(q,true);
    const box = create("div");
    box.append(create("strong",q.name+" · "+q.id),create("p",q.text),create("small","Preliminary screen · Check on site"));
    popup.setLatLng(bounds.getCenter()).setContent(box).openOn(map);
  }
  popup.on("remove",()=>highlight.clearLayers());
  function pick(event) {
    if (!visible.length || !canInspect(event) || (map.getPane("popupPane").childElementCount && !map.hasLayer(popup))) return;
    const hit = map.latLngToLayerPoint(event.latlng);
    let found, best=12;
    // Only inspect a tap. Actual paths never consume map events or block pins.
    for (const q of visible) {
      let a=map.latLngToLayerPoint(q.path[0]);
      let d=hit.distanceTo(a);
      for (let j=1;j<q.path.length;j++) {
        const b=map.latLngToLayerPoint(q.path[j]);
        d=Math.min(d,L.LineUtil.pointToSegmentDistance(hit,a,b));
        a=b;
      }
      if (d<=best) {best=d;found=q;}
    }
    if (found) identify(found,false);
  }
  map.on("click",pick);
  function showResults() {
    clearFocus();
    overlay.clearLayers();
    const query=norm(get("query").value);
    visible=matches.filter(q=>!query || q.search.includes(query));
    for (const q of visible) draw(q);
    const list=get("match"), counts=[];
    list.replaceChildren();
    for (const q of visible.slice(0,120)) {
      const hint = q.layer==="grade" ? "grade" : q.layer==="sight" ? "sight" : "check";
      list.add(new Option(q.name+" · "+q.id+(q.span?" · "+q.span+" ft":"")+" · "+hint+(q.caseId?" #"+q.caseId:""),String(list.length)));
    }
    if (!visible.length) list.add(new Option("No matches",""));
    list.disabled=get("go").disabled=!visible.length;
    const shots=visible.filter(q=>q.layer==="sight");
    const grades=visible.filter(q=>q.layer==="grade").length;
    const flags=visible.length-grades-shots.length;
    const countBy = prefix=>new Set(shots.filter(q=>q.id.startsWith(prefix)).map(q=>q.id)).size;
    const number=(n,word)=>fmt(n)+" "+word+(n===1?"":"s");
    if (grades) counts.push(number(grades,"grade span"));
    if (shots.length) counts.push(number(shots.length,"sight line")+" on "+number(countBy("R"),"road")+" and "+number(countBy("J"),"junction"));
    if (flags) counts.push(number(flags,"check"));
    get("count").textContent=(counts.join(" · ") || "No matches. Change the filters or search.")+
      (visible.length>120 ? ". First 120 listed. Search to narrow." : "");
  }
  async function refresh() {
    const current=++generation;
    const active=switches.filter(k=>get(k).checked);
    for (const name of switches) get(name+"-options").hidden=!get(name).checked;
    get("active").textContent=active.length?" · "+active.length+" on":"";
    clearFocus(); overlay.clearLayers(); visible=[]; matches=[];
    get("results").hidden=true;
    get("count").textContent="";
    if (!active.length) return;
    try {
      get("count").textContent="Loading terrain…";
      ready ??= Promise.resolve().then(load).then(prepare);
      const data=await ready;
      if (current!==generation) return;
      matches=data.filter(include);
      get("results").hidden=false;
      showResults();
    } catch {
      if (current!==generation) return;
      ready=undefined;
      overlay.clearLayers(); visible=[]; matches=[];
      get("results").hidden=true;
      get("count").textContent="Terrain unavailable. Switch a layer off and on to retry.";
    }
  }
  for (const control of host.querySelectorAll('input[type="checkbox"],select:not([data-match])'))
    control.addEventListener("change",refresh);
  get("query").oninput=()=>{
    clearTimeout(pending);
    pending=setTimeout(()=>{if (!get("results").hidden) showResults();},130);
  };
  get("go").onclick=()=>identify(visible[get("match").value],true);
  function reset() {
    for (const name of switches) get(name).checked=false;
    for (const item of host.querySelectorAll("select")) item.selectedIndex=0;
    get("query").value="";
    refresh();
  }
  get("clear").onclick=reset;
  function open() {
    details.open=true;
    if (!switches.some(k=>get(k).checked)) {
      get("sight").checked=true;
      get("field").checked=true;
      refresh();
    }
  }
  reset();
  return {reset,open};
}
