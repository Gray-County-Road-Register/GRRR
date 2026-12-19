-- Only a moderator's explicit approval can merge a linked suggestion and
-- publish its previewed photo. Both actions commit in the same transaction.
create function public.grrr_approve_update(
 p_actor uuid,p_id uuid,p_version uuid,p_target_id uuid,p_target_version uuid,
 p_photo uuid,p_reviewed boolean,p_fields jsonb
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 checked jsonb;
 proposal public.grrr_pending%rowtype;
 expected jsonb;
 incoming uuid;
 image_key text;
 stock_photo boolean;
 note text;
begin
 -- Use the same parent lock order as grrr_edit_merge. Check the original
 -- link before allowing the caller to specify which report will be updated.
 checked:=public.grrr_edit_check(p_actor,p_id,p_version,'pending');
 if checked ? 'error' then return checked; end if;
 select * into strict proposal from public.grrr_pending where id=p_id;
 if p_reviewed is not true or p_target_id is null or p_target_id=p_id
    or proposal.update_for is distinct from p_target_id then
  return '{"error":"invalid"}';
 end if;
 checked:=public.grrr_edit_check(p_actor,p_target_id,p_target_version,'published');
 if checked ? 'error' then return checked; end if;

 -- A photo can be rejected or expire without changing the report revision.
 -- Bind the click to the exact pending image, including the absence of one.
 select id,object_key into incoming,image_key from public.grrr_photo_evidence
 where submission_id=p_id and kind='compressed' and state='pending'
   and expires_at>now() for update;
 stock_photo:=proposal.description='Additional photo of the reported condition.';
 if incoming is distinct from p_photo or
    (incoming is null and (proposal.update_kind='photo' or stock_photo)) then
  return '{"error":"stale"}';
 end if;
 if exists(select from public.grrr_photo_evidence where submission_id=p_id
   and kind='original' and state in ('reserved','pending') and expires_at>now()) then
  return '{"error":"busy"}';
 end if;

 -- A photo or duplicate keeps the existing public details. The resident's
 -- note stays in private history. A saved, reviewed draft takes precedence.
 expected:=case
  when proposal.review_draft is not null then proposal.review_draft
  when proposal.update_kind in ('photo','duplicate') or stock_photo then
    public.grrr_edit_fields(public.grrr_edit_record(p_target_id))
  else public.grrr_edit_fields(to_jsonb(proposal))
 end;
 if p_fields is null or p_fields is distinct from expected then return '{"error":"invalid"}'; end if;
 note:=case when incoming is null then 'Moderator approved the linked update.'
            else 'Moderator approved the linked update and its previewed photo.' end;

 -- Treat a failed post-merge check as an exception so even the merge, the
 -- retirement of any prior photo, and the audit writes roll back together.
 begin
  checked:=public.grrr_edit_merge(p_actor,p_id,p_version,p_target_id,p_target_version,note,true,expected);
  if checked->>'status' is distinct from 'merged' then
   raise exception using errcode='GX002', message='The update was not merged.';
  end if;
  if incoming is not null then
   if not exists(select from public.grrr_photo_evidence where id=incoming
       and transferred_from=p_id and submission_id=p_target_id and state='pending'
       and expires_at>clock_timestamp() and retired_at is null) then
    raise exception using errcode='GX001', message='The previewed photo changed.';
   end if;
   if public.grrr_review_photo(p_actor,incoming,true,false,note) is distinct from 'approved' then
    raise exception using errcode='GX001', message='The photo review failed.';
   end if;
   if public.grrr_photo_public_key(p_target_id) is distinct from image_key then
    raise exception using errcode='GX001', message='The previewed photo was not published.';
   end if;
  end if;
 exception
  when sqlstate 'GX001' then return '{"error":"stale"}';
  when sqlstate 'GX002' then
   if checked->>'error' in ('forbidden','busy','stale','invalid') then return checked; end if;
   return '{"error":"invalid"}';
 end;
 return '{"status":"approved"}';
end $$;
revoke all on function public.grrr_approve_update(uuid,uuid,uuid,uuid,uuid,uuid,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.grrr_approve_update(uuid,uuid,uuid,uuid,uuid,uuid,boolean,jsonb) to service_role;
