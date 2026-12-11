const severityClasses = {
  fatal: ["Fatal", "#aa263d"],
  serious: ["Suspected serious injury", "#d75d13"],
  other: ["Other injury", "#8554a1"],
  damage: ["Property damage only", "#087571"]
};

function segmentPanel(map, roads, data, onSelection) {
  const panel = document.getElementById("segment-panel").content.firstElementChild.cloneNode(true);
  const stage = map.getContainer().closest(".stage");
  stage.append(panel);
  // Filtering the list can change the map's height independently of the window.
  const observer = new ResizeObserver(() => {
    if (map.getContainer().offsetWidth) map.invalidateSize({animate: false});
  });
  observer.observe(map.getContainer());
  const lines = roads.getLayers();
  const byFeature = new Map(data.roads.map((road, index) => [road, index]));
  let selected;
  let crashes = data.crashes;

  function fillList(selector, rows, empty) {
    const list = panel.querySelector(selector);
    list.replaceChildren();
    list.scrollTop = 0;
    for (const {text, color} of rows.length ? rows : [{text: empty}]) {
      const li = document.createElement("li");
      if (color) {
        const dot = document.createElement("i");
        dot.style.background = color;
        li.append(dot);
      }
      li.append(text);
      list.append(li);
    }
  }

  function refresh() {
    if (!selected) return;
    const index = byFeature.get(selected.feature);
    const matches = crashes.filter(c => c.segment === index).sort((a, b) => b.year - a.year);
    const observations = data.observations.filter(o => o.segment === index);
    panel.querySelector("h2").textContent = selected.feature.properties.display;
    panel.querySelector(".crash-heading").textContent = "Nearby crashes · 100 m limit (" + matches.length + ")";
    panel.querySelector(".observation-heading").textContent = "Published observations (" + observations.length + ")";
    fillList(".crash-list", matches.map(c => ({
      text: c.year + " · " + severityClasses[c.severity][0] + " · ≈ " + c.distance + " m",
      color: severityClasses[c.severity][1]
    })), "No matching crashes for this section.");
    fillList(".observation-list", observations.map(o => ({
      text: [o.date, o.category, o.condition, o.description].filter(Boolean).join(" · ")
    })), "No published observations for this section.");
  }

  function select(line) {
    if (selected) roads.resetStyle(selected);
    selected = line;
    panel.hidden = !line;
    onSelection(line);
    if (!line) {
      map.invalidateSize({animate: false});
      return;
    }
    line.setStyle({color: "#c4510b", weight: 7}).bringToFront();
    refresh();
    panel.scrollTop = 0;
    map.invalidateSize({animate: false});
    map.fitBounds(line.getBounds(), {padding: [38, 38], maxZoom: 16, animate: false});
  }
  panel.querySelector("button").onclick = () => select(null);
  for (const line of lines) line.on("click", () => select(line));
  return {
    select,
    filter(points) {
      crashes = points;
      refresh();
    }
  };
}
