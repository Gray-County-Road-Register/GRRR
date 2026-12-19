-- Disposable CI database only. No Storage or network calls.
begin;
set local plpgsql.check_asserts = on;
do $bootstrap$
declare
  fn regprocedure := 'public.grrr_edit_approve_upload(uuid,uuid,uuid,uuid,boolean)'::regprocedure;
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  disabled uuid := gen_random_uuid();
begin
  if exists(select from public.grrr_pending) or exists(select from public.grrr_published)
     or exists(select from public.grrr_roads) or exists(select from public.grrr_moderators) then
    raise exception 'Requires an empty isolated registry';
  end if;
  assert not has_function_privilege('anon',fn,'EXECUTE');
  assert not has_function_privilege('authenticated',fn,'EXECUTE');
  assert has_function_privilege('service_role',fn,'EXECUTE');
  insert into auth.users(id) values(a),(b),(disabled);
  insert into public.grrr_moderators(user_id,enabled) values(a,true),(b,true),(disabled,false);
  insert into public.grrr_roads(segment_id,road_name,active) values('ng911:781','Synthetic road',true);
  update public.grrr_intake_control set enabled=true,photo_enabled=true,auto_review_enabled=false where singleton;
end;
$bootstrap$;

set local role service_role;
do $approval$
declare
  uploader uuid := (select user_id from public.grrr_moderators where enabled order by user_id limit 1);
  colleague uuid := (select user_id from public.grrr_moderators where enabled order by user_id desc limit 1);
  disabled uuid := (select user_id from public.grrr_moderators where not enabled);
  fields jsonb := '{"segment_id":"ng911:781","observed_on":"2022-05-11","category":"surface",
    "condition":"unknown","activity":"other","severity":"unknown",
    "position":"West approach","description":"Rough road."}';
  sid uuid;
  ver uuid;
  old_ver uuid;
  resident uuid;
  first_photo uuid;
  replacement uuid;
  waiting uuid;
  res jsonb;
