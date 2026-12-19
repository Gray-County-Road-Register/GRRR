-- Version 2. No backfill. Keep the original literal vocabulary as a fallback.
-- Topic matches are advisory and can only *prevent* automatic publication.
create function public.grrr_text_topic(note text)
returns text language sql immutable strict security invoker set search_path='' as $$
 select case
  when note collate "C" ~* '\m(rcp|culverts?|pipes?|drainpipes?|cmp|crossings? pipes?)\M' then 'pipe'
  when note collate "C" ~* '\m(pot ?holes?|chuckholes?)\M' then 'pothole'
  when note collate "C" ~* '\m(washboard(s|ing|ed)?|corrugations?)\M' then 'washboard'
  when note collate "C" ~* '\m(stop signs?|signs?)\M' then 'sign'
  when note collate "C" ~* '\m(flood(ed|ing)?|standing water|water over)\M' then 'water'
  when note collate "C" ~* '\m(ruts?|rutted|rutting)\M' then 'ruts'
  when note collate "C" ~* '\m(traffic|hauling)\M' then 'traffic'
  when note collate "C" ~* '\m(grader|grading|graded|bladed|blading)\M' then 'grading'
 end
$$;

-- Each complete clause must express one unambiguous road observation.
-- Outputs are constants, never input fragments, addresses or names.
create function public.grrr_road_clause(phrase text)
returns text[] language plpgsql immutable strict security invoker set search_path='' as $$
declare
 p text := btrim(phrase);
 label text;
 c text;
