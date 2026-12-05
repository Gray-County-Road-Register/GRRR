-- GRRR only: database control is the authoritative runtime gate.
alter table public.grrr_intake_control add column photo_enabled boolean not null default false;
create function public.grrr_intake_state()
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('enabled',enabled,'photo_enabled',photo_enabled) from public.grrr_intake_control where singleton
$$;
revoke all on function public.grrr_intake_state() from public,anon,authenticated;
grant execute on function public.grrr_intake_state() to service_role;
create or replace function public.grrr_enqueue_photo(p jsonb,p_bytes integer,p_sha text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare result text; sid uuid; photo uuid; allowed boolean;
begin
 select enabled and photo_enabled into allowed from public.grrr_intake_control where singleton for update;
 if allowed is distinct from true then return jsonb_build_object('status','photo_upload_closed');end if;
 if p_bytes is null or p_bytes not between 1 and 512000 or p_sha is null or p_sha !~ '^[0-9a-f]{64}$' then return jsonb_build_object('status','invalid_photo');end if;
 result:=public.grrr_enqueue(p);
 if result<>'queued' then return jsonb_build_object('status',result);end if;
 select id into strict sid from public.grrr_pending where fingerprint=p->>'fingerprint';
 insert into public.grrr_photo_evidence(submission_id,kind,object_key,byte_count,sha256,state,expires_at)
 values(sid,'compressed',sid::text||'/compressed.jpg',p_bytes,p_sha,'reserved',now()+interval '1 hour') returning id into photo;
 return jsonb_build_object('status','queued','photo_id',photo,'object_key',sid::text||'/compressed.jpg');
end $$;
revoke all on function public.grrr_enqueue_photo(jsonb,integer,text) from public,anon,authenticated;
grant execute on function public.grrr_enqueue_photo(jsonb,integer,text) to service_role;
