-- GRRR automatic review, v1. New submissions only. This migration is inert
-- until the owner seeds the road snapshot and turns on the separate switch.
alter table public.grrr_intake_control
 add column auto_review_enabled boolean not null default false;

create table public.grrr_review_roads(
 segment_id text primary key references public.grrr_roads(segment_id),
 points jsonb not null check(jsonb_typeof(points)='array' and jsonb_array_length(points)>=2)
);
create table public.grrr_review_log(
 submission_id uuid primary key references public.grrr_pending(id),
 reviewed_at timestamptz not null default clock_timestamp(),
 rule_version text not null default 'road-text-v1',
 outcome text not null check(outcome in ('published','linked','flags','date','location','text','duplicate','limited','error')),
 audit_sample boolean not null default false
);
create index grrr_review_day on public.grrr_review_log(reviewed_at) where outcome='published';
create index grrr_duplicate_check on public.grrr_pending(segment_id,observed_on,category) where status='pending';
create index grrr_public_duplicate_check on public.grrr_published(segment_id,observed_on,category);
create index grrr_photo_reuse on public.grrr_photo_evidence(sha256);
alter table public.grrr_review_roads enable row level security;
alter table public.grrr_review_log enable row level security;
revoke all on public.grrr_review_roads,public.grrr_review_log from public,anon,authenticated,service_role;
grant select on public.grrr_review_roads to service_role;
grant select,insert on public.grrr_review_log to service_role;

-- Return only a literal from the category's vocabulary. A partial match, an
-- extra sentence, a contradiction or any novel text stays with a moderator.
create function public.grrr_review_phrase(p_category text,p_condition text,p_description text)
returns text language plpgsql immutable strict security invoker set search_path='' as $$
declare
 phrase text;
 allowed text[];
begin
 if length(p_description)>90 or p_description collate "C" !~ '^[a-zA-Z ]+[.]?$' then return null; end if;
 phrase:=lower(rtrim(btrim(p_description),'.') collate "C");
 allowed:=case
  when p_category='surface' and p_condition='good' then
   array['Good condition observed','Good condition','Good road condition','Road in good condition',
    'Road is in good condition','Road is smooth','Smooth road','Good road','Road looks good','Road is good']
  when p_category='surface' and p_condition='unknown' then
   array['Road damage observed','Road damage','Pothole','Potholes','Potholes observed','Potholes in road',
    'Washboard','Washboarding','Washboard road','Road is washboarded','Rough road','Road is rough',
    'Ruts','Rutting','Deep ruts','Loose gravel','Loose aggregate','Aggregate loss','Muddy road','Soft spots']
  when p_category='drainage' and p_condition='unknown' then
   array['Drainage issue observed','Drainage issue','Standing water','Standing water on road',
    'Standing water in ditch','Water over road','Water over the road','Blocked culvert','Clogged culvert',
    'Erosion','Ditch erosion','Poor drainage','Ditch is full of water']
  when p_category='maintenance' and p_condition='unknown' then
   array['Maintenance observed','Road graded','Grading','Grading observed','Road was graded','Road has been graded',
    'Road recently graded','Road being graded','Grader working','Grader observed','Road bladed','Road was bladed',
    'Gravel added','Fresh gravel','New gravel','Gravel placement','Mowing','Ditch mowing','Ditch cleaning','Culvert work']
  when p_category='traffic' and p_condition='unknown' then
   array['Heavy traffic observed','Heavy traffic','Heavy truck traffic','Heavy hauling','Construction traffic',
    'Truck traffic','Increased traffic']
  when p_category='safety' and p_condition='unknown' then
   array['Safety issue observed','Safety issue','Road obstruction','Missing sign','Sign down',
    'Stop sign down','Missing stop sign','Low visibility','Limited visibility','Poor visibility','Obstructed view']
  else null end;
 return (select a||'.' from unnest(allowed) a where lower(a collate "C")=phrase);
end $$;

-- Verify a strictly formatted position against a trusted segment, never the
-- caller's GPS label. Snap to the nearest centerline edge within 35 m, then
-- round to 0.001 degree before publication. Raw coordinates stay private.
create function public.grrr_review_position(p_segment text,p_position text)
returns text language plpgsql stable strict security invoker set search_path='' as $$
declare
 match text[];
 lat float8; lon float8; sx float8; sy constant float8:=111320;
 points_json jsonb; pt jsonb;
 x float8; y float8; prev_x float8; prev_y float8; dx float8; dy float8;
 ratio float8; d2 float8; best float8; snapped_lat float8; snapped_lon float8;