begin
 -- Allow common leading and trailing modifiers only within specific rules.
 if p ~ '^(there (are|were) |i (saw|noticed) |(the )?road has )?(several |many |multiple |a few |some )?(pot ?holes|chuckholes)( (in|on) (the )?road)?$'
    then return array['surface','unknown','Potholes observed.'];
 elsif p ~ '^(there (is|was) |i (saw|noticed) )?a pot ?hole( (in|on) (the )?road)?$' then
  return array['surface','unknown','Pothole observed.'];
 elsif p ~ '^((the )?road (is |was |looks |feels |has become )?)?(very |extremely |really )?rough( road)?$' then
  return array['surface','unknown',case when p ~ '(very|extremely|really)' then 'Very rough road.' else 'Rough road.' end];
 elsif p ~ '^((the )?road (is |was |has )?)?(badly |extremely |very |heavy |severe )?(wash ?board(ed|ing|s)?|corrugations)( (in|on) (the )?road)?$' then
  return array['surface','unknown','Washboarding observed.'];
 elsif p ~ '^((the )?road (is |was |has )?)?(badly |very |deep |heavy )?(rutted|ruts|rutting)( (in|on) (the )?road)?$' then
  return array['surface','unknown',case when p ~ 'deep ' then 'Deep ruts.' else 'Rutting observed.' end];
 elsif p ~ '^((the )?road (is|was) (very |really )?muddy|mud (on|in) (the )?road)$' then
  return array['surface','unknown','Muddy road.'];
 elsif p ~ '^(there is )?(a lot of )?loose gravel (on|in) (the )?road$' then
  return array['surface','unknown','Loose gravel on the road.'];
 elsif p ~ '^(the |this )?road (is |was |looks |feels )?(very |really )?(smooth|in good (shape|condition))$' then
  return array['surface','good',case when p like '%smooth' then 'Smooth road.' else 'Good road condition.' end];
 elsif p ~ '^(the |a )?(rcp|reinforced concrete pipe|culvert|concrete (pipe|culvert)|drainage pipe|rcp culvert) (has |has an |has some )?(issues?|problems?|damage)$' then
  return array['drainage','unknown',case when p ~ '^(the |a )?(rcp|reinforced concrete pipe)' then 'Reinforced concrete pipe issue reported.' else 'Culvert or drainage pipe issue reported.' end];
 elsif p ~ '^(the |a )?(rcp|reinforced concrete pipe|concrete pipe|pipe|culvert|rcp culvert) ((is |has been )?(coming apart|separating|separated|pulling apart) at (the )?joints?|joint separation|joints? (are |is )?(separating|separated|coming apart))$' then
  return array['drainage','unknown','Pipe joint separation reported.'];
 elsif p ~ '^(the |a )?(rcp|culvert|rcp culvert|drainage pipe|drainpipe|pipe) (is |was )?(clogged|blocked|plugged)( up)?$' then
  return array['drainage','unknown','Blocked culvert or drainage pipe.'];
 elsif p ~ '^(the |a )?(rcp|culvert|rcp culvert|drainage pipe|drainpipe|pipe) (is |was )?(broken|damaged|cracked|crushed|washed out|collapsed)$' then
  return array['drainage','unknown','Culvert or drainage pipe damage reported.'];
 elsif p ~ '^(there is |there was )?(standing water|water (is |was )?standing) (on|in) (the )?road(way)?$' then
  return array['drainage','unknown','Standing water on the road.'];
 elsif p ~ '^(there is |there was )?(standing water|water (is |was )?standing) in (the )?ditch$' then
  return array['drainage','unknown','Standing water in the ditch.'];
 elsif p ~ '^water (is |was )?(running |flowing )?(over|across) (the )?road(way)?$' then
  return array['drainage','unknown','Water over the road.'];
 elsif p ~ '^((the |this )?road (was |has been |is |just |was just |has just been )?(recently )?(graded|bladed)|grading (seen|observed))( today| this morning| this afternoon)?$' then
  return array['maintenance','unknown','Road grading observed.'];
 elsif p ~ '^(the |a )?grader (was |is )?(working|grading|blading)( (on )?(the )?road)?$' then
  return array['maintenance','unknown','Grader working.'];
 elsif p ~ '^(fresh |new )?gravel (was |has been )?(added|placed|spread)( (on|to) (the )?road)?( today)?$' then
  return array['maintenance','unknown',case when p like '%spread%' then 'Gravel spread.' else 'Gravel added.' end];
 elsif p ~ '^(the |a )?stop sign (is |was |has been )?(down|knocked down|blown down)$' then
  return array['safety','unknown','Stop sign down.'];
 elsif p ~ '^(the |a )?stop sign (is |was )?missing$' then
  return array['safety','unknown','Missing stop sign.'];
 elsif p ~ '^(there (is|was) )?(heavy|increased|lots of|a lot of) truck traffic( (on|along) (the )?road)?( today)?$' then
  return array['traffic','unknown',case when p like '%increased%' then 'Increased truck traffic.' else 'Heavy truck traffic.' end];
 end if;
 foreach c in array array['surface','drainage','maintenance','traffic','safety'] loop
  label:=public.grrr_review_phrase(c,'unknown',p);
  if label is not null then return array[c,'unknown',label]; end if;
 end loop;
 label:=public.grrr_review_phrase('surface','good',p);
 if label is not null then return array['surface','good',label]; end if;
 return null;
end $$;

-- Exact original wording wins when already permitted. Otherwise parse at most
-- two complete clauses of the same type. No partial release of a longer report.
create function public.grrr_analyze_text(p_category text,p_condition text,p_description text)
returns jsonb language plpgsql immutable strict security invoker set search_path='' as $$
declare
 clean text;
 parts text[];
 part text;
 parsed text[];
 c text; k text;
 label text;
 topic text;
 reason text := 'unrecognized';
 accepted boolean := false;
