-- Original submissions stay intact. Only approved display data reach the registry.
alter table public.grrr_published add column corrected_at timestamptz;
alter table public.grrr_pending
 add column edit_version uuid not null default gen_random_uuid(),
 add column review_draft jsonb,
 add column edited_at timestamptz,
 add column update_for uuid references public.grrr_published(id),
 add column update_kind text,
 add constraint grrr_update_pair check ((update_for is null and update_kind is null)
   or (update_for is not null and update_kind is not null and update_kind in ('update','duplicate','photo','resolved'))),
 drop constraint grrr_pending_status_check,
 add constraint grrr_pending_status_check check(status in ('pending','published','rejected','merged'));
create index grrr_update_target on public.grrr_pending(update_for) where update_for is not null;

create table public.grrr_observation_revisions(
 id uuid primary key default gen_random_uuid(),
 submission_id uuid not null references public.grrr_pending(id),
 actor uuid not null,
 changed_at timestamptz not null default clock_timestamp(),
 event text not null,
 reason text not null check(length(trim(reason)) between 1 and 300),
 previous jsonb,
 replacement jsonb
);
create index grrr_revision_parent on public.grrr_observation_revisions(submission_id,changed_at);
alter table public.grrr_observation_revisions enable row level security;
revoke all on public.grrr_observation_revisions from public,anon,authenticated,service_role;
grant select,insert on public.grrr_observation_revisions to service_role;

-- Separate immutable storage paths for each candidate; original paths remain valid
-- when a pending photo follows a duplicate into its canonical observation.
alter table public.grrr_photo_evidence
 drop constraint grrr_photo_evidence_submission_id_kind_key,
 drop constraint grrr_photo_evidence_check2,
 add column uploaded_by uuid,
 add column retired_at timestamptz,
 add column transferred_from uuid references public.grrr_pending(id),
 add constraint grrr_evidence_object_owner check (
   object_key=coalesce(transferred_from,submission_id)::text||'/'||kind||'.jpg'
   or (kind='compressed' and uploaded_by is not null and object_key=id::text||'/compressed.jpg'));
create unique index grrr_single_original on public.grrr_photo_evidence(submission_id) where kind='original';
create unique index grrr_live_photo on public.grrr_photo_evidence(submission_id)
 where kind='compressed' and state='approved' and expires_at is null and retired_at is null;
create unique index grrr_waiting_photo on public.grrr_photo_evidence(submission_id)
 where kind='compressed' and state='pending';
create index grrr_evidence_source on public.grrr_photo_evidence(transferred_from) where transferred_from is not null;
create index grrr_evidence_uploads on public.grrr_photo_evidence(uploaded_by,created_at) where uploaded_by is not null;
create index grrr_evidence_parent on public.grrr_photo_evidence(submission_id);

-- Project only editable fields. A published report must never fall back to the raw text.
create function public.grrr_edit_fields(p jsonb) returns jsonb
language sql immutable security invoker set search_path='' as $$
 select jsonb_build_object('segment_id',p->'segment_id','observed_on',p->'observed_on',
 'category',p->'category','condition',p->'condition','activity',p->'activity',
 'severity',p->'severity','position',p->'position','description',p->'description')
$$;

