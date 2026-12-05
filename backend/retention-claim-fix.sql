create or replace function public.grrr_scheduled_purge_claim(p_token text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
 if p_token is null or p_token !~ '^[0-9a-f]{64}$' or not exists(select 1 from public.grrr_maintenance_control where singleton and enabled and purge_token_hash=extensions.digest(p_token,'sha256')) then return null;end if;
 with picked as (select id from public.grrr_photo_evidence where expires_at<=now() and state in ('reserved','pending','approved','rejected','deleting') and (purge_lease_until is null or purge_lease_until<=now()) order by expires_at,id limit 5 for update skip locked), claimed as (update public.grrr_photo_evidence e set state='deleting',purge_lease_until=now()+interval '15 minutes' from picked where e.id=picked.id returning e.id,e.object_key) select coalesce(jsonb_agg(to_jsonb(claimed)),'[]'::jsonb) into result from claimed;
 return result;
end $$;
create or replace function public.grrr_photo_purge_claim(p_actor uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
 if not exists(select 1 from public.grrr_moderators where user_id=p_actor and enabled) then return null;end if;
 with picked as (select id from public.grrr_photo_evidence where expires_at<=now() and state in ('reserved','pending','approved','rejected','deleting') and (purge_lease_until is null or purge_lease_until<=now()) order by expires_at,id limit 5 for update skip locked), claimed as (update public.grrr_photo_evidence e set state='deleting',purge_lease_until=now()+interval '15 minutes' from picked where e.id=picked.id returning e.id,e.object_key) select coalesce(jsonb_agg(to_jsonb(claimed)),'[]'::jsonb) into result from claimed;
 return result;
end $$;