begin
 match:=regexp_match(p_position collate "C",
  '^([0-9]{2}[.][0-9]{6}), (-[0-9]{3}[.][0-9]{6}) [(](Photo GPS|Current location|Manual pin)[)]$');
 if match is null then return null; end if;
 lat:=match[1]::float8; lon:=match[2]::float8;
 if lat not between 37.47 and 38.01 or lon not between -100.67 and -100.21 then return null; end if;
 select g.points into points_json from public.grrr_review_roads g
 join public.grrr_roads r on r.segment_id=g.segment_id and r.active
 where g.segment_id=p_segment;
 if not found then return null; end if;
 sx:=sy*cos(radians(lat));
 for pt in select value from jsonb_array_elements(points_json) loop
  if jsonb_typeof(pt)<>'array' or jsonb_array_length(pt)<>2
     or jsonb_typeof(pt->0)<>'number' or jsonb_typeof(pt->1)<>'number'
     or (pt->>0)::float8 not between -100.67 and -100.21
     or (pt->>1)::float8 not between 37.47 and 38.01 then return null; end if;
  x:=((pt->>0)::float8-lon)*sx; y:=((pt->>1)::float8-lat)*sy;
  if prev_x is not null and (prev_x<>x or prev_y<>y) then
   dx:=x-prev_x; dy:=y-prev_y;
   ratio:=least(1.0,greatest(0.0,-(prev_x*dx+prev_y*dy)/(dx*dx+dy*dy)));
   d2:=(prev_x+ratio*dx)^2+(prev_y+ratio*dy)^2;
   if best is null or d2<best then
    best:=d2; snapped_lon:=lon+(prev_x+ratio*dx)/sx; snapped_lat:=lat+(prev_y+ratio*dy)/sy;
   end if;
  end if;
  prev_x:=x; prev_y:=y;
 end loop;
 if best is null or best>35*35 then return null; end if;
 return to_char(snapped_lat::numeric,'FM90.000')||', '||to_char(snapped_lon::numeric,'FM990.000')||' (Approximate road pin)';
end $$;

