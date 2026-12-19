-- Synthetic rows in a disposable registry only. No Storage or delivery calls.
begin;
set local plpgsql.check_asserts=on;
do $bootstrap$
declare
 fn regprocedure;
 actor uuid:=gen_random_uuid();
 disabled uuid:=gen_random_uuid();
begin
 if exists(select from public.grrr_pending) or exists(select from public.grrr_published)
  or exists(select from public.grrr_roads) or exists(select from public.grrr_moderators) then
  raise exception 'Requires an empty isolated registry';
 end if;
 foreach fn in array array['public.grrr_enqueue_for_review(jsonb)'::regprocedure,
   'public.grrr_review_item(uuid,uuid)'::regprocedure] loop
  assert not has_function_privilege('anon',fn,'execute');
  assert not has_function_privilege('authenticated',fn,'execute');
  assert has_function_privilege('service_role',fn,'execute');
  assert not (select prosecdef from pg_proc where oid=fn);
 end loop;
 insert into auth.users(id) values(actor),(disabled);
 insert into public.grrr_moderators(user_id,enabled) values(actor,true),(disabled,false);
 insert into public.grrr_roads(segment_id,road_name,active) values('ng911:100','Test Rd',true);
 insert into public.grrr_review_roads(segment_id,points)
  values('ng911:100','[[-100.5,37.601],[-100.5,37.605]]');
 update public.grrr_intake_control set enabled=true,photo_enabled=true,auto_review_enabled=true where singleton;
end $bootstrap$;

set local role service_role;
do $test$
declare
 actor uuid:=(select user_id from public.grrr_moderators where enabled);
 disabled uuid:=(select user_id from public.grrr_moderators where not enabled);
 base jsonb:=jsonb_build_object('segment_id','ng911:100','observed_on',(now() at time zone 'America/Chicago')::date,
  'category','surface','condition','unknown','activity','other','severity','unknown','flags','[]'::jsonb,
  'position','37.603120, -100.500014 (Photo GPS)','description','Road damage observed.','fingerprint',repeat('a',64));
 missing jsonb:='{"record":null,"photo":null}';
 result jsonb; item jsonb; attached jsonb; draft jsonb;
 target uuid; sid uuid; image uuid; ver uuid;
