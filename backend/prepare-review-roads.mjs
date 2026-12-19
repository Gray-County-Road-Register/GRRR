// Generate the private proximity-check index from the same reviewed snapshot
// as the map. Normal output is one standalone, repeatable upsert per line.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";

const args=process.argv.slice(2);
assert(!args.length||(args.length===1&&args[0]==="--test"),"Usage: node backend/prepare-review-roads.mjs [--test]");
const test=args.length===1;
const bytes=readFileSync(new URL("../data/gray-roads.geojson",import.meta.url));
const manifest=JSON.parse(readFileSync(new URL("../data/gray-roads-manifest.json",import.meta.url),"utf8"));
assert.equal(createHash("sha256").update(bytes).digest("hex"),manifest.sha256,"Road snapshot checksum mismatch");
const data=JSON.parse(bytes);
assert(data.type==="FeatureCollection"&&data.crs===undefined&&Array.isArray(data.features));
assert.equal(data.features.length,manifest.sourceFeatureCount);
assert(data.features.length>0);

const roads=new Map();
for(const f of data.features){
 const id=f?.properties?.NGSEGID;
 assert(typeof id==="string"&&/^[0-9]{11,14}$/.test(id),"Invalid NG911 identifier");
 const key="ng911:"+id;
 assert(!roads.has(key),"Duplicate road "+key);
 assert([f.properties.COUNTY_L,f.properties.COUNTY_R].includes("GRAY COUNTY"),"Outside Gray County "+key);
 assert(f.type==="Feature"&&f.geometry?.type==="LineString"&&Array.isArray(f.geometry.coordinates),"Invalid line "+key);
 const points=[];
 for(const xy of f.geometry.coordinates){
  assert(Array.isArray(xy)&&xy.length===2&&xy.every(Number.isFinite),"Invalid point "+key);
  const [x,y]=xy;
  // Generous envelope around the county catches swapped axes and wrong projections.
  assert(x>=-100.70&&x<=-100.18&&y>=37.44&&y<=38.04,"Out of bounds "+key);
  const lon=Number(x.toFixed(6)),lat=Number(y.toFixed(6)),last=points.at(-1);
  // Rounding can collapse a short edge. Keep the shared endpoint only once.
  if(!last||last[0]!==lon||last[1]!==lat)points.push([lon,lat]);
 }
 assert(points.length>=2,"Collapsed line "+key);
 roads.set(key,points);
}

const sql=[];
function batches(prefix,values,suffix){
 const max=23000-Buffer.byteLength(prefix+suffix+"\n");
 let batch="";
 for(const row of values){
  assert(Buffer.byteLength(row)<=max,"One geometry exceeds the SQL batch limit");
  if(Buffer.byteLength(batch)+1+Buffer.byteLength(row)>max){
   sql.push(prefix+batch+suffix);
   batch="";
  }
  batch+=(batch?",":"")+row;
 }
 if(batch)sql.push(prefix+batch+suffix);
}

if(test){
 sql.push("begin;",
  "do $$ begin if exists(select from public.grrr_roads) or exists(select from public.grrr_review_roads) or exists(select from public.grrr_pending) then raise exception 'Requires an empty isolated registry'; end if; end $$;");
 batches("insert into public.grrr_roads(segment_id,road_name,active) values ",
  [...roads.keys()].map(key=>"('"+key+"','Synthetic road',true)"),";");
}
// The only interpolated data are validated numeric IDs and finite number pairs.
batches("insert into public.grrr_review_roads(segment_id,points) select r.segment_id,v.line::jsonb from (values ",
 [...roads].map(([key,points])=>"('"+key+"','"+JSON.stringify(points)+"')"),
 ") as v(id,line) join public.grrr_roads r on r.segment_id=v.id where true on conflict(segment_id) do update set points=excluded.points where grrr_review_roads.points is distinct from excluded.points;");

if(test){
 sql.push("set local role service_role;",`do $check$
declare
 row_data record;
 result text;
begin
 if (select count(*) from public.grrr_review_roads)<>${roads.size} then raise exception 'Missing seed rows'; end if;
 for row_data in select segment_id,(points#>>'{0,0}')::numeric as lon,(points#>>'{0,1}')::numeric as lat from public.grrr_review_roads loop
  result:=public.grrr_review_position(row_data.segment_id,
    to_char(row_data.lat,'FM90.000000')||', '||to_char(row_data.lon,'FM990.000000')||' (Photo GPS)');
  if result is null or result !~ '^3[78][.][0-9]{3}, -100[.][0-9]{3} [(]Approximate road pin[)]$'
     or abs(split_part(result,',',1)::numeric-row_data.lat)>0.000501
     or abs(split_part(result,' ',2)::numeric-row_data.lon)>0.000501 then
   raise exception 'First point did not map to %',row_data.segment_id;
  end if;
  if public.grrr_review_position(row_data.segment_id,'37.000000, -100.500000 (Manual pin)') is not null then
   raise exception 'Far point mapped to %',row_data.segment_id;
  end if;
 end loop;
end $check$;`,"rollback;");
}
process.stdout.write(sql.join("\n")+"\n");