-- Public intake keeps the existing receipt, quota, notification and upload contracts.
CREATE OR REPLACE FUNCTION public.grrr_enqueue(p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare c public.grrr_intake_control%rowtype;
declare day date := (now() at time zone 'UTC')::date;
submitted public.grrr_pending%rowtype;
outcome_code text; safe_text text; safe_position text;
auto_count integer;
begin
 select * into c from public.grrr_intake_control where singleton for update;
 if not found or not c.enabled then return 'closed'; end if;
 if c.daily_date <> day then
   update public.grrr_intake_control set daily_date=day,daily_count=0 where singleton;
   c.daily_count := 0;
 end if;
 if c.daily_count >= c.daily_limit then return 'capacity'; end if;
 if not exists(select 1 from public.grrr_roads where segment_id=p->>'segment_id' and active) then return 'unknown_road'; end if;
 if (p->>'observed_on')::date > (now() at time zone 'America/Chicago')::date then return 'invalid_date'; end if;
 if (p ? 'update_for')<>(p ? 'update_kind') then return 'invalid_update'; end if;
 if p ? 'update_for' and (
  p->>'update_kind' is null or p->>'update_kind' not in ('update','duplicate','photo','resolved')
  or not exists(select 1 from public.grrr_published where id::text=p->>'update_for')
 ) then return 'invalid_update'; end if;
 insert into public.grrr_pending(update_for,update_kind,segment_id,observed_on,category,condition,position,description,activity,severity,fingerprint,flags)
 values((p->>'update_for')::uuid,p->>'update_kind',p->>'segment_id',(p->>'observed_on')::date,p->>'category',p->>'condition',p->>'position',p->>'description',p->>'activity',p->>'severity',p->>'fingerprint',array(select jsonb_array_elements_text(p->'flags')))
 on conflict(fingerprint) do nothing returning * into submitted;
 if not found then return 'duplicate'; end if;
 update public.grrr_intake_control set daily_count=daily_count+1 where singleton;
 -- The intake singleton lock also serializes duplicate and daily counters.
 -- Only the just-inserted row from public intake is eligible. Pilot imports,
 -- existing submissions, edits and photo approvals never invoke this path.
 if c.auto_review_enabled then
  begin
   if submitted.update_for is not null or submitted.update_kind is not null then outcome_code:='linked';
   elsif cardinality(submitted.flags)<>0 or submitted.review_draft is not null then outcome_code:='flags';
   elsif submitted.observed_on < (now() at time zone 'America/Chicago')::date-6 then outcome_code:='date';
   elsif submitted.activity<>'other' or submitted.severity<>'unknown' then outcome_code:='text';
   else
    safe_text:=public.grrr_review_phrase(submitted.category,submitted.condition,submitted.description);
    if safe_text is null then outcome_code:='text';
    else
     safe_position:=public.grrr_review_position(submitted.segment_id,submitted.position);
     if safe_position is null then outcome_code:='location';
     elsif exists(select 1 from public.grrr_pending s where s.id<>submitted.id and s.status='pending'
            and s.segment_id=submitted.segment_id and s.category=submitted.category and s.observed_on=submitted.observed_on)
        or exists(select 1 from public.grrr_published r where r.segment_id=submitted.segment_id
            and r.category=submitted.category and r.observed_on=submitted.observed_on)
        or exists(select 1 from public.grrr_photo_evidence e where e.sha256=p->>'_review_photo_sha')
     then outcome_code:='duplicate';
     else
      select count(*) into auto_count from public.grrr_review_log l where l.outcome='published'
       and l.reviewed_at >= (day::timestamp at time zone 'UTC');
      if auto_count>=10 then outcome_code:='limited';
      else
       insert into public.grrr_published(id,segment_id,observed_on,category,condition,position,description,
         activity,severity,evidence_status,source,has_approved_photo)
        values(submitted.id,submitted.segment_id,submitted.observed_on,submitted.category,submitted.condition,
         safe_position,safe_text,submitted.activity,submitted.severity,'reported',
         'Anonymous community observation · automated review',false);
       update public.grrr_pending set status='published',decided_at=now(),edit_version=gen_random_uuid()
        where id=submitted.id and status='pending';
       if not found then raise exception 'Unavailable intake'; end if;
       outcome_code:='published';
      end if;
     end if;
    end if;
   end if;
   -- The first publication of the day and every fifth after it are marked for a spot check.
   insert into public.grrr_review_log(submission_id,outcome,audit_sample)
    values(submitted.id,outcome_code,outcome_code='published' and mod(coalesce(auto_count,0),5)=0);
  exception when others then
   -- The subtransaction rolls back all publication changes together. A broken
   -- log must not drop the original submission or lead to unlogged release.
   begin
    insert into public.grrr_review_log(submission_id,outcome) values(submitted.id,'error');
   exception when others then null;
   end;
  end;
 end if;
 return 'queued';
end; $function$;

CREATE OR REPLACE FUNCTION public.grrr_enqueue_photo(p jsonb, p_bytes integer, p_sha text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare result text; sid uuid; photo uuid; allowed boolean;
begin
 select enabled and photo_enabled into allowed from public.grrr_intake_control where singleton for update;
 if allowed is distinct from true then return jsonb_build_object('status','photo_upload_closed');end if;
 if p_bytes is null or p_bytes not between 1 and 512000 or p_sha is null or p_sha !~ '^[0-9a-f]{64}$' then return jsonb_build_object('status','invalid_photo');end if;
 -- The digest comes from the normalized upload, never from user-supplied fields.
 result:=public.grrr_enqueue(p||jsonb_build_object('_review_photo_sha',p_sha));
 if result<>'queued' then return jsonb_build_object('status',result);end if;
 select id into strict sid from public.grrr_pending where fingerprint=p->>'fingerprint';
 insert into public.grrr_photo_evidence(submission_id,kind,object_key,byte_count,sha256,state,expires_at)
 values(sid,'compressed',sid::text||'/compressed.jpg',p_bytes,p_sha,'reserved',now()+interval '1 hour') returning id into photo;
 return jsonb_build_object('status','queued','photo_id',photo,'object_key',sid::text||'/compressed.jpg');
end $function$;

-- Show the decision reason only to authenticated, enabled moderators.
CREATE OR REPLACE FUNCTION public.grrr_edit_list(p_actor uuid, p_status text, p_before uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare cursor_date timestamptz; page jsonb;
begin
 if not exists(select 1 from public.grrr_moderators where user_id=p_actor and enabled) then return '{"error":"forbidden"}'; end if;
 if p_status is null or p_status not in ('pending','published') then return '{"error":"invalid"}'; end if;
 if p_before is not null then
  select case when p_status='pending' then received_at else decided_at end into cursor_date from public.grrr_pending where id=p_before;
  if cursor_date is null then return '{"error":"stale"}'; end if;
 end if;
 select coalesce(jsonb_agg(public.grrr_edit_record(s.id) ||
    jsonb_build_object('auto_review',l.outcome,'audit_sample',coalesce(l.audit_sample,false)) ||
    case when s.update_for is not null then jsonb_build_object('update_for',s.update_for,'update_kind',s.update_kind,
     'target',public.grrr_edit_record(s.update_for)) else '{}'::jsonb end order by s.sort_time desc,s.id desc),'[]'::jsonb)
 into page from (
   select id,update_for,update_kind,case when p_status='pending' then received_at else decided_at end sort_time
   from public.grrr_pending where status=p_status and
    (p_before is null or (case when p_status='pending' then received_at else decided_at end,id)<(cursor_date,p_before))
   order by sort_time desc,id desc limit 26) s left join public.grrr_review_log l on l.submission_id=s.id;
 return jsonb_build_object('records',case when jsonb_array_length(page)>25 then page-25 else page end,
  'next',case when jsonb_array_length(page)>25 then page->24->>'id' end);
end $function$;

revoke all on function public.grrr_review_position(text,text),public.grrr_review_phrase(text,text,text),
 public.grrr_edit_list(uuid,text,uuid),public.grrr_enqueue(jsonb),public.grrr_enqueue_photo(jsonb,integer,text)
 from public,anon,authenticated;
grant execute on function public.grrr_review_position(text,text),public.grrr_review_phrase(text,text,text),
 public.grrr_edit_list(uuid,text,uuid),public.grrr_enqueue(jsonb),public.grrr_enqueue_photo(jsonb,integer,text)
 to service_role;
