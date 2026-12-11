import {readFile, writeFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
import {loadCrashes} from "./data.mjs";

const release = new URL("release.json", import.meta.url);
const years = rows => new Set(rows.map(c => c.year));
const order = (a,b) => b.year-a.year || a.lat-b.lat || a.lng-b.lng ||
  a.severity.localeCompare(b.severity, "en");

export function validate(next, previous, today) {
  const current = Number(today.slice(0,4));
  const rows = next.crashes;
  if (today < previous.asOf || !rows.length ||
      ![next.total,next.missing,next.outside].every(n=>Number.isSafeInteger(n) && n>=0) ||
      next.total !== rows.length + next.missing + next.outside) throw Error("Invalid snapshot totals or date");
  for (const row of rows) {
    const {year,severity,lat,lng} = row;
    if (Object.keys(row).sort().join() !== "lat,lng,severity,year" ||
        !Number.isInteger(year) || year < 2016 || year > current ||
        !["fatal","serious","other","damage"].includes(severity) ||
        ![lat,lng].every(n=>Number.isFinite(n) && +n.toFixed(3)===n) ||
        lat<37.44 || lat>38.04 || lng< -100.70 || lng> -100.18) throw Error("Invalid public crash fields");
  }
  // KDOT rolls off old years. Compare only years still expected in the feed.
  const retained = previous.crashes.filter(c=>c.year>=current-10);
  const coverage = years(rows);
  if (!retained.length || [...years(retained)].some(y=>!coverage.has(y)) ||
      rows.length < retained.length*0.95 || rows.length > previous.crashes.length*1.25 ||
      next.outside + next.missing > previous.outside + previous.missing + 10)
    throw Error("Unexpected KDOT coverage change. Review before publishing.");
  for (const year of years(retained)) {
    const old = retained.filter(c=>c.year===year).length;
    if (rows.filter(c=>c.year===year).length < old-Math.max(2,old*0.1))
      throw Error("Unexpected loss of reports in " + year);
  }
}

export async function refresh(file=release, acquire=loadCrashes, timestamp) {
  const previous = JSON.parse(await readFile(file, "utf8"));
  const next = await acquire();
  const checkedAt = timestamp ?? new Date().toISOString();
  const today = checkedAt.slice(0,10);
  validate(next, previous, today);
  const {total,missing,outside,crashes} = next;
  const same = JSON.stringify([...previous.crashes].sort(order)) === JSON.stringify([...crashes].sort(order))
    && total===previous.total && missing===previous.missing && outside===previous.outside;
  const result = {asOf:today,checkedAt,total,missing,outside,crashes:same ? previous.crashes : crashes.sort(order)};
  console.log(today, total, "county reports,", crashes.length, "mapped,", missing, "unlocated,", outside,
    "outside extent.", same ? "No change to crash records." : "Updated crash records.");
  await writeFile(file, JSON.stringify(result,null,1)+"\n");
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await refresh();