create function public.grrr_edit_record(p_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
 select f.fields || jsonb_build_object(
   'id',s.id,'version',s.edit_version,'status',s.status,'edited_at',s.edited_at,'has_draft',s.review_draft is not null,
   'road_name',r.road_name,'flags',case when s.status='pending' then s.flags else '{}'::text[] end,
   'has_approved_photo',coalesce(v.has_approved_photo,false),
   'has_pending_photo',exists(select 1 from public.grrr_photo_evidence e where e.submission_id=s.id
     and e.kind='compressed' and e.state='pending' and e.expires_at>now()))
 from public.grrr_pending s left join public.grrr_published v on v.id=s.id
 cross join lateral (select case when s.status='published' then public.grrr_edit_fields(to_jsonb(v))
                  else coalesce(s.review_draft,public.grrr_edit_fields(to_jsonb(s))) end as fields) f
 join public.grrr_roads r on r.segment_id=f.fields->>'segment_id'
 where s.id=p_id and s.status in ('published','pending')
$$;

create function public.grrr_edit_list(p_actor uuid,p_status text,p_before uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare cursor_date timestamptz; page jsonb;
begin
 if not exists(select 1 from public.grrr_moderators where user_id=p_actor and enabled) then return '{"error":"forbidden"}'; end if;
 if p_status is null or p_status not in ('pending','published') then return '{"error":"invalid"}'; end if;
 if p_before is not null then
  select case when p_status='pending' then received_at else decided_at end into cursor_date from public.grrr_pending where id=p_before;
  if cursor_date is null then return '{"error":"stale"}'; end if;
 end if;
 select coalesce(jsonb_agg(public.grrr_edit_record(s.id) ||
    case when s.update_for is not null then jsonb_build_object('update_for',s.update_for,'update_kind',s.update_kind,
     'target',public.grrr_edit_record(s.update_for)) else '{}'::jsonb end order by s.sort_time desc,s.id desc),'[]'::jsonb)
 into page from (
   select id,update_for,update_kind,case when p_status='pending' then received_at else decided_at end sort_time
   from public.grrr_pending where status=p_status and
    (p_before is null or (case when p_status='pending' then received_at else decided_at end,id)<(cursor_date,p_before))
   order by sort_time desc,id desc limit 26) s;
 return jsonb_build_object('records',case when jsonb_array_length(page)>25 then page-25 else page end,
  'next',case when jsonb_array_length(page)>25 then page->24->>'id' end);
end $$;

create function public.grrr_edit_check(p_actor uuid,p_id uuid,p_version uuid,p_status text) returns jsonb
language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from public.grrr_moderators where user_id=p_actor and enabled) then return '{"error":"forbidden"}'; end if;
 perform 1 from public.grrr_pending where id=p_id and status=p_status and status in ('pending','published')
   and edit_version=p_version for update;
 if not found then return '{"error":"stale"}'; end if;
 return '{"status":"ok"}';
end $$;

create function public.grrr_edit_validate(p jsonb) returns text
language plpgsql security invoker set search_path='' as $$
declare d date;
begin
 if jsonb_typeof(p) is distinct from 'object' or public.grrr_edit_fields(p) is distinct from p then return 'invalid'; end if;
 if exists(select 1 from jsonb_each(p) where jsonb_typeof(value)<>'string') then return 'invalid'; end if;
 if length(trim(p->>'position')) not between 1 and 180 or length(p->>'position')>180 or length(p->>'description')>1500
   or (p->>'activity'='other' and length(trim(p->>'description'))=0)
   or p->>'observed_on' !~ '^\d{4}-\d{2}-\d{2}$'
   or p->>'severity' not in ('minor','moderate','severe','unknown') or p->>'condition' not in ('unknown','good','fair','poor')
   or not coalesce(('{"maintenance":["grading","gravel placement","mowing","ditch cleaning","culvert work","other"],
    "surface":["smooth","washboarding","rutting","potholes","loose aggregate","aggregate loss","other"],
    "drainage":["standing water","erosion","blocked culvert","clear drainage","other"],
    "safety":["sign condition","visibility","road obstruction","other"],
    "traffic":["heavy hauling","construction traffic","ordinary traffic","other"],
    "improvement":["reconstruction","resurfacing","drainage improvement","other"],"other":["other"]}'::jsonb
    ->(p->>'category')) ? (p->>'activity'),false) then return 'invalid'; end if;
 d:=(p->>'observed_on')::date;
 if d not between date '1900-01-01' and (now() at time zone 'America/Chicago')::date then return 'invalid'; end if;
 if not exists(select 1 from public.grrr_roads where segment_id=p->>'segment_id' and active) then return 'unknown_road'; end if;
 return null;
