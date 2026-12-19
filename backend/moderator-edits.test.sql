-- Isolated PostgreSQL CI only. Use psql -v ON_ERROR_STOP=1.
-- Simulate the Storage result without contacting Storage or creating files.
begin;
set local plpgsql.check_asserts = on;

do $bootstrap$
declare
  fn oid;
  role_name name;
  enabled_id uuid := gen_random_uuid();
  disabled_id uuid := gen_random_uuid();
begin
  if exists (select from public.grrr_pending)
     or exists (select from public.grrr_moderators)
     or exists (select from public.grrr_roads) then
    raise exception 'Requires an empty isolated registry';
  end if;
  assert (select relrowsecurity from pg_class where oid='public.grrr_observation_revisions'::regclass);
  foreach role_name in array array['anon','authenticated'] loop
    assert not has_table_privilege(role_name,'public.grrr_observation_revisions','SELECT,INSERT,UPDATE,DELETE');
    assert not has_table_privilege(role_name,'public.grrr_pending','SELECT,INSERT,UPDATE,DELETE');
    assert not has_table_privilege(role_name,'public.grrr_photo_evidence','SELECT,INSERT,UPDATE,DELETE');
    assert not has_table_privilege(role_name,'public.grrr_published','INSERT,UPDATE,DELETE');
    assert has_table_privilege(role_name,'public.grrr_published','SELECT');
  end loop;
  for fn in select oid from pg_proc
    where pronamespace='public'::regnamespace and proname like 'grrr_edit_%'
  loop
    assert not has_function_privilege('anon',fn,'EXECUTE');
    assert not has_function_privilege('authenticated',fn,'EXECUTE');
  end loop;
  insert into auth.users(id) values(enabled_id),(disabled_id);
  insert into public.grrr_moderators(user_id,enabled) values(enabled_id,true),(disabled_id,false);
  insert into public.grrr_roads(segment_id,road_name,active) values
    ('ng911:100','100 Rd',true), ('ng911:200','200 Rd',true), ('ng911:300','300 Rd',false);
  update public.grrr_intake_control set enabled=true, photo_enabled=true where singleton;
end;
$bootstrap$;

-- Exercise the actual caller's table and function grants, never an owner bypass.
set local role service_role;
do $test$
declare
  actor uuid := (select user_id from public.grrr_moderators where enabled);
  outsider uuid := (select user_id from public.grrr_moderators where not enabled);
  sid uuid;
  ver uuid;
  stale_ver uuid;
  target_id uuid;
  target_ver uuid;
  unrelated_id uuid;
  unrelated_ver uuid;
  merged_fields jsonb;
  photo uuid;
  replacement uuid;
  old_key text;
  new_key text;
  result jsonb;
  listed jsonb;
  page_two jsonb;
  published public.grrr_published%rowtype;
  raw jsonb := '{"segment_id":"ng911:100","observed_on":"2021-03-01","category":"other",
    "condition":"unknown","activity":"other","severity":"unknown",
    "position":"private landmark","description":"private original"}';
  reviewed jsonb := '{"segment_id":"ng911:200","observed_on":"2021-03-02","category":"surface",
    "condition":"poor","activity":"potholes","severity":"moderate",
    "position":"West approach","description":"Potholes in the eastbound lane"}';
  correction jsonb := reviewed || '{"category":"safety","activity":"visibility","severity":"minor",
    "condition":"fair","segment_id":"ng911:100","observed_on":"2021-03-03",
    "position":"North approach","description":"Limited visibility"}';