begin
 -- Auto-publication retains the new ID and exposes only the reviewed position.
 assert public.grrr_enqueue_for_review(base||'{"segment_id":"missing"}')='{"status":"unknown_road"}'::jsonb;
 result:=public.grrr_enqueue_for_review(base);
 target:=(result->>'review_id')::uuid;
 assert result=jsonb_build_object('status','queued','review_id',target) and target is not null;
 assert public.grrr_enqueue_for_review(base)='{"status":"duplicate"}'::jsonb;
 assert public.grrr_review_item(disabled,target)->>'error'='forbidden';
 assert public.grrr_review_item(null,target)->>'error'='forbidden';
 assert public.grrr_review_item(gen_random_uuid(),gen_random_uuid())->>'error'='forbidden';
 assert public.grrr_review_item(actor,gen_random_uuid())=missing;
 item:=public.grrr_review_item(actor,target);
 assert item->'record'=public.grrr_edit_list(actor,'published',null)->'records'->0;
 assert item #>> '{record,id}'=target::text and item #>> '{record,auto_review}'='published';
 assert item #>> '{record,audit_sample}'='true' and item->'photo'='null'::jsonb;
 assert item #>> '{record,position}'<>base->>'position';

 -- A linked suggestion must point at its own row, with its target alongside.
 result:=public.grrr_enqueue_for_review(base||jsonb_build_object('fingerprint',repeat('b',64),
  'update_for',target,'update_kind','update'));
 sid:=(result->>'review_id')::uuid;
 assert sid<>target;
 item:=public.grrr_review_item(actor,sid);
 assert item->'record'=public.grrr_edit_list(actor,'pending',null)->'records'->0;
 assert item #>> '{record,id}'=sid::text and item #>> '{record,target,id}'=target::text;
 assert item #>> '{record,auto_review}'='linked';
 ver:=(item #>> '{record,version}')::uuid;
 assert public.grrr_edit_save(actor,sid,ver,'pending','reject','Test rejection',false,null)->>'status'='rejected';
 assert public.grrr_review_item(actor,sid)=missing;

 -- A private original or unfinished upload is never the preview.
 update public.grrr_intake_control set auto_review_enabled=false where singleton;
 result:=public.grrr_enqueue_photo(base||jsonb_build_object('fingerprint',repeat('c',64)),451,repeat('d',64));
 sid:=split_part(result->>'object_key','/',1)::uuid;
 image:=(result->>'photo_id')::uuid;
 insert into public.grrr_photo_evidence(submission_id,kind,object_key,byte_count,sha256,state)
  values(sid,'original',sid::text||'/original.jpg',4064,repeat('e',64),'pending');
 assert public.grrr_review_item(actor,sid)->'photo'='null'::jsonb;
 assert public.grrr_photo_finalize(image);
 item:=public.grrr_review_item(actor,sid);
 assert item->'record'=public.grrr_edit_list(actor,'pending',null)->'records'->0;
 assert item #> '{record,analysis}' is not null;
 assert item #>> '{photo,id}'=image::text and item #>> '{photo,submission_id}'=sid::text;
 assert item::text !~ 'object_key|sha256|fingerprint|uploaded_by|review_reason';
 assert public.grrr_review_item(disabled,sid)->>'error'='forbidden';
 update public.grrr_photo_evidence set expires_at=now()-interval '1 minute' where id=image;
 assert public.grrr_review_item(actor,sid)->'photo'='null'::jsonb;
 update public.grrr_photo_evidence set expires_at=now()+interval '1 day',retired_at=now() where id=image;
 assert public.grrr_review_item(actor,sid)->'photo'='null'::jsonb;
 update public.grrr_photo_evidence set retired_at=null where id=image;
 draft:=public.grrr_edit_fields(base)||'{"description":"Updated draft."}';
 ver:=(item #>> '{record,version}')::uuid;
 assert public.grrr_edit_save(actor,sid,ver,'pending','draft','Draft note',false,draft)->>'status'='pending';
 item:=public.grrr_review_item(actor,sid);
 assert item #>> '{record,description}'='Updated draft.' and item #>> '{photo,description}'='Updated draft.';
 select x into strict attached from jsonb_array_elements(public.grrr_photo_queue(actor)) x where x->>'id'=image::text;
 assert item->'photo'=attached;

 -- Put the item beyond both existing page cutoffs. The read must still
 -- select it directly without changing the report, image or decision log.
 update public.grrr_pending set received_at=now()-interval '1 hour' where id=sid;
 update public.grrr_photo_evidence set created_at=now()+interval '1 hour' where id=image;
 for i in 1..51 loop
  result:=public.grrr_enqueue_photo(base||jsonb_build_object('fingerprint',lpad(to_hex(i),64,'0')),421,repeat('f',64));
  assert public.grrr_photo_finalize((result->>'photo_id')::uuid);
 end loop;
 assert not exists(select from jsonb_array_elements(public.grrr_edit_list(actor,'pending',null)->'records') x
   where x->>'id'=sid::text);
 assert not exists(select from jsonb_array_elements(public.grrr_photo_queue(actor)) x where x->>'id'=image::text);
 item:=public.grrr_review_item(actor,sid);
 assert item #>> '{record,id}'=sid::text and item #>> '{photo,id}'=image::text;
 assert not exists(select from public.grrr_decisions where submission_id=sid);
 ver:=(item #>> '{record,version}')::uuid;
 assert public.grrr_edit_save(actor,sid,ver,'pending','publish','Reviewed',true,draft)->>'status'='published';
 item:=public.grrr_review_item(actor,sid);
 assert item #>> '{record,status}'='published' and item #>> '{photo,parent_status}'='published';
 assert item #>> '{photo,id}'=image::text and item #>> '{photo,has_approved_photo}'='false';
 assert public.grrr_review_photo(actor,image,true,false,'Photo reviewed')='approved';
 item:=public.grrr_review_item(actor,sid);
 assert item #>> '{record,has_approved_photo}'='true' and item->'photo'='null'::jsonb;
end $test$;
rollback;
