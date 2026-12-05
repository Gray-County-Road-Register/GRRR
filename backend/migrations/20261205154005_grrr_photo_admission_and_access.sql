-- Only trusted edge functions can admit or retrieve evidence.
create function public.grrr_enqueue_photo(p jsonb,p_bytes integer,p_sha text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result text; sid uuid; photo uuid;
begin
 if p_bytes is null or p_bytes not between 1 and 512000 or p_sha is null or p_sha !~ '^[0-9a-f]{64}$' then return jsonb_build_object('status','invalid_photo'); end if;
 result:=public.grrr_enqueue(p);
 if result<>'queued' then return jsonb_build_object('status',result); end if;
 select id into strict sid from public.grrr_pending where fingerprint=p->>'fingerprint';
 insert into public.grrr_photo_evidence(submission_id,kind,object_key,byte_count,sha256,state,expires_at)
 values(sid,'compressed',sid::text||'/compressed.jpg',p_bytes,p_sha,'reserved',now()+interval '1 hour') returning id into photo;
 return jsonb_build_object('status','queued','photo_id',photo,'object_key',sid::text||'/compressed.jpg');
end; $$;
create function public.grrr_photo_finalize(p_id uuid) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
 update public.grrr_photo_evidence set state='pending',expires_at=now()+interval '30 days' where id=p_id and state='reserved' and expires_at>now();
 return found;
end; $$;
create function public.grrr_photo_queue(p_actor uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from public.grrr_moderators where user_id=p_actor and enabled) then return null; end if;
 return coalesce((select jsonb_agg(to_jsonb(q)) from (select e.id,e.submission_id,e.kind,e.byte_count,e.created_at,e.expires_at,p.status as parent_status,p.segment_id,p.observed_on from public.grrr_photo_evidence e join public.grrr_pending p on p.id=e.submission_id where e.state='pending' and e.expires_at>now() order by e.created_at,e.id limit 50) q),'[]'::jsonb);
end; $$;
create function public.grrr_photo_moderator_key(p_actor uuid,p_id uuid) returns text
language sql security invoker set search_path='' as $$
 select e.object_key from public.grrr_photo_evidence e where e.id=p_id and e.state='pending' and e.expires_at>now() and exists(select 1 from public.grrr_moderators where user_id=p_actor and enabled)
$$;
create function public.grrr_photo_public_key(p_submission uuid) returns text
language sql security invoker set search_path='' as $$
 select e.object_key from public.grrr_photo_evidence e join public.grrr_published p on p.id=e.submission_id where e.submission_id=p_submission and e.kind='compressed' and e.state='approved' and e.expires_at is null
$$;
create function public.grrr_photo_purge_claim(p_actor uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
begin
 if not exists(select 1 from public.grrr_moderators where user_id=p_actor and enabled) then return null; end if;
 return coalesce((with picked as (select id from public.grrr_photo_evidence where expires_at<=now() and state in ('reserved','pending','approved','rejected','deleting') order by expires_at,id limit 20 for update skip locked), claimed as (update public.grrr_photo_evidence e set state='deleting' from picked where e.id=picked.id returning e.id,e.object_key) select jsonb_agg(to_jsonb(claimed)) from claimed),'[]'::jsonb);
end; $$;
create function public.grrr_photo_purge_complete(p_id uuid) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
 update public.grrr_photo_evidence set state='deleted' where id=p_id and state='deleting' and expires_at<=now();
 return found;
end; $$;
revoke all on function public.grrr_enqueue_photo(jsonb,integer,text),public.grrr_photo_finalize(uuid),public.grrr_photo_queue(uuid),public.grrr_photo_moderator_key(uuid,uuid),public.grrr_photo_public_key(uuid),public.grrr_photo_purge_claim(uuid),public.grrr_photo_purge_complete(uuid) from public,anon,authenticated;
grant execute on function public.grrr_enqueue_photo(jsonb,integer,text),public.grrr_photo_finalize(uuid),public.grrr_photo_queue(uuid),public.grrr_photo_moderator_key(uuid,uuid),public.grrr_photo_public_key(uuid),public.grrr_photo_purge_claim(uuid),public.grrr_photo_purge_complete(uuid) to service_role;
