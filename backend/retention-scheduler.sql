-- GRRR only. Dedicated scheduler capability, never return the secret.
create table public.grrr_maintenance_control (
 singleton boolean primary key default true check(singleton),
 purge_token_hash bytea not null,
 enabled boolean not null default false,
 last_run_at timestamptz,
 last_deleted integer,
 last_failed integer
);
alter table public.grrr_maintenance_control enable row level security;
revoke all on public.grrr_maintenance_control from public,anon,authenticated;
grant select,update on public.grrr_maintenance_control to service_role;
alter table public.grrr_photo_evidence add column purge_lease_until timestamptz;
do $$
declare token text:=encode(extensions.gen_random_bytes(32),'hex');
begin
 if exists(select 1 from vault.secrets where name='grrr_purge_token_v1') then raise exception 'GRRR purge vault secret already exists'; end if;
 perform vault.create_secret(token,'grrr_purge_token_v1','Dedicated GRRR scheduled retention capability');
 insert into public.grrr_maintenance_control(singleton,purge_token_hash) values(true,extensions.digest(token,'sha256'));
end $$;
create function public.grrr_scheduled_purge_claim(p_token text)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
 if p_token is null or p_token !~ '^[0-9a-f]{64}$' or not exists(select 1 from public.grrr_maintenance_control where singleton and enabled and purge_token_hash=extensions.digest(p_token,'sha256')) then return null;end if;
 return coalesce((with picked as (select id from public.grrr_photo_evidence where expires_at<=now() and state in ('reserved','pending','approved','rejected','deleting') and (purge_lease_until is null or purge_lease_until<=now()) order by expires_at,id limit 5 for update skip locked), claimed as (update public.grrr_photo_evidence e set state='deleting',purge_lease_until=now()+interval '15 minutes' from picked where e.id=picked.id returning e.id,e.object_key) select jsonb_agg(to_jsonb(claimed)) from claimed),'[]'::jsonb);
end $$;
create or replace function public.grrr_photo_purge_claim(p_actor uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from public.grrr_moderators where user_id=p_actor and enabled) then return null;end if;
 return coalesce((with picked as (select id from public.grrr_photo_evidence where expires_at<=now() and state in ('reserved','pending','approved','rejected','deleting') and (purge_lease_until is null or purge_lease_until<=now()) order by expires_at,id limit 5 for update skip locked), claimed as (update public.grrr_photo_evidence e set state='deleting',purge_lease_until=now()+interval '15 minutes' from picked where e.id=picked.id returning e.id,e.object_key) select jsonb_agg(to_jsonb(claimed)) from claimed),'[]'::jsonb);
end $$;
create or replace function public.grrr_photo_purge_complete(p_id uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 update public.grrr_photo_evidence e set state='deleted',purge_lease_until=null where e.id=p_id and e.state='deleting' and e.expires_at<=now() and not exists(select 1 from storage.objects o where o.bucket_id='grrr-evidence' and o.name=e.object_key);
 return found;
end $$;
create function public.grrr_scheduled_purge_record(p_token text,p_deleted integer,p_failed integer)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if p_token is null or p_token !~ '^[0-9a-f]{64}$' or p_deleted not between 0 and 5 or p_failed not between 0 and 5 or p_deleted+p_failed>5 then return false;end if;
 update public.grrr_maintenance_control set last_run_at=now(),last_deleted=p_deleted,last_failed=p_failed where singleton and enabled and purge_token_hash=extensions.digest(p_token,'sha256');
 return found;
end $$;
revoke all on function public.grrr_scheduled_purge_claim(text),public.grrr_scheduled_purge_record(text,integer,integer),public.grrr_photo_purge_claim(uuid),public.grrr_photo_purge_complete(uuid) from public,anon,authenticated;
grant execute on function public.grrr_scheduled_purge_claim(text),public.grrr_scheduled_purge_record(text,integer,integer),public.grrr_photo_purge_claim(uuid),public.grrr_photo_purge_complete(uuid) to service_role;
