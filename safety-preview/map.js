function createSafetyMap(data) {
  "use strict";
  const byId = id => document.getElementById(id);
  const classes = severityClasses;
  const fmt = count => count.toLocaleString("en-US");
  const years = [...new Set(data.crashes.map(c => c.year))].sort((a, b) => a - b);
  const last = years.at(-1);
  const partial = year => year === Number(data.asOf.slice(0, 4)) ? " (partial)" : "";
  const yearSelect = byId("year");
  for (const year of years) yearSelect.add(new Option(year + partial(year), year));
  byId("subtitle").textContent = "Gray County, KS · " + years[0] + "–" + last + partial(last) +
    " · KDOT last checked " + (data.checkedAt || data.asOf).slice(0,16).replace("T"," ") + " UTC";
  byId("junction-total").textContent = fmt(data.junctions.length);
  byId("quality").textContent = "Retrieved " + data.asOf + " UTC. " + fmt(data.total) +
    " records tagged Gray County. Held out " + data.outside + " outside the road area and " +
    data.missing + " without coordinates. Town labels from US Census TIGERweb.";

  const map = L.map("map", {minZoom: 8, maxZoom: 18, zoomSnap: 0.25, attributionControl: false});
  const roads = L.geoJSON(data.roads, {
    style: feature => {
      const highway = /highway|state road/i.test(feature.properties.name);
      return {color: highway ? "#997649" : "#93a599", weight: highway ? 2.8 : 1.1, opacity: 0.85};
    },
    onEachFeature(feature, line) {
      const label = document.createElement("span");
      label.textContent = feature.properties.display;
      line.bindTooltip(label, {sticky: true});
    }
  }).addTo(map);
  const roadSelect = byId("safety-road");
  const sections = roads.getLayers().sort((a, b) =>
    a.feature.properties.display.localeCompare(b.feature.properties.display, "en", {numeric: true}));
  sections.forEach((line, index) => roadSelect.add(new Option(line.feature.properties.display, index)));
  const panel = segmentPanel(map, roads, data, line => {
    roadSelect.value = line ? String(sections.indexOf(line)) : "";
  });
  function showFilters(open) {
    byId("filters").classList.toggle("open", open);
    byId("open-filters").setAttribute("aria-expanded", String(open));
    if (open) byId("close-filters").focus();
    else if (byId("open-filters").offsetWidth) byId("open-filters").focus({preventScroll: true});
  }
  const terrain = installTerrain({
    map, host: byId("terrain-panel"), load: async () => data.terrain,
    roads: data.roads, onFocus: () => showFilters(false)
  });
  function openTerrain() {
    if (location.hash !== "#terrain") return;
    if (byId("open-filters").offsetWidth) showFilters(true);
    byId("filters").scrollTop = 0;
    terrain.open();
  }
  window.addEventListener("hashchange", openTerrain);
  byId("open-filters").onclick = () => showFilters(true);
  byId("close-filters").onclick = () => showFilters(false);
  byId("filters").onkeydown = event => {
    if (event.key === "Escape") showFilters(false);
  };
  roadSelect.onchange = () => {
    if (!byId("roads").checked) {
      byId("roads").checked = true;
      render();
    }
    panel.select(sections[roadSelect.value]);
    showFilters(false);
  };
  const home = () => map.fitBounds(roads.getBounds(), {padding: [24, 24], animate: false});
  home();
  byId("home").onclick = home;
  L.control.scale({metric: false}).addTo(map);
  L.control.attribution({prefix: "Leaflet"}).addAttribution("KDOT · Kansas NG911").addTo(map);
  const townLabels = addTownLabels(map);
  // Avoid partially obscured labels as clusters split and regroup.
  function placeLabels() {
    const occupied = [...map.getContainer().querySelectorAll(".cluster,.point")]
      .map(el => el.getBoundingClientRect());
    for (const marker of townLabels) {
      const el = marker.getElement();
      const box = el.getBoundingClientRect();
      el.style.visibility = occupied.some(rect =>
        rect.left < box.right - 17 && rect.right > box.left + 17 &&
        rect.top < box.bottom && rect.bottom > box.top
      ) ? "hidden" : "visible";
    }
  }
  map.on("moveend zoomend", () => requestAnimationFrame(placeLabels));

  function popup(title, lines) {
    const box = document.createElement("div");
    box.className = "fact";
    const heading = document.createElement("strong");
    heading.textContent = title;
    box.append(heading);
    for (const line of lines) {
      const p = document.createElement("p");
      p.textContent = line;
      box.append(p);
    }
    return box;
  }

  let filtered = [], density = false;
  const highway = highwayControls(data,map,render,home,showFilters);
  const junctions = L.layerGroup();
  for (const node of data.junctions) {
    L.circleMarker(node, {radius: 5, weight: 1.5, color: "white", fillColor: "#2456aa", fillOpacity: 1})
      .bindPopup(() => {
        const nearby = filtered.filter(c => map.distance(node, c) <= 250).length;
        return popup(node.name, [
          node.legs + " approaches · Candidate intersection",
          node.lat.toFixed(5) + ", " + node.lng.toFixed(5),
          fmt(nearby) + " filtered crashes within 250 m of this point.",
          "Shared road endpoints. Grade and traffic controls unverified."
        ]);
      }).addTo(junctions);
  }
  function crashDetails(c) {
    let nearest, distance = Infinity;
    for (const node of data.junctions) {
      const d = map.distance(c, node);
      if (d < distance) {
        distance = d;
        nearest = node;
      }
    }
    return popup(c.year + " · " + classes[c.severity][0], [
      "Approx. " + c.lat.toFixed(3) + ", " + c.lng.toFixed(3),
      "Nearest road · " + c.road,
      "Nearest candidate · " + nearest.name + " (" + Math.round(distance) + " m)",
      ...highway.details(c),
      "KDOT · Distance from rounded point. Intersection involvement unconfirmed."
    ]);
  }
  const clusters = L.markerClusterGroup({
    maxClusterRadius: 49, showCoverageOnHover: false, animate: false,
    iconCreateFunction(group) {
      const count = group.getChildCount();
      const size = count >= 100 ? 46 : count >= 10 ? 39 : 32;
      return L.divIcon({className: "cluster", iconSize: [size, size],
        html: '<span aria-label="' + count + ' crashes">' + count + '</span>'});
    }
  });
  const markers = new Map(data.crashes.map(c => {
    const [title, color] = classes[c.severity];
    const icon = L.divIcon({className: "point", iconSize: [20, 20],
      html: '<i style="background:' + color + '"></i>'});
    const marker = L.marker(c, {icon, title: title + " · " + c.year});
    marker.bindPopup(() => crashDetails(c));
    return [c, marker];
  }));
  const heatOptions = {radius: 19, blur: 14, maxZoom: 14, minOpacity: 0.09,
    gradient: {0.15: "#278889", 0.42: "#d4b435", 0.68: "#ee7b23", 1: "#a61c36"}};
  let heat;
  const inputs = new Map();
  for (const [key, [name, color]] of Object.entries(classes)) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = true;
    input.value = key;
    input.onchange = render;
    const dot = document.createElement("i");
    dot.style.background = color;
    const count = document.createElement("span");
    label.append(input, dot, name, count);
    inputs.set(key, {input, count});
    byId("classes").append(label);
  }

  function render() {
    map.closePopup();
    const yearMatches = c => !yearSelect.value || c.year === Number(yearSelect.value);
    const severityMatches = c => inputs.get(c.severity).input.checked;
    highway.update(data.crashes.filter(c=>yearMatches(c) && severityMatches(c)));
    const scope = data.crashes.filter(highway.matches);
    const selected = scope.filter(yearMatches);
    const active = scope.filter(severityMatches);
    filtered = selected.filter(c => inputs.get(c.severity).input.checked);
    panel.filter(filtered);
    for (const [key, {count}] of inputs) count.textContent = fmt(selected.filter(c => c.severity === key).length);
    byId("toggle").textContent = [...inputs.values()].some(({input}) => input.checked) ? "Clear all" : "Select all";
    byId("total").textContent = fmt(filtered.length);
    const counts = years.map(year => active.filter(c => c.year === year).length);
    const peak = Math.max(1, ...counts);
    byId("years").replaceChildren(...years.map((year, i) => {
      const button = document.createElement("button");
      button.title = year + partial(year) + " · " + counts[i] + " crashes";
      button.setAttribute("aria-label", button.title);
      button.setAttribute("aria-pressed", String(year === Number(yearSelect.value)));
      const bar = document.createElement("span");
      bar.style.height = (counts[i] / peak * 40) + "px";
      button.append(bar, String(year).slice(-2));
      button.onclick = () => {
        yearSelect.value = yearSelect.value === String(year) ? "" : String(year);
        render();
        byId("years").children[i].focus({preventScroll: true});
      };
      return button;
    }));
    for (const [layer, visible] of [[roads, byId("roads").checked], [junctions, byId("junctions").checked]]) {
      if (visible) layer.addTo(map);
      else map.removeLayer(layer);
    }
    if (map.hasLayer(roads)) roads.bringToBack();
    map.removeLayer(clusters);
    // Leaflet.heat cannot redraw a detached canvas. Supply points at construction
    // so even rapid filter changes never queue a redraw on a removed layer.
    if (heat) {
      map.removeLayer(heat);
      heat = null;
    }
    clusters.clearLayers();
    if (filtered.length && density) {
      heat = L.heatLayer(filtered.map(c => [c.lat, c.lng]), heatOptions).addTo(map);
    }
    if (filtered.length && !density) {
      for (const c of filtered) {
        const icon = markers.get(c).options.icon;
        icon.options.className = "point" + (byId("highway-layer").checked && highway.flags.has(c) ? " flagged" : "") +
          (highway.during(c) ? " in-work" : "");
      }
      clusters.addLayers(filtered.map(c => markers.get(c))).addTo(map);
    }
    byId("points").setAttribute("aria-pressed", String(!density));
    byId("heat").setAttribute("aria-pressed", String(density));
    byId("status").textContent = fmt(filtered.length) + " mapped · " + (yearSelect.value || "All years");
    requestAnimationFrame(placeLabels);
    byId("tip").textContent = highway.caption() || (!filtered.length ? "No matches · Change filters" :
      density ? "Lower density   →   Higher density" : "Select a count to zoom in");
  }
  byId("toggle").onclick = () => {
    const allOff = ![...inputs.values()].some(({input}) => input.checked);
    for (const {input} of inputs.values()) input.checked = allOff;
    render();
  };
  byId("points").onclick = () => { density = false; render(); };
  byId("heat").onclick = () => { density = true; render(); };
  for (const control of [yearSelect, byId("junctions")]) control.onchange = render;
  byId("roads").onchange = () => {
    if (!byId("roads").checked) panel.select(null);
    render();
  };
  byId("reset").onclick = () => {
    yearSelect.value = "";
    for (const {input} of inputs.values()) input.checked = true;
    byId("roads").checked = true;
    byId("junctions").checked = false;
    density = false;
    highway.reset();
    terrain.reset();
    panel.select(null);
    render();
    home();
  };
  render();
  highway.openLink();
  openTerrain();
  return map;
}
