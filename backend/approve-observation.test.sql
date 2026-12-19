-- Only run against an isolated test registry, with no external storage.
begin;
set local plpgsql.check_asserts=on;
do $bootstrap$
declare
 fn regprocedure:='public.grrr_approve_observation(uuid,uuid,uuid,uuid,boolean,jsonb)'::regprocedure;
 reviewer uuid:=gen_random_uuid();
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
 fn:='public.grrr_approve_first_photo(uuid,uuid,uuid,boolean,jsonb)'::regprocedure;
 assert not has_function_privilege('anon',fn,'EXECUTE');
 assert not has_function_privilege('authenticated',fn,'EXECUTE');
 assert has_function_privilege('service_role',fn,'EXECUTE');
 assert not (select prosecdef from pg_proc where oid=fn);
 insert into auth.users(id) values(reviewer),(disabled);
 insert into public.grrr_moderators(user_id,enabled) values(reviewer,true),(disabled,false);
 insert into public.grrr_roads(segment_id,road_name,active) values
   ('ng911:801','First test road',true),('ng911:802','Second test road',true);
 update public.grrr_intake_control set enabled=true,photo_enabled=true,auto_review_enabled=false where singleton;
end;
$bootstrap$;

-- Skip a final photo write even though the review routine returns 'approved'.
-- The outer function must detect this and undo every publication and audit row.
create function public.grrr_test_skip_new_photo() returns trigger language plpgsql as $$
begin
 if new.state='approved' and current_setting('grrr_test.skip_new',true)='yes' then return null; end if;
 return new;
end $$;
create trigger grrr_test_skip_new_photo before update of state on public.grrr_photo_evidence
 for each row execute function public.grrr_test_skip_new_photo();

set local role service_role;
do $test$
declare
 reviewer uuid:=(select user_id from public.grrr_moderators where enabled);
 disabled uuid:=(select user_id from public.grrr_moderators where not enabled);
 fields jsonb:='{"segment_id":"ng911:801","observed_on":"2023-07-04","category":"surface","activity":"other",
   "severity":"unknown","condition":"poor","position":"West approach","description":"Original private note."}';
 edited jsonb:=fields||'{"segment_id":"ng911:802","description":"Ruts across the shoulder.","position":"East approach"}';
 sid uuid; ver uuid; preview uuid; original uuid; other_id uuid; other_photo uuid; other_ver uuid;
 reserved uuid; replacement uuid; newer uuid;
 res jsonb; snapshot jsonb;