exception when datetime_field_overflow or invalid_datetime_format then return 'invalid';
end $$;

create function public.grrr_edit_save(p_actor uuid,p_id uuid,p_version uuid,p_status text,p_mode text,p_reason text,p_reviewed boolean,p_fields jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare checked jsonb; issue text; previous_fields jsonb; result text; linked uuid;
begin
 checked:=public.grrr_edit_check(p_actor,p_id,p_version,p_status);
 if checked ? 'error' then return checked; end if;
 if p_mode is null or p_reason is null or length(trim(p_reason)) not between 1 and 300
   or (p_status='pending' and p_mode not in ('draft','publish','reject'))
   or (p_status='published' and p_mode<>'correct')
   or (p_mode in ('publish','correct') and p_reviewed is not true) then return '{"error":"invalid"}'; end if;
 select update_for into linked from public.grrr_pending where id=p_id;
 if linked is not null and p_mode='publish' then return '{"error":"invalid"}'; end if;
 previous_fields:=public.grrr_edit_fields(public.grrr_edit_record(p_id));
 if p_mode<>'reject' then
  issue:=public.grrr_edit_validate(p_fields);
  if issue is not null then return jsonb_build_object('error',issue); end if;
 end if;
 if p_mode in ('publish','reject') then
  result:=public.grrr_decide(p_id,p_actor,case when p_mode='publish' then 'published' else 'rejected' end,
    trim(p_reason),p_fields->>'position',p_fields->>'description');
  if result not in ('published','rejected') then return '{"error":"stale"}'; end if;
 else result:=p_status; end if;
 if p_mode in ('publish','correct') then
  update public.grrr_published set corrected_at=case when p_mode='correct' then clock_timestamp() end,segment_id=p_fields->>'segment_id',observed_on=(p_fields->>'observed_on')::date,
    category=p_fields->>'category',condition=p_fields->>'condition',activity=p_fields->>'activity',
    severity=p_fields->>'severity',position=p_fields->>'position',description=p_fields->>'description' where id=p_id;
  if not found then raise exception 'Missing publication'; end if;
 end if;
 update public.grrr_pending set edit_version=gen_random_uuid(),edited_at=clock_timestamp(),
  review_draft=case when p_mode='draft' then p_fields end where id=p_id;
 insert into public.grrr_observation_revisions(submission_id,actor,event,reason,previous,replacement)
 values(p_id,p_actor,p_mode,trim(p_reason),previous_fields,case when p_mode<>'reject' then p_fields end);
 return jsonb_build_object('status',result);
end $$;

-- Older consoles cannot publish a stale draft or turn a suggestion into a separate pin.
create or replace function public.grrr_moderator_decide(p_actor uuid,p_id uuid,p_decision text,p_reason text,p_reviewed_position text,p_reviewed_description text)
returns text language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from public.grrr_moderators where user_id=p_actor and enabled) then return 'forbidden'; end if;
 perform 1 from public.grrr_pending where id=p_id and status='pending' and review_draft is null and update_for is null for update;
 if not found then return 'not_pending'; end if;
 return public.grrr_decide(p_id,p_actor,p_decision,p_reason,p_reviewed_position,p_reviewed_description);
end $$;