begin
 label:=public.grrr_review_phrase(p_category,p_condition,p_description);
 if label is not null then
  return jsonb_build_object('reason','routine','category',p_category,'condition',p_condition,'description',label);
 end if;
 clean:=lower(regexp_replace(btrim(p_description),' +',' ','g') collate "C");
 if length(p_description) between 3 and 180 and clean collate "C" ~ '^[a-z]+( |, |[.] |[a-z])*[.]?$' then
  clean:=regexp_replace(clean,'[.]$','');
  parts:=regexp_split_to_array(clean,'(, and | and |, |[.] )');
  if cardinality(parts) between 1 and 2 then
   accepted:=true;
   foreach part in array parts loop
    parsed:=public.grrr_road_clause(part);
    if parsed is null or (c is not null and (c<>parsed[1] or k<>parsed[2] or label=parsed[3])) then
     accepted:=false; exit;
    end if;
    c:=parsed[1]; k:=parsed[2];
    label:=concat_ws(' ',label,parsed[3]);
   end loop;
  end if;
 end if;
 if accepted then
  -- A broad "Other" choice can be clarified only by a specific condition.
  -- A conflict with an explicit type stays private, including good vs damage.
  if p_category='other' and p_condition='unknown' and
      clean !~ '^(good condition|road damage|drainage issue|maintenance|safety issue)( observed)?$' then
   reason:='routine';
  elsif c=p_category and k=p_condition then reason:='routine';
  else reason:='mismatch'; end if;
 else
  c:=null; k:=null; label:=null;
  topic:=public.grrr_text_topic(clean);
  -- Detailed, causal or ambiguous accounts can only receive a private hint.
  -- Never suggest a positive assertion when a qualifier challenges the claim.
  if topic is not null then
   reason:='detail';
   c:=case when topic in ('pipe','water') then 'drainage' when topic='sign' then 'safety'
     when topic='grading' then 'maintenance' when topic='traffic' then 'traffic' else 'surface' end;
   k:='unknown';
   if topic='pipe' and clean !~ '\m(no|not|never|without|fixed|resolved|repaired|clear|maybe|possibly|unsure|might|could|would|may)\M|[?]|''t\M' then
    label:=case
      when clean ~ '\m(separating|separated|separation)\M' and clean ~ '\mjoints?\M'
        then 'Pipe joint separation reported.'
      when clean ~ '\m(cracked|broken|damaged|crushed|collapsed)\M'
        then 'Culvert or drainage pipe damage reported.'
      when clean ~ '\m(clogged|blocked|plugged)\M'
        then 'Possible blockage in a culvert or drainage pipe.'
     end;
   end if;
  end if;
 end if;
 return jsonb_build_object('reason',reason,'category',c,'condition',k,'description',label);
end $$;

-- The same day and road plus either the original category, inferred category,
-- or a shared topic. A topic never merges or publishes a record on its own.
create function public.grrr_text_matches(p_id uuid, inferred text)
returns jsonb language sql stable security invoker set search_path='' as $$
 with s as (
  select segment_id,observed_on,category,public.grrr_text_topic(description) as topic
  from public.grrr_pending where id=p_id
 ), candidates as (
  select v.id, v.category, public.grrr_text_topic(v.description) as topic, true as visible, null::text as pending_category
   from s join public.grrr_published v using(segment_id,observed_on) where v.id<>p_id
  union all
  select p.id, p.category, public.grrr_text_topic(p.description), false,
    case when p.category='other' then public.grrr_analyze_text(p.category,p.condition,p.description)->>'category' end
   from s join public.grrr_pending p using(segment_id,observed_on) where p.id<>p_id and p.status='pending'
 ), matches as (
  select a.id,a.visible,(s.topic=a.topic) as shared_topic from s cross join candidates a
   where a.category in (s.category,inferred) or a.pending_category in (s.category,inferred) or a.topic=s.topic
 )
 select jsonb_build_object('possible_duplicate',exists(select from matches),
  'related_id',(select id from matches where visible order by shared_topic desc nulls last,id limit 1))
$$;

