-- GRRR text-only intake baseline. Apply ONLY to a dedicated GRRR database.
-- Review and execute transaction in staging before production. Default: paused.
begin;
create table public.grrr_roads (
  segment_id text primary key check (length(segment_id) between 1 and 150),
  road_name text not null,
  active boolean not null default false
);
create table public.grrr_intake_control (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  daily_limit integer not null default 100 check (daily_limit between 1 and 10000),
  daily_date date not null default (now() at time zone 'UTC')::date,
  daily_count integer not null default 0 check (daily_count >= 0)
);
insert into public.grrr_intake_control(singleton) values(true);
create table public.grrr_pending (
  id uuid primary key default gen_random_uuid(),
  received_at timestamptz not null default now(),
  segment_id text not null references public.grrr_roads(segment_id),
  observed_on date not null,
  category text not null check (category in ('maintenance','surface','drainage','safety','traffic','improvement','other')),
  condition text not null check (condition in ('good','fair','poor','unknown')),
  position text not null check (length(position) between 1 and 180),
  description text not null check (length(description) <= 1500),
  activity text not null check(length(activity) between 1 and 80),
  severity text not null check(severity in ('minor','moderate','severe','unknown')),
  fingerprint text not null unique check (fingerprint ~ '^[0-9a-f]{64}$'),
  flags text[] not null default '{}',
  status text not null default 'pending' check(status in ('pending','published','rejected')),
  decided_at timestamptz
);
create table public.grrr_published (
  id uuid primary key,
  segment_id text not null references public.grrr_roads(segment_id),
  observed_on date not null,
  published_on timestamptz not null default now(),
  category text not null,
  condition text not null,
  position text not null,
  description text not null,
  activity text not null,
  severity text not null,
  evidence_status text not null default 'reported' check(evidence_status in ('reported','corroborated','official')),
  source text not null default 'Anonymous community observation',
  supersedes uuid references public.grrr_published(id)
);
create table public.grrr_decisions (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null,
  decided_at timestamptz not null default now(),
  moderator_id uuid not null,
  decision text not null check(decision in ('published','rejected')),
  reason text not null check(length(reason) between 1 and 300)
);
alter table public.grrr_roads enable row level security;
alter table public.grrr_intake_control enable row level security;
alter table public.grrr_pending enable row level security;
alter table public.grrr_published enable row level security;
alter table public.grrr_decisions enable row level security;
revoke all on public.grrr_roads,public.grrr_intake_control,public.grrr_pending,public.grrr_published,public.grrr_decisions from public,anon,authenticated;
grant select on public.grrr_published to anon,authenticated;
create policy grrr_public_read on public.grrr_published for select to anon,authenticated using(true);
grant select,insert,update,delete on public.grrr_roads,public.grrr_intake_control,public.grrr_pending,public.grrr_published,public.grrr_decisions to service_role;
-- All admission writes serialized through the singleton row. No direct public inserts.
create function public.grrr_enqueue(p jsonb) returns text
language plpgsql security invoker set search_path = '' as $$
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
 insert into public.grrr_pending(segment_id,observed_on,category,condition,position,description,activity,severity,fingerprint,flags)
 values(p->>'segment_id',(p->>'observed_on')::date,p->>'category',p->>'condition',p->>'position',p->>'description',p->>'activity',p->>'severity',p->>'fingerprint',array(select jsonb_array_elements_text(p->'flags')))
 on conflict(fingerprint) do nothing;
 if not found then return 'duplicate'; end if;
 update public.grrr_intake_control set daily_count=daily_count+1 where singleton;
 return 'queued';
end; $$;
revoke all on function public.grrr_enqueue(jsonb) from public,anon,authenticated;
grant execute on function public.grrr_enqueue(jsonb) to service_role;
-- Internal moderator operation, server-only. moderator_id MUST come from verified moderator identity, not submitted JSON.
-- No UI or moderator identity binding is deployed yet. Do not expose this RPC through an anonymous function.
create function public.grrr_decide(p_id uuid,p_moderator uuid,p_decision text,p_reason text,p_reviewed_position text,p_reviewed_description text) returns text
language plpgsql security invoker set search_path = '' as $$
declare r public.grrr_pending%rowtype;
begin
 if p_moderator is null or p_decision is null or p_decision not in ('published','rejected') or p_reason is null or length(trim(p_reason)) not between 1 and 300 then return 'invalid'; end if;
 select * into r from public.grrr_pending where id=p_id for update;
 if not found or r.status <> 'pending' then return 'not_pending'; end if;
 if p_decision='published' then
   if p_reviewed_position is null or length(trim(p_reviewed_position)) not between 1 and 180 or p_reviewed_description is null or length(p_reviewed_description)>1500 then return 'invalid'; end if;
   insert into public.grrr_published(id,segment_id,observed_on,category,condition,position,description,activity,severity)
   values(r.id,r.segment_id,r.observed_on,r.category,r.condition,p_reviewed_position,p_reviewed_description,r.activity,r.severity);
 end if;
 update public.grrr_pending set status=p_decision,decided_at=now() where id=p_id;
 insert into public.grrr_decisions(submission_id,moderator_id,decision,reason) values(p_id,p_moderator,p_decision,p_reason);
 return p_decision;
end; $$;
revoke all on function public.grrr_decide(uuid,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.grrr_decide(uuid,uuid,text,text,text,text) to service_role;
commit;
