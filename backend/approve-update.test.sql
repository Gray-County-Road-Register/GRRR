-- Disposable CI database only. Use the deployed invoker role and no Storage.
begin;
set local plpgsql.check_asserts=on;
do $bootstrap$
declare
 fn regprocedure:='public.grrr_approve_update(uuid,uuid,uuid,uuid,uuid,uuid,boolean,jsonb)'::regprocedure;
 actor uuid:=gen_random_uuid();
 disabled uuid:=gen_random_uuid();
begin
 if exists(select from public.grrr_pending) or exists(select from public.grrr_published)
    or exists(select from public.grrr_moderators) or exists(select from public.grrr_roads) then
  raise exception 'Requires an empty isolated registry';
 end if;
 assert not has_function_privilege('anon',fn,'EXECUTE');
 assert not has_function_privilege('authenticated',fn,'EXECUTE');
 assert has_function_privilege('service_role',fn,'EXECUTE');
 assert not (select prosecdef from pg_proc where oid=fn);
 insert into auth.users(id) values(actor),(disabled);
 insert into public.grrr_moderators(user_id,enabled) values(actor,true),(disabled,false);
 insert into public.grrr_roads(segment_id,road_name,active) values('ng911:701','Synthetic road',true);
 update public.grrr_intake_control set enabled=true,photo_enabled=true,auto_review_enabled=false where singleton;
end;
$bootstrap$;

-- Simulate a missing final write after the merge and retirement of the old photo.
create function public.grrr_test_skip_approval() returns trigger language plpgsql as $$
begin
 if new.state='approved' and current_setting('grrr_test.skip',true)='yes' then return null; end if;
 return new;
end $$;
create trigger grrr_test_skip_approval before update of state on public.grrr_photo_evidence
 for each row execute function public.grrr_test_skip_approval();

set local role service_role;
do $test$
declare
 actor uuid:=(select user_id from public.grrr_moderators where enabled);
 disabled uuid:=(select user_id from public.grrr_moderators where not enabled);
 original jsonb:='{"segment_id":"ng911:701","observed_on":"2023-07-04","category":"surface","activity":"other",
   "severity":"unknown","condition":"poor","position":"West approach","description":"Road damage."}';
 proposed jsonb:=original||'{"description":"Road repaired.","position":"East approach","condition":"good"}';
 stock jsonb:=proposed||'{"description":"Additional photo of the reported condition."}';
 link jsonb;
 target uuid; tv uuid; sid uuid; ver uuid;
 first_photo uuid; incoming uuid; waiting uuid;
 res jsonb; count_before bigint;
