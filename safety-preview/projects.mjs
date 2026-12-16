// Gray County KDOT linear-reference routes. A point may fall on more than one project.
const service = "https://kanplan.ksdot.gov/arcgis_web_adaptor/rest/services/Transportation/Projects_KHUB/MapServer/2";
const routes = new Map([
  ["0352000500000000","US-50"], ["0352000560000000","US-56"],
  ["0353000230000000","K-23"], ["0353001440000000","K-144"]
]);

export function day(value) {
  return value == null ? null : new Date(value).toISOString().slice(0,10);
}

export async function loadProjects(fetcher = fetch) {
  const url = new URL(service + "/query");
  url.search = new URLSearchParams({
    f:"json", where:"RouteID LIKE '035%' AND (d_actual_start_date IS NOT NULL OR d_actual_end_date IS NOT NULL)",
    outFields:"d_proj_full_num,route_name,wtyp_name,prdc_friendly_loc_desc,d_actual_start_date,d_actual_end_date,RouteID",
    returnGeometry:true, outSR:4326, geometryPrecision:6
  });
  const res = await fetcher(url,{redirect:"error",signal:AbortSignal.timeout(60000)});
  if (!res.ok) throw Error("KDOT project request failed " + res.status);
  const data = await res.json();
  if (data.error || data.exceededTransferLimit || data.spatialReference?.wkid !== 4326 || !data.features?.length)
    throw Error("Incomplete KDOT project response");
  const result = new Map();
  for (const {attributes:a,geometry} of data.features) {
    const route = routes.get(a.RouteID);
    const id = a.d_proj_full_num.trim();
    const start = day(a.d_actual_start_date), end = day(a.d_actual_end_date);
    if (!route || (!start && !end) || (end || start) < "2016-01-01") continue;
    if (!id || !geometry?.paths?.length) throw Error("Missing project ID or geometry");
    if (start && end && start > end) throw Error("Project dates reversed");
    const title = a.wtyp_name.trim();
    const limits = a.prdc_friendly_loc_desc.trim();
    const project = result.get(id) || {id,route,title,limits,start,end,basis:"actual",paths:[]};
    if (project.route !== route) project.route = [...new Set([...project.route.split(" / "),route])].sort().join(" / ");
    if (project.start !== start || project.end !== end) throw Error("Project conflict " + id);
    for (const path of geometry.paths) {
      if (path.length < 2 || path.some(([x,y]) => !Number.isFinite(x) || !Number.isFinite(y) ||
           x < -100.7 || x > -100.18 || y < 37.44 || y > 38.04)) throw Error("Check Gray County geometry " + id);
      project.paths.push(path.map(([x,y])=>[x,y]));
    }
    result.set(id,project);
  }
  if (!result.size) throw Error("No supported Gray County projects");
  return [...result.values()].sort((a,b)=>(b.start || b.end).localeCompare(a.start || a.end) || a.id.localeCompare(b.id));
}
