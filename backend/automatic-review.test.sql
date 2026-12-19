-- Empty PostgreSQL CI database only. Synthetic reports, no Storage or external services.
begin;
set local plpgsql.check_asserts = on;
do $bootstrap$
declare
  actor uuid := gen_random_uuid();
  role_name name;
  fn oid;
begin
  if exists(select from public.grrr_pending) or exists(select from public.grrr_published)
    or exists(select from public.grrr_roads) or exists(select from public.grrr_moderators) then
    raise exception 'Requires an empty isolated registry';
  end if;
  assert (select not auto_review_enabled from public.grrr_intake_control where singleton);
  assert (select relrowsecurity from pg_class where oid='public.grrr_review_log'::regclass);
  assert (select relrowsecurity from pg_class where oid='public.grrr_review_roads'::regclass);
  foreach role_name in array array['anon','authenticated'] loop
    assert not has_table_privilege(role_name,'public.grrr_review_log','SELECT,INSERT,UPDATE,DELETE');
    assert not has_table_privilege(role_name,'public.grrr_review_roads','SELECT,INSERT,UPDATE,DELETE');
    assert not has_table_privilege(role_name,'public.grrr_intake_control','UPDATE');
    for fn in select oid from pg_proc where pronamespace='public'::regnamespace
      and (proname like 'grrr_auto_%' or proname like 'grrr_review_%' or proname like 'grrr_enqueue%')
    loop
      assert not has_function_privilege(role_name,fn,'EXECUTE'), fn::regprocedure::text;
    end loop;
  end loop;
  insert into auth.users(id) values(actor);
  insert into public.grrr_moderators(user_id,enabled) values(actor,true);
  insert into public.grrr_roads(segment_id,road_name,active)
    select 'ng911:'||n,n||' Rd',n<>140 from generate_series(100,140) n;
  -- Separate north/south segments. Leave 139 without a line and 140 inactive.
  insert into public.grrr_review_roads(segment_id,points)
    select 'ng911:'||n,jsonb_build_array(jsonb_build_array(-100.5,37.601+(n-100)*0.005),
                                         jsonb_build_array(-100.5,37.605+(n-100)*0.005))
    from generate_series(100,138) n;
  update public.grrr_intake_control set enabled=true,photo_enabled=true where singleton;
end;
$bootstrap$;

-- Every call has a new fingerprint unless a test explicitly replays the payload.
create function public.grrr_ci_report(n integer, patch jsonb default '{}') returns jsonb
language sql volatile as $fixture$
  select jsonb_build_object('segment_id','ng911:'||n,'observed_on',(now() at time zone 'America/Chicago')::date,
    'category','surface','condition','unknown','activity','other','severity','unknown',
    'description','Road damage observed.','flags','[]'::jsonb,
    'position',to_char(37.603120+(n-100)*0.005,'FM99.000000')||', -100.500014 (Photo GPS)',
    'fingerprint',repeat(replace(gen_random_uuid()::text,'-',''),2)) || patch
$fixture$;
grant execute on function public.grrr_ci_report(integer,jsonb) to service_role;

-- Simulate a failed audit write after publication. All changes must roll back
-- except the pending intake and error record. The trigger rolls back with CI.
create function public.grrr_ci_fail_log() returns trigger language plpgsql as $fault$
begin
  if new.outcome='published' and exists(select from public.grrr_pending
    where id=new.submission_id and segment_id='ng911:138') then
    raise exception 'Simulated failure';
  end if;
  return new;
end;
$fault$;
create trigger grrr_ci_fail_log before insert on public.grrr_review_log
  for each row execute function public.grrr_ci_fail_log();

set local role service_role;
do $test$
declare
  actor uuid := (select user_id from public.grrr_moderators where enabled);
  today date := (now() at time zone 'America/Chicago')::date;
  n integer;
  cat text;
  cond text;
  note text;
  expected text;
  patch jsonb;
  p jsonb;
  result jsonb;
  sid uuid;
  target uuid;
  photo uuid;
  ver uuid;