begin
 res:=public.grrr_enqueue_photo(fields||jsonb_build_object('fingerprint',repeat('a',64)),401,repeat('b',64));
 preview:=(res->>'photo_id')::uuid;
 select submission_id into strict sid from public.grrr_photo_evidence where id=preview;
 select edit_version into strict ver from public.grrr_pending where id=sid;
 assert public.grrr_approve_observation(reviewer,sid,ver,preview,true,fields)->>'error'='stale';
 assert public.grrr_photo_finalize(preview);

 res:=public.grrr_enqueue_photo(fields||jsonb_build_object('fingerprint',repeat('c',64)),402,repeat('d',64));
 other_photo:=(res->>'photo_id')::uuid;
 select submission_id into strict other_id from public.grrr_photo_evidence where id=other_photo;
 select edit_version into strict other_ver from public.grrr_pending where id=other_id;
 assert public.grrr_photo_finalize(other_photo);
 insert into public.grrr_photo_evidence(submission_id,kind,object_key,byte_count,sha256,state)
  values(sid,'original',sid::text||'/original.jpg',4001,repeat('e',64),'pending') returning id into original;

 assert public.grrr_approve_observation(disabled,sid,ver,preview,true,fields)->>'error'='forbidden';
 assert public.grrr_approve_observation(null,sid,ver,preview,true,fields)->>'error'='forbidden';
 assert public.grrr_approve_observation(reviewer,sid,ver,preview,false,fields)->>'error'='invalid';
 assert public.grrr_approve_observation(reviewer,sid,ver,preview,null,fields)->>'error'='invalid';
 assert public.grrr_approve_observation(reviewer,sid,ver,preview,true,fields-'position')->>'error'='invalid';
 assert public.grrr_approve_observation(reviewer,sid,ver,preview,true,fields||'{"segment_id":"inactive"}')->>'error'='unknown_road';
 assert public.grrr_approve_observation(reviewer,sid,gen_random_uuid(),preview,true,fields)->>'error'='stale';
 assert public.grrr_approve_observation(reviewer,sid,ver,null,true,fields)->>'error'='stale';
 assert public.grrr_approve_observation(reviewer,sid,ver,original,true,fields)->>'error'='stale';
 assert public.grrr_approve_observation(reviewer,sid,ver,other_photo,true,fields)->>'error'='stale';
 update public.grrr_photo_evidence set expires_at=now()-interval '1 minute' where id=preview;
 assert public.grrr_approve_observation(reviewer,sid,ver,preview,true,fields)->>'error'='stale';
 update public.grrr_photo_evidence set expires_at=now()+interval '1 day' where id=preview;

 perform set_config('grrr_test.skip_new','yes',true);
 res:=public.grrr_approve_observation(reviewer,sid,ver,preview,true,edited);
 perform set_config('grrr_test.skip_new','no',true);
 assert res->>'error'='stale',res::text;
 assert not exists(select from public.grrr_published);
 assert not exists(select from public.grrr_decisions);
 assert not exists(select from public.grrr_observation_revisions);
 assert (select status='pending' and edit_version=ver and decided_at is null from public.grrr_pending where id=sid);
 assert (select state='pending' and reviewed_by is null from public.grrr_photo_evidence where id=preview);
 assert public.grrr_photo_public_key(sid) is null;

 res:=public.grrr_approve_observation(reviewer,sid,ver,preview,true,edited);
 assert res='{"status":"approved"}'::jsonb,res::text;
 assert (select count(*)=1 from public.grrr_published);
 assert (select has_approved_photo and corrected_at is null and to_jsonb(v) @> edited from public.grrr_published v where id=sid);
 assert (select status='published' and edit_version<>ver and to_jsonb(p) @> fields from public.grrr_pending p where id=sid);
 assert public.grrr_photo_public_key(sid)=sid::text||'/compressed.jpg';
 assert (select state='approved' and reviewed_by=reviewer and expires_at is null and length(review_reason)>0
         from public.grrr_photo_evidence where id=preview);
 assert (select state='pending' and reviewed_by is null from public.grrr_photo_evidence where id=original);
 assert public.grrr_approve_observation(reviewer,sid,ver,preview,true,edited)->>'error'='stale';
 assert (select count(*)=1 from public.grrr_decisions where submission_id=sid and moderator_id=reviewer and decision='published');
 assert (select count(distinct event)=2 and count(*)=2 from public.grrr_observation_revisions
         where submission_id=sid and actor=reviewer and event in ('publish','approve_photo'));

 -- Any in-flight moderator replacement blocks the combined action. Both
 -- the old revision and old image must fail after that replacement lands.
 res:=public.grrr_edit_reserve(reviewer,other_id,other_ver,'pending',455,repeat('f',64));
 replacement:=(res->>'photo_id')::uuid;
 assert public.grrr_approve_observation(reviewer,other_id,other_ver,other_photo,true,fields)->>'error'='busy';
 res:=public.grrr_edit_finish(reviewer,other_id,other_ver,'pending',replacement,true);
 newer:=(res->>'version')::uuid;
 assert public.grrr_approve_observation(reviewer,other_id,other_ver,replacement,true,fields)->>'error'='stale';
 assert public.grrr_approve_observation(reviewer,other_id,newer,other_photo,true,fields)->>'error'='stale';
 assert public.grrr_approve_observation(reviewer,other_id,newer,replacement,true,fields)->>'status'='approved';
 assert public.grrr_photo_public_key(other_id)=replacement::text||'/compressed.jpg';

 res:=public.grrr_enqueue_photo(fields||jsonb_build_object('fingerprint',repeat('2',64),'update_for',sid,
   'update_kind','photo'),456,repeat('3',64));
 reserved:=(res->>'photo_id')::uuid;
 select submission_id into strict other_id from public.grrr_photo_evidence where id=reserved;
 select edit_version into strict other_ver from public.grrr_pending where id=other_id;
 assert public.grrr_photo_finalize(reserved);
 assert public.grrr_approve_observation(reviewer,other_id,other_ver,reserved,true,fields)->>'error'='invalid';
 assert (select count(*)=2 from public.grrr_published);
 assert (select state='pending' from public.grrr_photo_evidence where id=reserved);

 -- Exercise the case where text was already released before image review.
 res:=public.grrr_enqueue_photo(fields||jsonb_build_object('fingerprint',repeat('4',64)),401,repeat('5',64));
 preview:=(res->>'photo_id')::uuid;
 select submission_id into strict sid from public.grrr_photo_evidence where id=preview;
 select edit_version into strict ver from public.grrr_pending where id=sid;
 assert public.grrr_photo_finalize(preview);
 snapshot:=jsonb_build_object('segment_id',fields->'segment_id','description',fields->'description','observed_on',fields->'observed_on');
 assert public.grrr_approve_first_photo(reviewer,sid,preview,true,snapshot)->>'error'='stale';
 assert public.grrr_edit_save(reviewer,sid,ver,'pending','publish','Text reviewed',true,fields)->>'status'='published';
 assert public.grrr_approve_first_photo(disabled,sid,preview,true,snapshot)->>'error'='forbidden';
 assert public.grrr_approve_first_photo(reviewer,sid,preview,false,snapshot)->>'error'='invalid';
 assert public.grrr_approve_first_photo(reviewer,sid,preview,true,snapshot||'{"description":"changed"}')->>'error'='stale';
 assert public.grrr_approve_first_photo(reviewer,sid,other_photo,true,snapshot)->>'error'='stale';
 perform set_config('grrr_test.skip_new','yes',true);
 assert public.grrr_approve_first_photo(reviewer,sid,preview,true,snapshot)->>'error'='stale';
 perform set_config('grrr_test.skip_new','no',true);
 assert public.grrr_photo_public_key(sid) is null;
 assert public.grrr_approve_first_photo(reviewer,sid,preview,true,snapshot)->>'status'='approved';
 assert public.grrr_photo_public_key(sid)=sid::text||'/compressed.jpg';
 assert public.grrr_approve_first_photo(reviewer,sid,preview,true,snapshot)->>'error'='stale';
 assert (select count(*)=1 from public.grrr_decisions where submission_id=sid);

 -- A delayed first-photo tap must not replace an already approved photo.
 select edit_version into strict ver from public.grrr_pending where id=sid;
 res:=public.grrr_edit_reserve(reviewer,sid,ver,'published',454,repeat('6',64));
 replacement:=(res->>'photo_id')::uuid;
 assert public.grrr_edit_finish(reviewer,sid,ver,'published',replacement,true)->>'status'='pending_review';
 assert public.grrr_approve_first_photo(reviewer,sid,replacement,true,snapshot)->>'error'='stale';
 assert public.grrr_photo_public_key(sid)=sid::text||'/compressed.jpg';
 assert (select state='pending' from public.grrr_photo_evidence where id=replacement);
end;
$test$;
rollback;