begin
  -- A submission uploaded under the original path must still be reviewable.
  result := public.grrr_enqueue_photo(raw || jsonb_build_object('fingerprint',repeat('a',64),'flags',array['review']), 700,repeat('b',64));
  assert result->>'status'='queued', result::text;
  photo := (result->>'photo_id')::uuid;
  old_key := result->>'object_key';
  assert public.grrr_photo_finalize(photo);
  select submission_id into strict sid from public.grrr_photo_evidence where id=photo;
  assert old_key=sid::text||'/compressed.jpg';
  listed := public.grrr_edit_list(actor,'pending',null)->'records'->0;
  assert listed @> raw and listed->>'id'=sid::text and listed->>'road_name'='100 Rd', listed::text;
  assert (listed->>'has_pending_photo')::boolean and not (listed->>'has_approved_photo')::boolean;
  ver := (listed->>'version')::uuid;
  assert ver is not null;
  assert public.grrr_edit_check(actor,sid,ver,'pending')->>'status'='ok';
  assert public.grrr_edit_list(outsider,'pending',null)->>'error'='forbidden';
  assert public.grrr_edit_check(outsider,sid,ver,'pending')->>'error'='forbidden';
  assert public.grrr_edit_save(outsider,sid,ver,'pending','draft','test',false,reviewed)->>'error'='forbidden';
  assert public.grrr_edit_reserve(outsider,sid,ver,'pending',500,repeat('c',64))->>'error'='forbidden';
  assert public.grrr_edit_finish(outsider,sid,ver,'pending',photo,true)->>'error'='forbidden';
  assert public.grrr_review_photo(actor,photo,true,false,'early')='parent_not_published';
  assert public.grrr_photo_public_key(sid) is null;
  assert public.grrr_edit_save(actor,sid,ver,'pending','publish','test',false,reviewed)->>'error'='invalid';
  assert public.grrr_edit_save(actor,sid,ver,'pending','draft','test',false,
    reviewed || '{"segment_id":"ng911:300"}')->>'error'='unknown_road';
  assert public.grrr_edit_save(actor,sid,ver,'pending','draft','test',false,
    reviewed || '{"observed_on":"2999-01-01"}')->>'error'='invalid';
  assert public.grrr_edit_save(actor,sid,ver,'pending','draft','test',false,
    reviewed || '{"activity":"visibility"}')->>'error'='invalid';

  -- Draft edits are private. Neither stale writers nor an older console may override one.
  result := public.grrr_edit_save(actor,sid,ver,'pending','draft','Private draft note',false,reviewed);
  assert result->>'status'='pending', result::text;
  assert not exists(select from public.grrr_published where id=sid);
  assert (select to_jsonb(p) @> raw and fingerprint=repeat('a',64) from public.grrr_pending p where id=sid);
  listed := public.grrr_edit_list(actor,'pending',null)->'records'->0;
  assert listed @> reviewed and listed->>'road_name'='200 Rd';
  stale_ver := ver;
  ver := (listed->>'version')::uuid;
  assert ver<>stale_ver;
  assert public.grrr_edit_save(actor,sid,stale_ver,'pending','publish','test',true,raw)->>'error'='stale';
  assert public.grrr_edit_reserve(actor,sid,stale_ver,'pending',500,repeat('c',64))->>'error'='stale';
  assert public.grrr_moderator_decide(actor,sid,'published','legacy','old','old') is distinct from 'published';

  result := public.grrr_edit_save(actor,sid,ver,'pending','publish','Private release note',true,reviewed);
  assert result->>'status'='published', result::text;
  select * into strict published from public.grrr_published where id=sid;
  assert to_jsonb(published) @> reviewed and not published.has_approved_photo;
  assert public.grrr_photo_public_key(sid) is null;
  assert public.grrr_review_photo(actor,photo,true,false,'Cleared for publication')='approved';
  assert public.grrr_photo_public_key(sid)=old_key;
  assert jsonb_array_length(public.grrr_edit_list(actor,'pending',null)->'records')=0;

  listed := public.grrr_edit_list(actor,'published',null)->'records'->0;
  assert listed @> reviewed and (listed->>'has_approved_photo')::boolean;
  assert listed::text not like '%private original%' and listed::text not like '%private landmark%';
  assert not (listed ?| array['fingerprint','review_draft','object_key','moderator_id']);
  ver := (listed->>'version')::uuid;
  assert public.grrr_edit_save(actor,sid,ver,'published','correct','  ',true,correction)->>'error'='invalid';
  assert public.grrr_edit_save(actor,sid,ver,'published','correct','test',false,correction)->>'error'='invalid';
  result := public.grrr_edit_save(actor,sid,ver,'published','correct','Private correction note',true,correction);
  assert result->>'status'='published', result::text;
  assert public.grrr_edit_save(actor,sid,ver,'published','correct','overwrite',true,reviewed)->>'error'='stale';
  assert (select to_jsonb(p) @> correction and p.has_approved_photo and p.source=published.source
    and p.published_on=published.published_on and p.evidence_status=published.evidence_status
    and p.supersedes is not distinct from published.supersedes
    from public.grrr_published p where p.id=sid);
  assert (select to_jsonb(p) @> raw and fingerprint=repeat('a',64) from public.grrr_pending p where id=sid);
  assert (select count(*)=1 from public.grrr_decisions where submission_id=sid);
  assert (select count(*)>=2 from public.grrr_observation_revisions where submission_id=sid);
  assert public.grrr_photo_public_key(sid)=old_key;

  -- A failed upload, then a rejected replacement, must leave the original visible.
  ver := (public.grrr_edit_list(actor,'published',null)->'records'->0->>'version')::uuid;
  result := public.grrr_edit_reserve(actor,sid,ver,'published',700,repeat('c',64));
  assert result->>'status'='reserved', result::text;
  replacement := (result->>'photo_id')::uuid;
  assert not public.grrr_photo_finalize(replacement);
  assert public.grrr_edit_finish(actor,sid,ver,'published',replacement,false)->>'status'='cancelled';
  assert public.grrr_photo_public_key(sid)=old_key;
  ver := (public.grrr_edit_list(actor,'published',null)->'records'->0->>'version')::uuid;
  result := public.grrr_edit_reserve(actor,sid,ver,'published',702,repeat('d',64));
  assert result->>'status'='reserved', result::text;
  replacement := (result->>'photo_id')::uuid;
  result := public.grrr_edit_finish(actor,sid,ver,'published',replacement,true);
  assert result->>'status'='pending_review' and (result->>'version')::uuid<>ver, result::text;
  assert public.grrr_photo_public_key(sid)=old_key;
  assert public.grrr_photo_queue(actor)->0->>'segment_id'=correction->>'segment_id';
  assert public.grrr_photo_queue(actor)->0->>'observed_on'=correction->>'observed_on';
  assert public.grrr_review_photo(actor,replacement,false,false,'Wrong location')='rejected';
  assert public.grrr_photo_public_key(sid)=old_key;

  -- Only the new approval changes the publicly retrievable evidence.
  ver := (public.grrr_edit_list(actor,'published',null)->'records'->0->>'version')::uuid;
  result := public.grrr_edit_reserve(actor,sid,ver,'published',703,repeat('e',64));
  assert result->>'status'='reserved', result::text;
  replacement := (result->>'photo_id')::uuid;
  new_key := result->>'object_key';
  assert new_key=replacement::text||'/compressed.jpg' and new_key<>old_key;
  assert public.grrr_edit_finish(actor,sid,ver,'published',replacement,true)->>'status'='pending_review';
  assert public.grrr_photo_public_key(sid)=old_key;
  assert public.grrr_review_photo(actor,replacement,true,false,'Photo reviewed')='approved';
  assert public.grrr_photo_public_key(sid)=new_key;
  assert (select has_approved_photo from public.grrr_published where id=sid);
  assert (select retired_at is not null and expires_at is null and state='approved' from public.grrr_photo_evidence where id=photo);
  assert (select count(*)=1 from public.grrr_photo_evidence
    where submission_id=sid and kind='compressed' and state='approved' and expires_at is null and retired_at is null);

  -- A new attachment to a photo-less draft can be replaced and follows parent rejection.
  assert public.grrr_enqueue(raw || jsonb_build_object('fingerprint',repeat('f',64),'flags','[]'::jsonb))='queued';
  listed := public.grrr_edit_list(actor,'pending',null)->'records'->0;
  sid := (listed->>'id')::uuid;
  ver := (listed->>'version')::uuid;
  assert not (listed->>'has_pending_photo')::boolean;
  result := public.grrr_edit_reserve(actor,sid,ver,'pending',704,repeat('7',64));
  assert result->>'status'='reserved', result::text;
  photo := (result->>'photo_id')::uuid;
  result := public.grrr_edit_finish(actor,sid,ver,'pending',photo,true);
  assert result->>'status'='pending_review', result::text;
  ver := (result->>'version')::uuid;
  result := public.grrr_edit_reserve(actor,sid,ver,'pending',705,repeat('8',64));
  assert result->>'status'='reserved', result::text;
  replacement := (result->>'photo_id')::uuid;
  assert public.grrr_edit_finish(actor,sid,ver,'pending',replacement,true)->>'status'='pending_review';
  assert public.grrr_review_photo(actor,photo,false,false,'stale review')='not_pending';
  assert public.grrr_photo_public_key(sid) is null;
  ver := (public.grrr_edit_list(actor,'pending',null)->'records'->0->>'version')::uuid;
  assert public.grrr_edit_save(actor,sid,ver,'pending','reject','',false,null)->>'error'='invalid';
  assert public.grrr_edit_save(actor,sid,ver,'pending','reject','Private rejection note',false,null)->>'status'='rejected';
  assert (select state='rejected' and expires_at<=now()+interval '7 days' from public.grrr_photo_evidence where id=replacement);
  assert not exists(select from public.grrr_published where id=sid);

  -- Link a proposal to an existing record. A second real target guards against
  -- accidental retargeting even when that other record has a valid version.
  target_id := published.id;
  select edit_version into strict target_ver from public.grrr_pending where id=target_id;
  assert public.grrr_enqueue(raw || jsonb_build_object('fingerprint',repeat('0',64),'flags','[]'::jsonb))='queued';
  select id,edit_version into strict unrelated_id,unrelated_ver
    from public.grrr_pending where fingerprint=repeat('0',64);
  result := public.grrr_edit_save(actor,unrelated_id,unrelated_ver,'pending','publish','Reviewed',true,reviewed);
  assert result->>'status'='published', result::text;
  select edit_version into strict unrelated_ver from public.grrr_pending where id=unrelated_id;
  assert public.grrr_enqueue(raw || jsonb_build_object('update_for',target_id))='invalid_update';
  assert public.grrr_enqueue(raw || jsonb_build_object('update_for',gen_random_uuid(),'update_kind','update'))='invalid_update';
  result := public.grrr_enqueue_photo(raw || jsonb_build_object(
    'fingerprint',repeat('9',64),'flags','[]'::jsonb,'update_for',target_id,'update_kind','update'),706,repeat('1',64));
  assert result->>'status'='queued', result::text;
  photo := (result->>'photo_id')::uuid;
  assert public.grrr_photo_finalize(photo);
  select submission_id into strict sid from public.grrr_photo_evidence where id=photo;
  old_key := result->>'object_key';
  listed := public.grrr_edit_list(actor,'pending',null)->'records'->0;
  assert listed->>'id'=sid::text and listed->>'update_for'=target_id::text and listed->>'update_kind'='update';
  assert (listed->'target') @> correction and listed->'target'->>'version'=target_ver::text;
  ver := (listed->>'version')::uuid;
  merged_fields := correction || '{"description":"Rechecked by the north approach"}';
  assert public.grrr_edit_save(actor,sid,ver,'pending','publish','Standalone',true,merged_fields)->>'error'='invalid';
  assert public.grrr_edit_merge(outsider,sid,ver,target_id,target_ver,'Denied',true,merged_fields)->>'error'='forbidden';
  assert public.grrr_edit_merge(actor,sid,ver,target_id,target_ver,'No review',false,merged_fields)->>'error'='invalid';
  assert public.grrr_edit_merge(actor,sid,gen_random_uuid(),target_id,target_ver,'Stale source',true,merged_fields)->>'error'='stale';
  assert public.grrr_edit_merge(actor,sid,ver,target_id,gen_random_uuid(),'Stale target',true,merged_fields)->>'error'='stale';
  result := public.grrr_edit_merge(actor,sid,ver,unrelated_id,unrelated_ver,'Wrong record',true,merged_fields);
  assert result ? 'error', result::text;
  assert (select to_jsonb(p) @> reviewed from public.grrr_published p where id=unrelated_id);
  assert (select to_jsonb(p) @> correction from public.grrr_published p where id=target_id);
  assert (select submission_id=sid and state='pending' from public.grrr_photo_evidence where id=photo);

  result := public.grrr_edit_merge(actor,sid,ver,target_id,target_ver,'Private merge note',true,merged_fields);
  assert result->>'status'='merged', result::text;
  assert (select status='merged' and to_jsonb(p) @> raw from public.grrr_pending p where id=sid);
  assert not exists(select from public.grrr_published where id=sid);
  assert (select to_jsonb(p) @> merged_fields and p.has_approved_photo from public.grrr_published p where id=target_id);
  assert (select edit_version<>target_ver from public.grrr_pending where id=target_id);
  assert (select submission_id=target_id and state='pending' from public.grrr_photo_evidence where id=photo);
  assert public.grrr_photo_public_key(sid) is null;
  assert public.grrr_photo_public_key(target_id)=new_key;
  assert public.grrr_review_photo(actor,photo,true,false,'Photo reviewed after merge')='approved';
  assert public.grrr_photo_public_key(target_id)=old_key;
  assert public.grrr_edit_merge(actor,sid,ver,target_id,target_ver,'Replay',true,merged_fields) ? 'error';

  -- An unrelated new submission can be identified as an unlinked duplicate during moderation.
  assert public.grrr_enqueue(raw || jsonb_build_object('fingerprint',repeat('4',64),'flags','[]'::jsonb))='queued';
  listed := public.grrr_edit_list(actor,'pending',null)->'records'->0;
  sid := (listed->>'id')::uuid;
  ver := (listed->>'version')::uuid;
  result := public.grrr_edit_merge(actor,sid,ver,unrelated_id,unrelated_ver,'Duplicate report',true,reviewed);
  assert result->>'status'='merged', result::text;
  assert (select status='merged' and update_kind='duplicate' and update_for=unrelated_id from public.grrr_pending where id=sid);
  assert not exists(select from public.grrr_published where id=sid);

  -- Tied timestamps must not drop or repeat items at the pagination boundary.
  insert into public.grrr_pending(segment_id,observed_on,category,condition,position,description,activity,severity,fingerprint)
  select 'ng911:100','2021-03-01','other','unknown','Road shoulder','Fixture '||n,
         'other','unknown',lpad(n::text,64,'0') from generate_series(1,27) as seq(n);
  listed := public.grrr_edit_list(actor,'pending',null);
  assert jsonb_array_length(listed->'records')=25 and listed->>'next' is not null;
  page_two := public.grrr_edit_list(actor,'pending',(listed->>'next')::uuid);
  assert jsonb_array_length(page_two->'records')=2 and page_two->>'next' is null;
  assert (select count(distinct (item->>'id'))=27
          from jsonb_array_elements((listed->'records')||(page_two->'records')) as page(item));
end;
$test$;

set local role anon;
do $visibility$
begin
  assert (select count(*)=2 from public.grrr_published);
  assert not exists (select from public.grrr_published p where lower(to_jsonb(p)::text) like '%private%');
end;
$visibility$;
rollback;