-- Allocate a new immutable path before the Storage write. Failed or abandoned
-- reservations remain tracked for the existing scheduled physical purge.
create function public.grrr_edit_reserve(p_actor uuid,p_id uuid,p_version uuid,p_status text,p_bytes integer,p_sha text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare checked jsonb; pid uuid:=gen_random_uuid(); path text:=pid::text||'/compressed.jpg'; budget integer;
begin
 checked:=public.grrr_edit_check(p_actor,p_id,p_version,p_status);
 if checked ? 'error' then return checked; end if;
 if p_bytes is null or p_bytes not between 1 and 512000 or p_sha is null or p_sha !~ '^[0-9a-f]{64}$' then return '{"error":"invalid"}'; end if;
 select daily_limit into budget from public.grrr_intake_control where singleton and photo_enabled for update;
 if not found then return '{"error":"photo_upload_closed"}'; end if;
 -- A separate per-moderator allowance never consumes a resident's submission.
 if (select count(*) from public.grrr_photo_evidence where uploaded_by=p_actor and created_at>now()-interval '24 hours')>=budget then
   return '{"error":"capacity"}'; end if;
 insert into public.grrr_photo_evidence(id,submission_id,kind,uploaded_by,object_key,byte_count,sha256,state,expires_at)
 values(pid,p_id,'compressed',p_actor,path,p_bytes,p_sha,'reserved',now()+interval '1 hour');
 return jsonb_build_object('status','reserved','photo_id',pid,'object_key',path);
end $$;

create function public.grrr_edit_finish(p_actor uuid,p_id uuid,p_version uuid,p_status text,p_photo uuid,p_uploaded boolean)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare checked jsonb; previous_id uuid; v uuid:=gen_random_uuid();
begin
 checked:=public.grrr_edit_check(p_actor,p_id,p_version,p_status);
 if checked ? 'error' then return checked; end if;
 perform 1 from public.grrr_photo_evidence where id=p_photo and submission_id=p_id and uploaded_by=p_actor
   and state='reserved' and expires_at>now() for update;
 if not found then return '{"error":"stale"}'; end if;
 if p_uploaded is not true then
   update public.grrr_photo_evidence set state='rejected',expires_at=least(expires_at,now()+interval '15 minutes') where id=p_photo;
   return '{"status":"cancelled"}';
 end if;
 if not exists(select 1 from public.grrr_intake_control where singleton and photo_enabled) then return '{"error":"photo_upload_closed"}'; end if;
 update public.grrr_photo_evidence set state='rejected',expires_at=least(expires_at,now()+interval '7 days'),
   reviewed_by=p_actor,reviewed_at=now(),review_reason='Replaced before approval'
   where submission_id=p_id and kind='compressed' and state='pending' returning id into previous_id;
 -- Do not allow a late public upload to displace a moderator replacement.
 update public.grrr_photo_evidence set state='rejected' where submission_id=p_id and kind='compressed' and state='reserved' and uploaded_by is null;
 update public.grrr_photo_evidence set state='pending',expires_at=now()+interval '30 days' where id=p_photo;
 update public.grrr_pending set edit_version=v where id=p_id;
 insert into public.grrr_observation_revisions(submission_id,actor,event,reason,previous,replacement)
 values(p_id,p_actor,'attach','Photo submitted for separate review',jsonb_build_object('photo',previous_id),jsonb_build_object('photo',p_photo));
 return jsonb_build_object('status','pending_review','version',v);
end $$;

-- A replaced approved image is retained privately, never served as current.
CREATE OR REPLACE FUNCTION public.grrr_photo_public_key(p_submission uuid)
 RETURNS text
 LANGUAGE sql
 SET search_path TO ''
AS $function$
 select e.object_key from public.grrr_photo_evidence e join public.grrr_published p on p.id=e.submission_id where e.submission_id=p_submission and e.kind='compressed' and e.state='approved' and e.expires_at is null and e.retired_at is null
$function$;
CREATE OR REPLACE FUNCTION public.grrr_sync_public_photo_flag()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare sid uuid;
begin
 sid:=case when tg_op='DELETE' then old.submission_id else new.submission_id end;
 update public.grrr_published p set has_approved_photo=exists(select 1 from public.grrr_photo_evidence e where e.submission_id=p.id and e.kind='compressed' and e.state='approved' and e.expires_at is null and e.retired_at is null) where p.id=sid;
 return null;
end; $function$;

-- Lock the parent before the evidence row on every decision. Only explicitly
-- approved compressed files with no expiration are public, including during a swap.
create or replace function public.grrr_review_photo(p_actor uuid,p_id uuid,p_approve boolean,p_preserve boolean,p_reason text)
returns text language plpgsql security invoker set search_path='' as $$
declare photo public.grrr_photo_evidence%rowtype; parent_status text; sid uuid; old_id uuid;
begin
 if not exists(select 1 from public.grrr_moderators where user_id=p_actor and enabled) then return 'forbidden'; end if;
 if p_reason is null or length(trim(p_reason)) not between 1 and 300 or p_approve is null or p_preserve is null then return 'invalid'; end if;
 select submission_id into sid from public.grrr_photo_evidence where id=p_id;
 select status into parent_status from public.grrr_pending where id=sid for update;
 select * into photo from public.grrr_photo_evidence where id=p_id and submission_id=sid for update;
 if not found or photo.state<>'pending' or photo.expires_at<=now() or parent_status not in ('pending','published') then return 'not_pending'; end if;
 if p_approve and parent_status<>'published' then return 'parent_not_published'; end if;
 if p_preserve and (not p_approve or photo.kind<>'original') then return 'invalid'; end if;
 if p_approve and photo.kind='compressed' then
  update public.grrr_photo_evidence set retired_at=clock_timestamp()
    where submission_id=sid and kind='compressed' and state='approved' and expires_at is null and retired_at is null returning id into old_id;
  update public.grrr_published set corrected_at=clock_timestamp() where id=sid;
 end if;
 update public.grrr_photo_evidence set state=case when p_approve then 'approved' else 'rejected' end,
   expires_at=case when not p_approve then now()+interval '7 days' when photo.kind='compressed' or p_preserve then null else now()+interval '30 days' end,
   preserve_original=p_preserve,reviewed_by=p_actor,reviewed_at=now(),review_reason=trim(p_reason) where id=p_id;
 insert into public.grrr_observation_revisions(submission_id,actor,event,reason,previous,replacement)
 values(sid,p_actor,case when p_approve then 'approve_photo' else 'reject_photo' end,trim(p_reason),
    jsonb_build_object('retired',old_id),jsonb_build_object('photo',p_id));
 return case when p_approve then 'approved' else 'rejected' end;
end $$;

create or replace function public.grrr_photo_queue(p_actor uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from public.grrr_moderators where user_id=p_actor and enabled) then return null; end if;
 return coalesce((select jsonb_agg(to_jsonb(q) order by q.created_at,q.id) from
 (select e.id,e.submission_id,e.kind,e.byte_count,e.created_at,e.expires_at,p.status as parent_status,
  f.r->>'segment_id' as segment_id,f.r->>'observed_on' as observed_on,f.r->>'road_name' as road_name,
  f.r->>'description' as description,(f.r->>'has_approved_photo')::boolean as has_approved_photo
  from public.grrr_photo_evidence e join public.grrr_pending p on p.id=e.submission_id
  cross join lateral (select public.grrr_edit_record(p.id) r) f
  where p.status in ('pending','published') and e.state='pending' and e.expires_at>now()
  order by e.created_at,e.id limit 50) q),'[]'::jsonb);
end $$;

-- Reuse the correction path and the moderator-verified fields. No second
-- public row is created. An incoming image stays private until photo review.
create function public.grrr_edit_merge(p_actor uuid,p_id uuid,p_version uuid,p_target_id uuid,p_target_version uuid,
  p_reason text,p_reviewed boolean,p_fields jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare checked jsonb; linked uuid; incoming uuid; proposal_kind text;
begin
 checked:=public.grrr_edit_check(p_actor,p_id,p_version,'pending');
 if checked ? 'error' then return checked; end if;
 select update_for,update_kind into linked,proposal_kind from public.grrr_pending where id=p_id;
 if p_target_id is null or p_id=p_target_id or (linked is not null and linked<>p_target_id)
    or p_reviewed is not true then return '{"error":"invalid"}'; end if;
 checked:=public.grrr_edit_check(p_actor,p_target_id,p_target_version,'published');
 if checked ? 'error' then return checked; end if;
 if exists(select 1 from public.grrr_photo_evidence where submission_id=p_id and state='reserved' and expires_at>now()
    and created_at>now()-interval '1 minute') then return '{"error":"busy"}'; end if;
 select id into incoming from public.grrr_photo_evidence where submission_id=p_id and kind='compressed'
    and state='pending' and expires_at>now() for update;
 if incoming is not null then
  if exists(select 1 from public.grrr_photo_evidence where submission_id=p_target_id and kind='compressed'
   and state='pending' and expires_at>now()) then return '{"error":"busy"}'; end if;
 end if;
 checked:=public.grrr_edit_save(p_actor,p_target_id,p_target_version,'published','correct',p_reason,true,p_fields);
 if checked ? 'error' then return checked; end if;
 if incoming is not null then
   update public.grrr_photo_evidence set state='rejected' where submission_id=p_target_id and kind='compressed'
    and state='pending' and expires_at<=now();
   update public.grrr_photo_evidence set transferred_from=p_id,submission_id=p_target_id where id=incoming;
 end if;
 update public.grrr_photo_evidence set state='rejected',expires_at=least(expires_at,now()+interval '7 days')
   where submission_id=p_id and state in ('pending','reserved');
 insert into public.grrr_observation_revisions(submission_id,actor,event,reason,previous,replacement)
 values(p_id,p_actor,'merge',trim(p_reason),public.grrr_edit_fields(public.grrr_edit_record(p_id)),
  jsonb_build_object('target_id',p_target_id,'photo',incoming));
 update public.grrr_pending set status='merged',decided_at=now(),edited_at=clock_timestamp(),review_draft=null,
   update_for=p_target_id,update_kind=coalesce(proposal_kind,'duplicate'),edit_version=gen_random_uuid() where id=p_id;
 return '{"status":"merged"}';
end $$;

-- Preserve the deployed rate limit, deduplication and active road checks.
CREATE OR REPLACE FUNCTION public.grrr_enqueue(p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare c public.grrr_intake_control%rowtype;
declare day date := (now() at time zone 'UTC')::date;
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
 on conflict(fingerprint) do nothing;
 if not found then return 'duplicate'; end if;
 update public.grrr_intake_control set daily_count=daily_count+1 where singleton;
 return 'queued';
end; $function$;

-- Public intake can finalize only its own path, never a moderator reservation.
create or replace function public.grrr_photo_finalize(p_id uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
declare sid uuid;
begin
 select submission_id into sid from public.grrr_photo_evidence where id=p_id and uploaded_by is null;
 perform 1 from public.grrr_pending where id=sid and status in ('pending','published') for update;
 if not found then return false; end if;
 if exists(select 1 from public.grrr_photo_evidence where submission_id=sid and kind='compressed' and state='pending') then return false; end if;
 update public.grrr_photo_evidence set state='pending',expires_at=now()+interval '30 days'
 where id=p_id and state='reserved' and expires_at>now() and uploaded_by is null;
 return found;
end $$;

-- Functions run with invoker privileges. Only the server can call these RPCs.
do $grants$
declare fn regprocedure;
begin
 for fn in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and
  proname in ('grrr_edit_fields','grrr_edit_record','grrr_edit_list','grrr_edit_validate','grrr_edit_check',
   'grrr_edit_save','grrr_edit_merge','grrr_edit_reserve','grrr_edit_finish','grrr_moderator_decide',
   'grrr_photo_finalize','grrr_enqueue','grrr_photo_queue','grrr_review_photo','grrr_photo_public_key','grrr_sync_public_photo_flag')
 loop
   execute format('revoke all on function %s from public,anon,authenticated',fn);
   execute format('grant execute on function %s to service_role',fn);
 end loop;
end $grants$;
