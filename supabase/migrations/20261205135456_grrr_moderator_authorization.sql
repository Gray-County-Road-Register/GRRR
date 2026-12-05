create table public.grrr_moderators (
 user_id uuid primary key references auth.users(id) on delete cascade,
 enabled boolean not null default false,
 added_at timestamptz not null default now()
);
alter table public.grrr_moderators enable row level security;
revoke all on public.grrr_moderators from public, anon, authenticated;
grant select on public.grrr_moderators to service_role;

-- The edge gateway derives p_actor from Auth, never from request JSON.
create function public.grrr_moderator_queue(p_actor uuid, p_before timestamptz default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from public.grrr_moderators where user_id=p_actor and enabled) then return null; end if;
 return (select coalesce(jsonb_agg(to_jsonb(q) order by q.received_at desc,q.id desc),'[]'::jsonb)
 from (select id,received_at,segment_id,observed_on,category,condition,position,description,activity,severity,flags
 from public.grrr_pending where status='pending' and (p_before is null or received_at<p_before) order by received_at desc,id desc limit 50) q);
end; $$;
revoke all on function public.grrr_moderator_queue(uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.grrr_moderator_queue(uuid,timestamptz) to service_role;

create function public.grrr_moderator_decide(p_actor uuid,p_id uuid,p_decision text,p_reason text,p_reviewed_position text,p_reviewed_description text)
returns text language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from public.grrr_moderators where user_id=p_actor and enabled) then return 'forbidden'; end if;
 return public.grrr_decide(p_id,p_actor,p_decision,p_reason,p_reviewed_position,p_reviewed_description);
end; $$;
revoke all on function public.grrr_moderator_decide(uuid,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.grrr_moderator_decide(uuid,uuid,text,text,text,text) to service_role;

create index grrr_pending_queue_idx on public.grrr_pending(received_at desc,id desc) where status='pending';
