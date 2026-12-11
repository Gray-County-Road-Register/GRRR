function addTownLabels(map) {
  const towns = [
    ["Cimarron", 37.81394, -100.34691], ["Montezuma", 37.59249, -100.45076],
    ["Ingalls", 37.82858, -100.45332], ["Copeland", 37.54024, -100.62861],
    ["Ensign", 37.65312, -100.23282]
  ];
  return towns.map(([name, lat, lng]) =>
    L.marker([lat, lng], {interactive: false, keyboard: false, zIndexOffset: -1000,
      icon: L.divIcon({className: "town", html: name, iconSize: [100, 18], iconAnchor: [50, 36]})
    }).addTo(map)
  );
}

// A static crop along US 50 keeps the card a single link, without nested map controls.
function drawThumbnail(canvas, data) {
  const ctx = canvas.getContext("2d");
  const center = L.CRS.EPSG3857.latLngToPoint(L.latLng(37.819, -100.397), 12);
  const origin = center.subtract([canvas.width / 2, canvas.height / 2]);
  const project = (lat, lng) => L.CRS.EPSG3857.latLngToPoint(L.latLng(lat, lng), 12).subtract(origin);
  ctx.fillStyle = "#e6ebda";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const {geometry, properties} of data.roads) {
    const highway = /highway|state road/i.test(properties.name);
    ctx.strokeStyle = highway ? "#9b7745" : "#a5b6a2";
    ctx.lineWidth = highway ? 4 : 1.5;
    const lines = geometry.type === "LineString" ? [geometry.coordinates] : geometry.coordinates;
    for (const line of lines) {
      ctx.beginPath();
      for (const [lng, lat] of line) {
        const p = project(lat, lng);
        ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    }
  }
  for (const crash of data.crashes) {
    const {x, y} = project(crash.lat, crash.lng);
    if (x < -35 || x > canvas.width + 35 || y < -35 || y > canvas.height + 35) continue;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, 35);
    glow.addColorStop(0, "#cc263e99");
    glow.addColorStop(0.45, "#f48f26a0");
    glow.addColorStop(1, "#ffcd4500");
    ctx.fillStyle = glow;
    ctx.fillRect(x - 35, y - 35, 70, 70);
  }
}

function createRegistryMap(data) {
  const map = L.map("network", {minZoom: 8, maxZoom: 18, zoomSnap: 0.25, attributionControl: false});
  const search = document.getElementById("search");
  const list = document.getElementById("sections");
  const selection = document.getElementById("selection");
  const roads = L.geoJSON(data.roads, {
    style: feature => /highway|state road/i.test(feature.properties.name)
      ? {color: "#946831", weight: 3} : {color: "#48787a", weight: 1.8},
    onEachFeature(feature, line) {
      const label = document.createElement("span");
      label.textContent = feature.properties.display;
      line.bindTooltip(label, {sticky: true});
      line.on("click", () => {
        if (search.value) {
          search.value = "";
          filter();
        }
        select(line);
      });
    }
  }).addTo(map);
  addTownLabels(map);
  L.control.scale({metric: false}).addTo(map);
  L.control.attribution({prefix: "Leaflet"}).addAttribution("Kansas NG911 · DASC").addTo(map);
  const fit = () => map.fitBounds(roads.getBounds(), {padding: [24, 24], animate: false});
  fit();
  document.getElementById("fit-roads").onclick = fit;
  const collator = new Intl.Collator("en", {numeric: true});
  const name = line => line.feature.properties.display;
  const lines = roads.getLayers().sort((a, b) => collator.compare(name(a), name(b)));
  document.getElementById("road-count").textContent = lines.length.toLocaleString("en-US") + " road sections";
  let selected;
  function select(line) {
    if (selected) roads.resetStyle(selected);
    selected = line;
    line.setStyle({color: "#c4510b", weight: 6}).bringToFront();
    list.value = String(lines.indexOf(line));
    selection.textContent = name(line);
    map.fitBounds(line.getBounds(), {padding: [38, 38], maxZoom: 16, animate: false});
  }
  function filter() {
    const query = search.value.trim().toLowerCase();
    const options = [];
    lines.forEach((line, index) => {
      if (name(line).toLowerCase().includes(query)) options.push(new Option(name(line), index));
    });
    list.replaceChildren(...options);
    list.disabled = !options.length;
    if (selected) roads.resetStyle(selected);
    selected = null;
    list.selectedIndex = -1;
    selection.textContent = options.length ? "Select a section to zoom in." : "No matching road sections.";
  }
  search.oninput = filter;
  list.onchange = () => select(lines[Number(list.value)]);
  filter();
  return map;
}

(() => {
  const data = JSON.parse(document.getElementById("snapshot").textContent);
  const registry = document.getElementById("registry");
  const safety = document.getElementById("safety-view");
  const back = document.getElementById("back");
  const link = document.getElementById("safety-link");
  drawThumbnail(link.querySelector("canvas"), data);
  const years = data.crashes.map(c => c.year);
  document.getElementById("card-caption").textContent =
    "Crashes and candidate intersections · " + Math.min(...years) + "–\u2060" + Math.max(...years);
  let registryMap, safetyMap;
  function showMap(event) {
    const viewingSafety = location.hash === "#safety";
    registry.hidden = viewingSafety;
    safety.hidden = !viewingSafety;
    back.hidden = !viewingSafety;
    document.title = (viewingSafety ? "Road safety" : "Road network") + " · Gray County Road Registry";
    if (viewingSafety) safetyMap ??= createSafetyMap(data);
    else registryMap ??= createRegistryMap(data);
    const active = viewingSafety ? safetyMap : registryMap;
    active.invalidateSize({animate: false});
    window.scrollTo(0, 0);
    if (event) (viewingSafety ? back : link).focus({preventScroll: true});
  }
  window.addEventListener("hashchange", showMap);
  showMap();
})();