begin
  -- Starting the feature cannot release the backlog or touch pilot inserts.
  assert public.grrr_enqueue(public.grrr_ci_report(135))='queued';
  update public.grrr_intake_control set auto_review_enabled=true where singleton;
  p := public.grrr_ci_report(136);
  insert into public.grrr_pending(segment_id,observed_on,category,condition,position,description,activity,severity,fingerprint,flags)
    values(p->>'segment_id',today,'surface','unknown',p->>'position',p->>'description','other','unknown',
           p->>'fingerprint',array['moderator_pilot']);
  assert (select count(*)=2 from public.grrr_pending where status='pending');
  assert not exists(select from public.grrr_published);
  assert not exists(select from public.grrr_review_log);
  assert public.grrr_enqueue(public.grrr_ci_report(140))='unknown_road';
  assert public.grrr_enqueue(public.grrr_ci_report(137,jsonb_build_object('observed_on',today+1)))='invalid_date';

  -- All six quick choices and two short notes. Day six is still eligible.
  for n,cat,cond,note in select * from (values
    (100,'surface','good','Good condition observed.'),
    (101,'surface','unknown','Road damage observed.'),
    (102,'drainage','unknown','Drainage issue observed.'),
    (103,'traffic','unknown','Heavy traffic observed.'),
    (104,'maintenance','unknown','Maintenance observed.'),
    (105,'safety','unknown','Safety issue observed.'),
    (106,'surface','unknown','Potholes'),
    (107,'maintenance','unknown','Road graded')
  ) cases loop
    p := public.grrr_ci_report(n,jsonb_build_object('category',cat,'condition',cond,'description',note,
      'observed_on',case when n=106 then today-6 else today end));
    if n=101 then p := p || '{"position":"37.608120, -100.500350 (Manual pin)"}'; end if;
    if n=102 then p := p || '{"position":"37.613120, -100.500014 (Current location)"}'; end if;
    assert public.grrr_enqueue(p)='queued', note;
    select id into strict sid from public.grrr_pending where fingerprint=p->>'fingerprint';
    assert (select status='published' and decided_at is not null and position=p->>'position'
      and description=note from public.grrr_pending where id=sid), note;
    assert (select category=cat and condition=cond and evidence_status='reported' and not has_approved_photo
      and source='Anonymous community observation · automated review' and position<>p->>'position'
      and description=rtrim(note,'.')||'.'
      from public.grrr_published where id=sid), note;
    assert (select outcome='published' and rule_version<>'' and reviewed_at is not null and audit_sample is not null
      from public.grrr_review_log where submission_id=sid), note;
    if n=100 then
      target := sid;
      assert (select position='37.603, -100.500 (Approximate road pin)' and description=note
        from public.grrr_published where id=target);
      assert public.grrr_enqueue(p)='duplicate';
    end if;
  end loop;
  result := public.grrr_edit_list(actor,'published',null);
  assert (select count(*)=2 from jsonb_array_elements(result->'records') rec
    where rec @> '{"auto_review":"published","audit_sample":true}');
  assert public.grrr_edit_list(gen_random_uuid(),'published',null)->>'error'='forbidden';

  -- An otherwise valid report must stay private if any one guard fails.
  for n,patch,expected in select * from (values
    (110,'{"flags":["sensitive_language"]}'::jsonb,'flags'),
    (111,'{"description":"Road damage observed. Call 620-555-0101"}','text'),
    (112,'{"description":"No potholes"}','text'),
    (113,'{"description":"Road graded"}','text'),
    (114,'{"description":"Potholes near my house"}','text'),
    (115,'{"description":"Potholes\nhttps://example.invalid"}','text'),
    (116,'{"condition":"good"}','text'),
    (117,'{"category":"other"}','text'),
    (118,'{"position":"Private driveway"}','location'),
    (119,'{"position":"37.698120, -100.500014 (Photo GPS) private note"}','location'),
    (120,'{"position":"37.703120, -100.500450 (Photo GPS)"}','location'), -- 40 m to the west
    (121,'{"position":"37.603120, -100.500014 (Photo GPS)"}','location'), -- different road
    (139,'{}','location'),
    (122,jsonb_build_object('observed_on',today-7),'date'),
    (123,jsonb_build_object('update_for',target,'update_kind','update'),'linked'),
    (124,jsonb_build_object('update_for',target,'update_kind','duplicate'),'linked'),
    (101,'{"description":"Potholes"}','duplicate'),
    (135,'{}','duplicate'), -- previously queued, still awaiting a moderator
    (131,'{"severity":"severe"}','text'),
    (132,'{"activity":"potholes"}','text'),
    (138,'{}','error')
  ) cases loop
    p := public.grrr_ci_report(n,patch);
    assert public.grrr_enqueue(p)='queued', p::text;
    select id into strict sid from public.grrr_pending where fingerprint=p->>'fingerprint';
    assert (select status='pending' and decided_at is null from public.grrr_pending where id=sid), p::text;
    assert not exists(select from public.grrr_published where id=sid), p::text;
    assert (select outcome=expected from public.grrr_review_log where submission_id=sid), p::text;
  end loop;

  -- Text can be visible while the attachment is reserved and throughout photo review.
  result := public.grrr_enqueue_photo(public.grrr_ci_report(125),700,repeat('b',64));
  assert result->>'status'='queued', result::text;
  photo := (result->>'photo_id')::uuid;
  select submission_id into strict sid from public.grrr_photo_evidence where id=photo and state='reserved';
  assert (select not has_approved_photo from public.grrr_published where id=sid);
  assert public.grrr_photo_public_key(sid) is null;
  assert public.grrr_photo_finalize(photo);
  assert (select state='pending' and reviewed_by is null from public.grrr_photo_evidence where id=photo);
  assert public.grrr_photo_public_key(sid) is null;
  assert (select not has_approved_photo from public.grrr_published where id=sid);
  assert public.grrr_review_photo(actor,photo,true,false,'Reviewed photo')='approved';
  assert public.grrr_photo_public_key(sid)=result->>'object_key';
  result := public.grrr_enqueue_photo(public.grrr_ci_report(126),700,repeat('b',64));
  assert result->>'status'='queued', result::text;
  select submission_id into strict sid from public.grrr_photo_evidence where id=(result->>'photo_id')::uuid;
  assert (select outcome='duplicate' from public.grrr_review_log where submission_id=sid);
  assert (select status='pending' from public.grrr_pending where id=sid);
  assert not exists(select from public.grrr_published where id=sid);

  -- Pause while eligible slots remain. Resuming never processes the paused submission.
  update public.grrr_intake_control set auto_review_enabled=false where singleton;
  assert public.grrr_enqueue(public.grrr_ci_report(127))='queued';
  update public.grrr_intake_control set auto_review_enabled=true where singleton;
  select id into strict sid from public.grrr_pending where segment_id='ng911:127' and status='pending';
  assert not exists(select from public.grrr_review_log where submission_id=sid);
  assert public.grrr_enqueue(public.grrr_ci_report(128))='queued';
  assert (select count(*)=10 from public.grrr_published);
  assert public.grrr_enqueue(public.grrr_ci_report(129))='queued';
  assert (select outcome='limited' and status='pending' from public.grrr_review_log l
    join public.grrr_pending s on s.id=l.submission_id where s.segment_id='ng911:129');
  assert (select count(*)=10 from public.grrr_review_log where outcome='published');
  assert not exists(select from public.grrr_decisions);

  -- A real moderator can correct an automatic publication without rewriting the original.
  select edit_version into strict ver from public.grrr_pending where id=target;
  select public.grrr_edit_fields(to_jsonb(v)) into strict p from public.grrr_published v where id=target;
  result := public.grrr_edit_save(actor,target,ver,'published','correct','Private audit note',true,
    p || '{"description":"Surface checked again."}');
  assert result->>'status'='published', result::text;
  assert (select description='Surface checked again.' and corrected_at is not null from public.grrr_published where id=target);
  assert (select description='Good condition observed.' from public.grrr_pending where id=target);
  assert (select outcome='published' from public.grrr_review_log where submission_id=target);
  update public.grrr_intake_control set enabled=false where singleton;
  assert public.grrr_enqueue(public.grrr_ci_report(130))='closed';
end;
$test$;

set local role anon;
do $visibility$
begin
  assert (select count(*)=10 from public.grrr_published);
  assert (select count(*)=1 from public.grrr_published where has_approved_photo);
  assert not exists(select from public.grrr_published v
    where to_jsonb(v)::text ~* 'private|555-0101|example.invalid|Photo GPS|compressed.jpg'
      or position !~ '^[0-9]{2}[.][0-9]{3}, -[0-9]{3}[.][0-9]{3} [(]Approximate road pin[)]$');
end;
$visibility$;
rollback;
