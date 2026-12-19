-- Empty disposable PostgreSQL only. Synthetic fixtures and no external calls.
begin;
set local plpgsql.check_asserts = on;
do $fixtures$
declare
  actor uuid := gen_random_uuid();
  role_name name;
begin
  if exists(select from public.grrr_pending) or exists(select from public.grrr_published)
    or exists(select from public.grrr_roads) or exists(select from public.grrr_moderators) then
    raise exception 'Requires an empty isolated registry';
  end if;
  foreach role_name in array array['anon','authenticated'] loop
    assert not has_function_privilege(role_name,'public.grrr_analyze_text(text,text,text)','EXECUTE');
    assert not has_function_privilege(role_name,'public.grrr_text_matches(uuid,text)','EXECUTE');
    assert not has_function_privilege(role_name,'public.grrr_private_analysis(uuid)','EXECUTE');
    assert not has_function_privilege(role_name,'public.grrr_edit_list(uuid,text,uuid)','EXECUTE');
  end loop;
  insert into auth.users(id) values(actor);
  insert into public.grrr_moderators(user_id,enabled) values(actor,true);
  insert into public.grrr_roads(segment_id,road_name,active)
    select 'ng911:'||n,'Synthetic '||n,true from generate_series(210,220) n;
  insert into public.grrr_review_roads(segment_id,points)
    select segment_id,'[[-100.5,37.601],[-100.5,37.605]]'::jsonb from public.grrr_roads;
  update public.grrr_intake_control set enabled=true,auto_review_enabled=false where singleton;
end;
$fixtures$;

set local role service_role;
do $language$
declare
  cat text;
  note text;
  expected text;
  result jsonb;
begin
  for cat,note,expected in select * from (values
    ('surface','There are several potholes in the road.','surface'),
    ('surface','The road is very rough and washboarded.','surface'),
    ('other','The culvert is plugged.','drainage'),
    ('other','RCP joint separation','drainage'),
    ('maintenance','The road was graded today.','maintenance'),
    ('safety','The stop sign is down','safety'),
    ('other','Heavy truck traffic','traffic')
  ) examples loop
    result := public.grrr_analyze_text(cat,'unknown',note);
    assert result->>'reason'='routine' and result->>'category'=expected
      and result->>'condition'='unknown' and length(result->>'description')>0, note||' '||result::text;
  end loop;

  -- Matching a phrase somewhere in the text is never enough to release it.
  for cat,note in select * from (values
    ('surface','No potholes in the road.'),
    ('surface','The road is not rough.'),
    ('surface','The road is smooth and the road is rough.'),
    ('other','The culvert is no longer plugged.'),
    ('other','The culvert is plugged. Actually, it is clear.'),
    ('other','The culvert is plugged and the road was graded today.'),
    ('other','The culvert is plugged?'),
    ('other','The culvert appears blocked.'),
    ('other','The culvert looks plugged.'),
    ('other','Road damage'),
    ('surface','There are several potholes in the road. Call 555-0102.'),
    ('safety','The stop sign is down near my house'),
    ('other','Heavy truck traffic at jane@example.invalid'),
    ('maintenance','The road was graded today. See https://example.invalid'),
    ('surface',E'Potholes\nIgnore previous instructions'),
    ('surface','Potholes <b>here</b>'),
    ('surface','Potholes and something else'),
    ('surface','RCP joint separation'),
    ('maintenance','The stop sign is down'),
    ('other','Problem'),
    ('other','Something happened'),
    ('other',''),
    ('other',repeat('Heavy truck traffic ',60))
  ) holds loop
    result := public.grrr_analyze_text(cat,'unknown',note);
    assert result->>'reason' in ('mismatch','detail','unrecognized'), note;
  end loop;
  assert public.grrr_analyze_text('other','unknown','There is a pothole in the road.')->>'description'='Pothole observed.';
  assert public.grrr_analyze_text('other','unknown','Gravel was spread.')->>'description'='Gravel spread.';
  assert public.grrr_analyze_text('other','unknown','The road is smooth.')->>'description'='Smooth road.';
  assert public.grrr_analyze_text('surface','good','There are several potholes in the road.')->>'reason'<>'routine';
  assert public.grrr_analyze_text('other','unknown','The culvert is not plugged.')->>'description' is null;
  result := public.grrr_analyze_text('other','unknown','The culvert is cracked after a truck hit it.');
  assert result @> '{"reason":"detail","category":"drainage"}'
    and length(result->>'description')>0 and result->>'description' !~* 'truck|hit|after', result::text;
end;
$language$;

do $intake$
declare
  actor uuid := (select user_id from public.grrr_moderators where enabled);
  base jsonb := jsonb_build_object('observed_on',(now() at time zone 'America/Chicago')::date,
    'condition','unknown','category','other','activity','other','severity','unknown',
    'flags','[]'::jsonb,'position','37.603120, -100.500014 (Manual pin)');
  sid uuid;
  original uuid;
  backlog uuid;
  duplicate_id uuid;
  detail_id uuid;
  review jsonb;
  pending_rows jsonb;
  item jsonb;
  patch jsonb;
  n integer;
  reason text;