begin
 res:=public.grrr_enqueue_photo(original||jsonb_build_object('fingerprint',repeat('a',64)),410,repeat('b',64));
 first_photo:=(res->>'photo_id')::uuid;
 select submission_id into strict target from public.grrr_photo_evidence where id=first_photo;
 select edit_version into strict tv from public.grrr_pending where id=target;
 assert public.grrr_photo_finalize(first_photo);
 assert public.grrr_approve_update(actor,target,tv,gen_random_uuid(),tv,first_photo,true,original)->>'error'='invalid';
 assert public.grrr_edit_save(actor,target,tv,'pending','publish','Reviewed',true,original)->>'status'='published';
 assert public.grrr_review_photo(actor,first_photo,true,false,'Reviewed')='approved';
 select edit_version into strict tv from public.grrr_pending where id=target;

 link:=jsonb_build_object('update_for',target,'update_kind','photo');
 res:=public.grrr_enqueue_photo(stock||link||jsonb_build_object('fingerprint',repeat('c',64)),420,repeat('d',64));
 incoming:=(res->>'photo_id')::uuid;
 select submission_id into strict sid from public.grrr_photo_evidence where id=incoming;
 select edit_version into strict ver from public.grrr_pending where id=sid;
 assert public.grrr_approve_update(actor,sid,ver,target,tv,null,true,original)->>'error'='stale';
 assert public.grrr_photo_finalize(incoming);
 assert public.grrr_approve_update(disabled,sid,ver,target,tv,incoming,true,original)->>'error'='forbidden';
 assert public.grrr_approve_update(actor,sid,ver,target,tv,incoming,false,original)->>'error'='invalid';
 assert public.grrr_approve_update(actor,sid,ver,target,tv,incoming,null,original)->>'error'='invalid';
 assert public.grrr_approve_update(actor,sid,gen_random_uuid(),target,tv,incoming,true,original)->>'error'='stale';
 assert public.grrr_approve_update(actor,sid,ver,target,gen_random_uuid(),incoming,true,original)->>'error'='stale';
 assert public.grrr_approve_update(actor,sid,ver,gen_random_uuid(),tv,incoming,true,original)->>'error'='invalid';
 assert public.grrr_approve_update(actor,sid,ver,target,tv,null,true,original)->>'error'='stale';
 assert public.grrr_approve_update(actor,sid,ver,target,tv,first_photo,true,original)->>'error'='stale';
 assert public.grrr_approve_update(actor,sid,ver,target,tv,incoming,true,stock)->>'error'='invalid';

 -- A separate waiting image on the target cannot be silently replaced.
 res:=public.grrr_edit_reserve(actor,target,tv,'published',430,repeat('e',64));
 waiting:=(res->>'photo_id')::uuid;
 res:=public.grrr_edit_finish(actor,target,tv,'published',waiting,true);
 tv:=(res->>'version')::uuid;
 assert public.grrr_approve_update(actor,sid,ver,target,tv,incoming,true,original)->>'error'='busy';
 assert public.grrr_review_photo(actor,waiting,false,false,'Wrong road')='rejected';

 select count(*) into count_before from public.grrr_observation_revisions;
 perform set_config('grrr_test.skip','yes',true);
 res:=public.grrr_approve_update(actor,sid,ver,target,tv,incoming,true,original);
 perform set_config('grrr_test.skip','no',true);
 assert res->>'error'='stale',res::text;
 assert (select count(*)=count_before from public.grrr_observation_revisions);
 assert (select status='pending' and edit_version=ver from public.grrr_pending where id=sid);
 assert (select edit_version=tv from public.grrr_pending where id=target);
 assert (select submission_id=sid and state='pending' from public.grrr_photo_evidence where id=incoming);
 assert public.grrr_photo_public_key(target)=target::text||'/compressed.jpg';

 res:=public.grrr_approve_update(actor,sid,ver,target,tv,incoming,true,original);
 assert res='{"status":"approved"}'::jsonb,res::text;
 assert public.grrr_photo_public_key(target)=sid::text||'/compressed.jpg';
 assert (select transferred_from=sid and submission_id=target and state='approved' and reviewed_by=actor
         and expires_at is null and length(review_reason)>0 from public.grrr_photo_evidence where id=incoming);
 assert (select retired_at is not null from public.grrr_photo_evidence where id=first_photo);
 assert (select status='merged' from public.grrr_pending where id=sid);
 assert (select count(*)=1 from public.grrr_published);
 assert (select has_approved_photo and to_jsonb(v) @> original from public.grrr_published v where id=target);
 assert (select count(*)=count_before+3 from public.grrr_observation_revisions);
 assert public.grrr_approve_update(actor,sid,ver,target,tv,incoming,true,original)->>'error'='stale';

 -- A text update uses exactly the displayed fields. A duplicate keeps the
 -- published details, unless a moderator has saved an explicit revision.
 select edit_version into strict tv from public.grrr_pending where id=target;
 assert public.grrr_enqueue(proposed||link||jsonb_build_object('update_kind','resolved','fingerprint',repeat('f',64)))='queued';
 select id,edit_version into strict sid,ver from public.grrr_pending where status='pending';
 assert public.grrr_approve_update(actor,sid,ver,target,tv,null,true,original)->>'error'='invalid';
 assert public.grrr_approve_update(actor,sid,ver,target,tv,null,true,proposed)->>'status'='approved';
 assert (select to_jsonb(v) @> proposed from public.grrr_published v where id=target);

 select edit_version into strict tv from public.grrr_pending where id=target;
 assert public.grrr_enqueue(original||link||jsonb_build_object('update_kind','duplicate','fingerprint',repeat('1',64)))='queued';
 select id,edit_version into strict sid,ver from public.grrr_pending where status='pending';
 assert public.grrr_approve_update(actor,sid,ver,target,tv,null,true,original)->>'error'='invalid';
 assert public.grrr_approve_update(actor,sid,ver,target,tv,null,true,proposed)->>'status'='approved';

 select edit_version into strict tv from public.grrr_pending where id=target;
 assert public.grrr_enqueue(proposed||link||jsonb_build_object('update_kind','duplicate','fingerprint',repeat('2',64)))='queued';
 select id,edit_version into strict sid,ver from public.grrr_pending where status='pending';
 assert public.grrr_edit_save(actor,sid,ver,'pending','draft','Reviewed draft',false,original)->>'status'='pending';
 select edit_version into strict ver from public.grrr_pending where id=sid;
 assert public.grrr_approve_update(actor,sid,ver,target,tv,null,true,proposed)->>'error'='invalid';
 assert public.grrr_approve_update(actor,sid,ver,target,tv,null,true,original)->>'status'='approved';
 assert (select to_jsonb(v) @> original from public.grrr_published v where id=target);
 assert public.grrr_photo_public_key(target) is not null;
end;
$test$;
rollback;
