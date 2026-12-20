// Refresh the inline offline snapshot with "node dashboard-data.mjs" after reviewing references.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url), 'utf8'));
const groups = ['intersection', 'all', 'other'];

export function snapshot() {
  const { summary } = read('season-reference.json');
  const crop = read('rotation-reference.json');
  const directions = read('direction-inventory-reference.json');
  if (directions.source.roadsSHA256 !== crop.source.roadsSHA256 ||
      directions.candidateOnly !== true || directions.sightDistance !== null ||
      directions.crashesJoined !== false) throw Error('Recheck direction inventory scope');
  const { nodes, representedNodes, nodesEveryObserver } = directions.inventory;
  const { metrics, stationCheck, tiles, clearance, crashJoin } = read('terrain-sample-reference.json');
  if (summary.startYear !== 2016 || summary.endYear !== 2025 || summary.trafficExposure !== null ||
      stationCheck.coarseTooFewForLow !== stationCheck.coarsePairs ||
      clearance !== null || crashJoin || Object.values(tiles).some(tile => tile.datum.status !== 'blocked')) {
    throw Error('Review coverage and limitations before refreshing the dashboard.');
  }
  const seasons = {};
  for (const [key, {window, remainder}] of Object.entries(summary.windows)) {
    const counts = period => Object.fromEntries(groups.map(group => [group, period.counts[group]]));
    seasons[key] = {
      days: window.days, otherDays: remainder.days,
      selected: counts(window), rest: counts(remainder),
      contrasts: Object.fromEntries(groups.map(group => {
        const { reportRatio, approxPoisson95, higherYears } = summary.contrasts[key][group];
        return [group, { reportRatio, approxPoisson95, higherYears }];
      })),
    };
  }
  function rotation({design, aggregate}) {
    const { eligiblePairs, uniqueSites, byBlock } = design.primary;
    if (byBlock.length !== 5 || design.years.slice(-2).join() !== "2024,2025") {
      throw Error("Check the two-year blocks covered by regional timing");
    }
    const { higher, lower } = aggregate.pooled;
    return {
      eligiblePairs, uniqueSites, timingPairs: byBlock.at(-1),
      summer: [higher.summer, lower.summer], rest: [higher.other, lower.other],
      contrast: aggregate.ratiosApprox95.summerRelativeToOther,
    };
  }
  return {
    checked: summary.checkedAt.slice(0, 10), included: summary.included, seasons,
    geometry: { nodes, representedNodes, nodesEveryObserver },
    crops: { broad: rotation(crop), corners: rotation(crop.cornerComparison) },
    terrain: {
      tiles: Object.keys(tiles).length, nodes: metrics.all.nodes, corners: metrics.all.corners,
      higher: stationCheck.baseHigher, changed: stationCheck.changedAtBase,
      stable: stationCheck.changedAllStations, pixel: stationCheck.stressAtBase,
      coarse: stationCheck.coarsePairs,
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const path = new URL('safety-dashboard.html', import.meta.url);
  const html = readFileSync(path, 'utf8');
  const block = /(<script type="application\/json" id="snapshot">)[^<]*(<\/script>)/;
  if (!block.test(html)) throw Error('Snapshot placeholder missing');
  const json = JSON.stringify(snapshot()).replaceAll('<', '\\u003c');
  writeFileSync(path, html.replace(block, (_, start, end) => start + json + end));
}
