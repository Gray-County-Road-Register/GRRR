alter table public.grrr_maintenance_control add column token_expires_at timestamptz, add column token_claimed boolean not null default false, add column token_recorded boolean not null default false, add column last_request_id bigint;
create schema if not exists grrr_private;
revoke all on schema grrr_private from public,anon,authenticated,service_role;
create function grrr_private.queue_retention()
returns bigint language plpgsql security invoker set search_path='' as $$
declare token text:=encode(extensions.gen_random_bytes(32),'hex'); request_id bigint;
begin
 update public.grrr_maintenance_control set purge_token_hash=extensions.digest(token,'sha256'),token_expires_at=now()+interval '5 minutes',token_claimed=false,token_recorded=false where singleton and enabled and (token_expires_at is null or token_expires_at<=now() or token_recorded);
 if not found then return null;end if;
 select net.http_post(url:='https://loocovbqmvypvsjzdflu.supabase.co/functions/v1/grrr-retention',headers:=jsonb_build_object('Content-Type','application/json','x-grrr-maintenance-token',token),body:='{}'::jsonb,timeout_milliseconds:=90000) into request_id;
 update public.grrr_maintenance_control set last_request_id=request_id where singleton;
 return request_id;
end $$;
revoke all on function grrr_private.queue_retention() from public,anon,authenticated,service_role;
create or replace function public.grrr_scheduled_purge_claim(p_token text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
 if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return null;end if;
 update public.grrr_maintenance_control set token_claimed=true where singleton and enabled and token_expires_at>now() and not token_claimed and purge_token_hash=extensions.digest(p_token,'sha256');
 if not found then return null;end if;
 with picked as (select id from public.grrr_photo_evidence where expires_at<=now() and state in ('reserved','pending','approved','rejected','deleting') and (purge_lease_until is null or purge_lease_until<=now()) order by expires_at,id limit 5 for update skip locked), claimed as (update public.grrr_photo_evidence e set state='deleting',purge_lease_until=now()+interval '15 minutes' from picked where e.id=picked.id returning e.id,e.object_key) select coalesce(jsonb_agg(to_jsonb(claimed)),'[]'::jsonb) into result from claimed;
 return result;
end $$;
create or replace function public.grrr_scheduled_purge_record(p_token text,p_deleted integer,p_failed integer)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if p_token is null or p_token !~ '^[0-9a-f]{64}$' or p_deleted not between 0 and 5 or p_failed not between 0 and 5 or p_deleted+p_failed>5 then return false;end if;
 update public.grrr_maintenance_control set last_run_at=now(),last_deleted=p_deleted,last_failed=p_failed,token_recorded=true,purge_token_hash=extensions.digest(encode(extensions.gen_random_bytes(32),'hex'),'sha256') where singleton and enabled and token_expires_at>now() and token_claimed and not token_recorded and purge_token_hash=extensions.digest(p_token,'sha256');
 return found;
end $$;
-- Invalidate the initial reusable capability; no credential is returned.
update public.grrr_maintenance_control set purge_token_hash=extensions.digest(encode(extensions.gen_random_bytes(32),'hex'),'sha256'),token_expires_at=null,token_claimed=false,token_recorded=false where singleton;