-- Older pending reports get the same comparison without a write. Keep the
-- original submission, saved draft, moderator selection and decisions intact.
create function public.grrr_private_analysis(p_id uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 info jsonb;
begin
 select public.grrr_analyze_text(s.category,s.condition,s.description) into info
  from public.grrr_pending s where s.id=p_id and s.status='pending' and s.update_for is null
  and s.review_draft is null and cardinality(s.flags)=0;
 if info is null then return null; end if;
 return info || public.grrr_text_matches(p_id,info->>'category');
exception when others then return null;
end $$;

revoke all on function public.grrr_text_topic(text), public.grrr_road_clause(text),
 public.grrr_analyze_text(text,text,text),public.grrr_text_matches(uuid,text),public.grrr_private_analysis(uuid)
 from public,anon,authenticated;
grant execute on function public.grrr_text_topic(text), public.grrr_road_clause(text),
 public.grrr_analyze_text(text,text,text),public.grrr_text_matches(uuid,text),public.grrr_private_analysis(uuid)
 to service_role;
alter table public.grrr_review_log alter column rule_version set default 'road-text-v2';

CREATE OR REPLACE FUNCTION public.grrr_enqueue(p jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare c public.grrr_intake_control%rowtype;
declare day date := (now() at time zone 'UTC')::date;
submitted public.grrr_pending%rowtype;
outcome_code text; safe_text text; safe_position text;
auto_count integer; analysis jsonb; public_category text; public_condition text;
begin
 select * into c from public.grrr_intake_control where singleton for update;
 if not found or not c.enabled then return 'closed'; end if;
 if c.daily_date <> day then
   update public.grrr_intake_control set daily_date=day,daily_count=0 where singleton;
   c.daily_count := 0;
 end if;
 if c.daily_count >= c.daily_limit then return 'capacity'; end if;
 if not exists(select 1 from public.grrr_roads where segment_id=p->>'segment_id' and active) then return 'unknown_road'; end if;
 if (p->>'observed_on')::date > (now() at time zone 'America/Chicago')::date then return 'invalid_date'; end if;
 if (p ? 'update_for')<>(p ? 'update_kind') then return 'invalid_update'; end if;
 if p ? 'update_for' and (
  p->>'update_kind' is null or p->>'update_kind' not in ('update','duplicate','photo','resolved')
  or not exists(select 1 from public.grrr_published where id::text=p->>'update_for')
 ) then return 'invalid_update'; end if;
 insert into public.grrr_pending(update_for,update_kind,segment_id,observed_on,category,condition,position,description,activity,severity,fingerprint,flags)
 values((p->>'update_for')::uuid,p->>'update_kind',p->>'segment_id',(p->>'observed_on')::date,p->>'category',p->>'condition',p->>'position',p->>'description',p->>'activity',p->>'severity',p->>'fingerprint',array(select jsonb_array_elements_text(p->'flags')))
 on conflict(fingerprint) do nothing returning * into submitted;
 if not found then return 'duplicate'; end if;
 update public.grrr_intake_control set daily_count=daily_count+1 where singleton;
 -- The intake singleton lock also serializes duplicate and daily counters.
 -- Only the just-inserted row from public intake is eligible. Pilot imports,
 -- existing submissions, edits and photo approvals never invoke this path.
 if c.auto_review_enabled then
  begin
   if submitted.update_for is not null or submitted.update_kind is not null then outcome_code:='linked';
   elsif cardinality(submitted.flags)<>0 or submitted.review_draft is not null then outcome_code:='flags';
   elsif submitted.observed_on < (now() at time zone 'America/Chicago')::date-6
     or (submitted.observed_on <> (now() at time zone 'America/Chicago')::date
      and submitted.description collate "C" ~* '\m(today|this +(morning|afternoon))\M') then outcome_code:='date';
   elsif submitted.activity<>'other' or submitted.severity<>'unknown' then outcome_code:='text';
   else
    analysis:=public.grrr_analyze_text(submitted.category,submitted.condition,submitted.description);
    public_category:=analysis->>'category'; public_condition:=analysis->>'condition'; safe_text:=analysis->>'description';
    if analysis->>'reason' is distinct from 'routine' or safe_text is null or public_category is null or public_condition is null
     then outcome_code:='text';
    else
     safe_position:=public.grrr_review_position(submitted.segment_id,submitted.position);
     if safe_position is null then outcome_code:='location';
     elsif (public.grrr_text_matches(submitted.id,public_category)->>'possible_duplicate')::boolean is distinct from false
        or exists(select 1 from public.grrr_photo_evidence e where e.sha256=p->>'_review_photo_sha')
     then outcome_code:='duplicate';
     else
      select count(*) into auto_count from public.grrr_review_log l where l.outcome='published'
       and l.reviewed_at >= (day::timestamp at time zone 'UTC');
      if auto_count>=10 then outcome_code:='limited';
      else
       insert into public.grrr_published(id,segment_id,observed_on,category,condition,position,description,
         activity,severity,evidence_status,source,has_approved_photo)
        values(submitted.id,submitted.segment_id,submitted.observed_on,public_category,public_condition,
         safe_position,safe_text,submitted.activity,submitted.severity,'reported',
         'Anonymous community observation · automated review',false);
       update public.grrr_pending set status='published',decided_at=now(),edit_version=gen_random_uuid()
        where id=submitted.id and status='pending';
       if not found then raise exception 'Unavailable intake'; end if;
       outcome_code:='published';
      end if;
     end if;
    end if;
   end if;
   -- The first publication of the day and every fifth after it are marked for a spot check.
   insert into public.grrr_review_log(submission_id,outcome,audit_sample)
    values(submitted.id,outcome_code,outcome_code='published' and mod(coalesce(auto_count,0),5)=0);
  exception when others then
   -- The subtransaction rolls back all publication changes together. A broken
   -- log must not drop the original submission or lead to unlogged release.
   begin
    insert into public.grrr_review_log(submission_id,outcome) values(submitted.id,'error');
   exception when others then null;
   end;
  end;
 end if;
 return 'queued';
end; $function$;

-- Show the decision reason only to authenticated, enabled moderators.
CREATE OR REPLACE FUNCTION public.grrr_edit_list(p_actor uuid, p_status text, p_before uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare cursor_date timestamptz; page jsonb;
begin
 if not exists(select 1 from public.grrr_moderators where user_id=p_actor and enabled) then return '{"error":"forbidden"}'; end if;
 if p_status is null or p_status not in ('pending','published') then return '{"error":"invalid"}'; end if;
 if p_before is not null then
  select case when p_status='pending' then received_at else decided_at end into cursor_date from public.grrr_pending where id=p_before;
  if cursor_date is null then return '{"error":"stale"}'; end if;
 end if;
 select coalesce(jsonb_agg(public.grrr_edit_record(s.id) ||
    jsonb_build_object('auto_review',l.outcome,'audit_sample',coalesce(l.audit_sample,false)) ||
    case when p_status='pending' then jsonb_build_object('analysis',public.grrr_private_analysis(s.id)) else '{}'::jsonb end ||
    case when s.update_for is not null then jsonb_build_object('update_for',s.update_for,'update_kind',s.update_kind,
     'target',public.grrr_edit_record(s.update_for)) else '{}'::jsonb end order by s.sort_time desc,s.id desc),'[]'::jsonb)
 into page from (
   select id,update_for,update_kind,case when p_status='pending' then received_at else decided_at end sort_time
   from public.grrr_pending where status=p_status and
    (p_before is null or (case when p_status='pending' then received_at else decided_at end,id)<(cursor_date,p_before))
   order by sort_time desc,id desc limit 26) s left join public.grrr_review_log l on l.submission_id=s.id;
 return jsonb_build_object('records',case when jsonb_array_length(page)>25 then page-25 else page end,
  'next',case when jsonb_array_length(page)>25 then page->24->>'id' end);
end $function$;
