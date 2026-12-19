-- The gateway needs the actual new submission ID, even if the normal intake
-- rules published the text immediately. Replays never receive the prior ID.
create function public.grrr_enqueue_for_review(p jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 result text;
 sid uuid;
begin
 result:=public.grrr_enqueue(p);
 if result is distinct from 'queued' then return jsonb_build_object('status',result); end if;
 select id into strict sid from public.grrr_pending where fingerprint=p->>'fingerprint';
 return jsonb_build_object('status',result,'review_id',sid);
end $$;

-- A link selects one submission. Only the authenticated moderator's ID,
-- supplied by the backend, can authorize this read. Never follow a merged
-- submission to a different record or substitute another item from the queue.
create function public.grrr_review_item(p_actor uuid,p_id uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 item jsonb;
 photo jsonb;
begin
 if not exists(select from public.grrr_moderators where user_id=p_actor and enabled) then
  return '{"error":"forbidden"}';
 end if;

 -- Match grrr_edit_list without its page boundary. grrr_edit_record selects
 -- the public fields for published rows and the current draft for pending ones.
 select public.grrr_edit_record(s.id) ||
  jsonb_build_object('auto_review',l.outcome,'audit_sample',coalesce(l.audit_sample,false)) ||
  case when s.status='pending' then jsonb_build_object('analysis',public.grrr_private_analysis(s.id)) else '{}'::jsonb end ||
  case when s.update_for is not null then jsonb_build_object('update_for',s.update_for,'update_kind',s.update_kind,
    'target',public.grrr_edit_record(s.update_for)) else '{}'::jsonb end
 into item from public.grrr_pending s left join public.grrr_review_log l on l.submission_id=s.id
 where s.id=p_id and s.status in ('pending','published');

 -- Same fields as grrr_photo_queue. The unique pending compressed image is
 -- still fetched through the existing authenticated preview endpoint.
 if item is not null then
  select to_jsonb(q) into photo from (
   select e.id,e.submission_id,e.kind,e.byte_count,e.created_at,e.expires_at,item->>'status' as parent_status,
    item->>'segment_id' as segment_id,item->>'observed_on' as observed_on,item->>'road_name' as road_name,
    item->>'description' as description,(item->>'has_approved_photo')::boolean as has_approved_photo
   from public.grrr_photo_evidence e where e.submission_id=p_id and e.kind='compressed'
    and e.state='pending' and e.expires_at>now() and e.retired_at is null
  ) q;
 end if;
 return jsonb_build_object('record',item,'photo',photo);
end $$;

revoke all on function public.grrr_enqueue_for_review(jsonb),public.grrr_review_item(uuid,uuid)
 from public,anon,authenticated;
grant execute on function public.grrr_enqueue_for_review(jsonb),public.grrr_review_item(uuid,uuid)
 to service_role;