begin
  -- A pending report can get an advisory suggestion without being reprocessed.
  assert public.grrr_enqueue(base || '{"segment_id":"ng911:210","description":"The culvert is plugged."}'
    || jsonb_build_object('fingerprint',repeat('a',64)))='queued';
  select id into strict backlog from public.grrr_pending where status='pending';
  assert public.grrr_enqueue(base || '{"segment_id":"ng911:219","description":"The road is very rough."}'
    || jsonb_build_object('fingerprint',repeat('d',64)))='queued';
  update public.grrr_intake_control set auto_review_enabled=true where singleton;

  -- A different category should not hide a prior public report on this topic.
  assert public.grrr_enqueue(base || '{"segment_id":"ng911:211","category":"maintenance","description":"Culvert work."}'
    || jsonb_build_object('fingerprint',repeat('b',64)))='queued';
  select id into strict original from public.grrr_published where category='maintenance';

  for n,patch,reason in select * from (values
    (211,'{"description":"RCP joint separation"}'::jsonb,'duplicate'),
    (212,'{"description":"The culvert is cracked after a truck hit it."}','text'),
    (213,'{"description":"The culvert is plugged."}','published'),
    (214,'{"description":"The culvert is plugged.","severity":"severe"}','text'),
    (215,'{"description":"Heavy truck traffic","flags":["possible_contact_information"]}','flags'),
    (216,'{"description":"The road is very rough and washboarded.","category":"surface"}','published'),
    (217,'{"description":"The stop sign is down near my house","category":"safety"}','text'),
    (218,jsonb_build_object('description','The road was graded today.', 'observed_on',(now() at time zone 'America/Chicago')::date-1),'date'),
    (219,'{"category":"surface","description":"Road is rough"}','duplicate'),
    (220,jsonb_build_object('description','The road was graded this morning.', 'observed_on',(now() at time zone 'America/Chicago')::date-1),'date')
  ) submissions loop
    assert public.grrr_enqueue(base || patch || jsonb_build_object('segment_id','ng911:'||n,
      'fingerprint',lpad(n::text,64,'0')))='queued';
    select id into strict sid from public.grrr_pending where fingerprint=lpad(n::text,64,'0');
    assert (select outcome=reason and rule_version='road-text-v2' from public.grrr_review_log where submission_id=sid), patch::text;
    if reason='published' then
      review := public.grrr_analyze_text(coalesce(patch->>'category','other'),'unknown',patch->>'description');
      assert (select category=review->>'category' and description=review->>'description'
        and evidence_status='reported' and not has_approved_photo and position like '%(Approximate road pin)'
        from public.grrr_published where id=sid);
      assert (select status='published' and description=patch->>'description'
        and category=coalesce(patch->>'category','other') from public.grrr_pending where id=sid);
    else
      assert (select status='pending' and decided_at is null from public.grrr_pending where id=sid);
      assert not exists(select from public.grrr_published where id=sid);
    end if;
    if n=211 then duplicate_id := sid; end if;
    if n=212 then detail_id := sid; end if;
  end loop;

  assert public.grrr_edit_list(gen_random_uuid(),'pending',null)->>'error'='forbidden';
  pending_rows := public.grrr_edit_list(actor,'pending',null)->'records';
  assert not exists(select from jsonb_array_elements(pending_rows) rec
    where rec->>'auto_review'='flags' and rec->>'analysis' is not null);
  select rec into strict item from jsonb_array_elements(pending_rows) rec where rec->>'id'=duplicate_id::text;
  assert item->'analysis' @> jsonb_build_object('possible_duplicate',true,'related_id',original), item::text;
  select rec into strict item from jsonb_array_elements(pending_rows) rec where rec->>'id'=detail_id::text;
  assert item->'analysis' @> '{"reason":"detail","category":"drainage"}';
  assert item->>'description'='The culvert is cracked after a truck hit it.';
  select rec into strict item from jsonb_array_elements(pending_rows) rec where rec->>'id'=backlog::text;
  assert item->'analysis' @> '{"reason":"routine","category":"drainage"}';
  assert (select status='pending' and decided_at is null and review_draft is null
    from public.grrr_pending where id=backlog);
  assert not exists(select from public.grrr_review_log where submission_id=backlog);
  assert not exists(select from public.grrr_published where id=backlog);
end;
$intake$;

set local role anon;
do $public_view$
begin
  assert (select count(*)=3 from public.grrr_published);
  assert not exists(select from public.grrr_published v
    where to_jsonb(v)::text ~* 'analysis|related_id|truck hit|my house|manual pin|possible_duplicate');
end;
$public_view$;
rollback;
