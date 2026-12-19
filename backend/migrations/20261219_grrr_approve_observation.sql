-- A single moderator decision publishes a new report and its previewed JPEG.
-- Continue using both existing approval paths and their private audit history.
create function public.grrr_approve_observation(
 p_actor uuid,p_id uuid,p_version uuid,p_photo uuid,p_reviewed boolean,p_fields jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 checked jsonb;
 image_key text;
 note constant text:='Moderator approved the new observation and its previewed photo.';
begin
 -- Match the parent-first locking order used by uploads and photo decisions.
 checked:=public.grrr_edit_check(p_actor,p_id,p_version,'pending');
 if checked ? 'error' then return checked; end if;
 if p_reviewed is not true or p_fields is null or exists(
   select from public.grrr_pending where id=p_id and update_for is not null
 ) then return '{"error":"invalid"}'; end if;

 -- The photo can change, expire or be rejected without a new report version.
 select object_key into image_key from public.grrr_photo_evidence
 where id=p_photo and submission_id=p_id and kind='compressed' and state='pending'
   and expires_at>clock_timestamp() and retired_at is null and transferred_from is null
 for update;
 if not found then return '{"error":"stale"}'; end if;
 if exists(select from public.grrr_photo_evidence where submission_id=p_id
   and kind='compressed' and state='reserved' and expires_at>clock_timestamp()) then
  return '{"error":"busy"}';
 end if;

 -- An exception in this block rolls back the report, photo, and both audit
 -- writes before returning an error. No intermediate public state is visible.
 begin
  checked:=public.grrr_edit_save(p_actor,p_id,p_version,'pending','publish',note,true,p_fields);
  if checked->>'status' is distinct from 'published' then
   raise exception using errcode='GO001', message='Observation publication failed.';
  end if;
  if not exists(select from public.grrr_photo_evidence where id=p_photo and submission_id=p_id
       and state='pending' and expires_at>clock_timestamp()) then
   raise exception using errcode='GO002', message='The previewed photo changed.';
  end if;
  if public.grrr_review_photo(p_actor,p_photo,true,false,note) is distinct from 'approved' then
   raise exception using errcode='GO002', message='The previewed photo could not be approved.';
  end if;
  -- Photo review normally marks a correction. Both items are appearing for
  -- the first time, so retain only the initial publication timestamp.
  update public.grrr_published v set corrected_at=null
   where v.id=p_id and v.has_approved_photo and public.grrr_edit_fields(to_jsonb(v))=p_fields;
  if not found or public.grrr_photo_public_key(p_id) is distinct from image_key then
   raise exception using errcode='GO002', message='Publication did not match the preview.';
  end if;
 exception
  when sqlstate 'GO002' then return '{"error":"stale"}';
  when sqlstate 'GO001' then
   if checked->>'error' in ('forbidden','busy','stale','invalid','unknown_road') then return checked; end if;
   return '{"error":"invalid"}';
 end;
 return '{"status":"approved"}';
end $$;
revoke all on function public.grrr_approve_observation(uuid,uuid,uuid,uuid,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.grrr_approve_observation(uuid,uuid,uuid,uuid,boolean,jsonb) to service_role;

-- Text may have been published by automatic review. This action only adds
-- the first photo. It cannot replace a public image that appeared meanwhile.
create function public.grrr_approve_first_photo(
 p_actor uuid,p_id uuid,p_photo uuid,p_reviewed boolean,p_fields jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 image_key text;
 note constant text:='Moderator approved the first photo on the published observation.';
begin
 if not exists(select from public.grrr_moderators where user_id=p_actor and enabled) then
  return '{"error":"forbidden"}';
 end if;
 if p_reviewed is not true or p_fields is null then return '{"error":"invalid"}'; end if;
 perform 1 from public.grrr_pending where id=p_id and status='published' for update;
 if not found then return '{"error":"stale"}'; end if;
 perform 1 from public.grrr_published v where v.id=p_id and v.has_approved_photo is false
   and p_fields=jsonb_build_object('segment_id',v.segment_id,'observed_on',v.observed_on,'description',v.description)
   for update;
 if not found or public.grrr_photo_public_key(p_id) is not null then return '{"error":"stale"}'; end if;
 select object_key into image_key from public.grrr_photo_evidence
   where id=p_photo and submission_id=p_id and kind='compressed' and state='pending'
    and expires_at>clock_timestamp() and retired_at is null for update;
 if not found then return '{"error":"stale"}'; end if;
 begin
  if public.grrr_review_photo(p_actor,p_photo,true,false,note) is distinct from 'approved' then
   raise exception using errcode='GO003', message='Photo is no longer pending.';
  end if;
  if public.grrr_photo_public_key(p_id) is distinct from image_key then
   raise exception using errcode='GO003', message='The photo was not published.';
  end if;
 exception when sqlstate 'GO003' then return '{"error":"stale"}';
 end;
 return '{"status":"approved"}';
end $$;
revoke all on function public.grrr_approve_first_photo(uuid,uuid,uuid,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.grrr_approve_first_photo(uuid,uuid,uuid,boolean,jsonb) to service_role;