begin
  res:=public.grrr_enqueue_photo(fields||jsonb_build_object('flags','[]'::jsonb,'fingerprint',repeat('a',64)),450,repeat('b',64));
  assert res->>'status'='queued',res::text;
  resident:=(res->>'photo_id')::uuid;
  select submission_id into strict sid from public.grrr_photo_evidence where id=resident;
  select edit_version into strict ver from public.grrr_pending where id=sid and status='pending';

  -- The editor cannot use this shortcut to publish a pending report.
  res:=public.grrr_edit_reserve(uploader,sid,ver,'pending',455,repeat('c',64));
  waiting:=(res->>'photo_id')::uuid;
  assert waiting is not null;
  assert public.grrr_edit_approve_upload(uploader,sid,ver,waiting,true)->>'error'='stale';
  assert public.grrr_edit_finish(uploader,sid,ver,'pending',waiting,false)->>'status'='cancelled';
  assert public.grrr_edit_save(uploader,sid,ver,'pending','publish','Text checked',true,fields)->>'status'='published';
  select edit_version into strict ver from public.grrr_pending where id=sid;
  assert public.grrr_edit_approve_upload(uploader,sid,ver,resident,true)->>'error'='stale';
  assert public.grrr_photo_finalize(resident);
  assert public.grrr_edit_approve_upload(uploader,sid,ver,resident,true)->>'error'='stale';
  assert public.grrr_photo_public_key(sid) is null;

  -- Bind approval to the exact moderator, reserved image, report and version.
  res:=public.grrr_edit_reserve(uploader,sid,ver,'published',460,repeat('d',64));
  first_photo:=(res->>'photo_id')::uuid;
  assert first_photo is not null;
  assert public.grrr_edit_approve_upload(disabled,sid,ver,first_photo,true)->>'error'='forbidden';
  assert public.grrr_edit_approve_upload(colleague,sid,ver,first_photo,true)->>'error'='stale';
  assert public.grrr_edit_approve_upload(uploader,sid,ver,first_photo,false)->>'error'='invalid';
  assert public.grrr_edit_approve_upload(uploader,sid,ver,first_photo,null)->>'error'='invalid';
  assert public.grrr_edit_approve_upload(uploader,gen_random_uuid(),ver,first_photo,true)->>'error'='stale';
  assert public.grrr_edit_approve_upload(uploader,sid,ver,gen_random_uuid(),true)->>'error'='stale';
  assert public.grrr_edit_approve_upload(uploader,sid,gen_random_uuid(),first_photo,true)->>'error'='stale';
  update public.grrr_intake_control set photo_enabled=false where singleton;
  assert public.grrr_edit_approve_upload(uploader,sid,ver,first_photo,true)->>'error'='photo_upload_closed';
  update public.grrr_intake_control set photo_enabled=true where singleton;
  assert public.grrr_photo_public_key(sid) is null;
  assert not exists(select from public.grrr_observation_revisions where event='approve_photo');

  -- Approval is atomic. The unrelated resident photo remains private and queued.
  old_ver:=ver;
  res:=public.grrr_edit_approve_upload(uploader,sid,old_ver,first_photo,true);
  assert res @> '{"status":"approved","has_pending_photo":true}',res::text;
  ver:=(res->>'version')::uuid;
  assert ver<>old_ver and (select edit_version=ver from public.grrr_pending where id=sid);
  assert public.grrr_photo_public_key(sid)=first_photo::text||'/compressed.jpg';
  assert (select state='approved' and reviewed_by=uploader and uploaded_by=uploader
    and expires_at is null and reviewed_at is not null and length(trim(review_reason))>0
    from public.grrr_photo_evidence where id=first_photo);
  assert (select count(*)=1 from public.grrr_observation_revisions
    where submission_id=sid and actor=uploader and event='approve_photo');
  assert public.grrr_edit_approve_upload(uploader,sid,old_ver,first_photo,true)->>'error'='stale';
  assert public.grrr_edit_approve_upload(uploader,sid,ver,first_photo,true)->>'error'='stale';

  res:=public.grrr_edit_reserve(uploader,sid,ver,'published',470,repeat('e',64));
  replacement:=(res->>'photo_id')::uuid;
  old_ver:=ver;
  res:=public.grrr_edit_approve_upload(uploader,sid,old_ver,replacement,true);
  assert res @> '{"status":"approved","has_pending_photo":true}',res::text;
  ver:=(res->>'version')::uuid;
  assert ver<>old_ver and (select edit_version=ver from public.grrr_pending where id=sid);
  assert public.grrr_photo_public_key(sid)=replacement::text||'/compressed.jpg';
  assert (select state='approved' and retired_at is not null and expires_at is null
    from public.grrr_photo_evidence where id=first_photo);
  assert (select state='pending' and reviewed_by is null and uploaded_by is null
    from public.grrr_photo_evidence where id=resident);
  assert jsonb_array_length(public.grrr_photo_queue(uploader))=1;
  assert public.grrr_photo_queue(uploader)->0->>'id'=resident::text;
  assert (select count(*)=2 from public.grrr_observation_revisions
    where submission_id=sid and actor=uploader and event='approve_photo');
  assert (select has_approved_photo and corrected_at is not null and to_jsonb(v) @> fields
    from public.grrr_published v where id=sid);

  -- A queue decision between reservation and completion invalidates a stale editor.
  res:=public.grrr_edit_reserve(uploader,sid,ver,'published',480,repeat('f',64));
  waiting:=(res->>'photo_id')::uuid;
  assert waiting is not null;
  assert public.grrr_review_photo(colleague,resident,true,false,'Image checked in queue')='approved';
  assert (select edit_version<>ver from public.grrr_pending where id=sid);
  assert public.grrr_edit_approve_upload(uploader,sid,ver,waiting,true)->>'error'='stale';
  assert public.grrr_photo_public_key(sid)=sid::text||'/compressed.jpg';
  assert (select count(*)=1 from public.grrr_photo_evidence where submission_id=sid
    and state='approved' and retired_at is null and expires_at is null);
  assert jsonb_array_length(public.grrr_photo_queue(uploader))=0;
end;
$approval$;
rollback;
