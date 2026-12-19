-- A moderator can review their own normalized, newly uploaded image directly
-- in a published report. A separate pending image keeps its place in Photos.
-- Rotate the edit version for approvals through either path so a second editor
-- cannot unknowingly replace a picture approved after the editor was opened.
create or replace function public.grrr_sync_public_photo_flag()
returns trigger language plpgsql security invoker set search_path='' as $$
declare sid uuid;
begin
 sid:=case when tg_op='DELETE' then old.submission_id else new.submission_id end;
 if tg_op='UPDATE' and new.kind='compressed' and new.state='approved' and old.state<>'approved' then
   update public.grrr_pending set edit_version=gen_random_uuid() where id=sid;
 end if;
 update public.grrr_published p set has_approved_photo=exists(
  select 1 from public.grrr_photo_evidence e where e.submission_id=p.id and e.kind='compressed'
   and e.state='approved' and e.expires_at is null and e.retired_at is null) where p.id=sid;
 return null;
end $$;

create function public.grrr_edit_approve_upload(
 p_actor uuid,p_id uuid,p_version uuid,p_photo uuid,p_reviewed boolean
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 checked jsonb; old_id uuid; new_version uuid;
 note constant text:='Moderator approved the uploaded photo from the report preview.';
begin
 checked:=public.grrr_edit_check(p_actor,p_id,p_version,'published');
 if checked ? 'error' then return checked; end if;
 if p_reviewed is not true then return '{"error":"invalid"}'; end if;
 if not exists(select from public.grrr_intake_control where singleton and photo_enabled) then
   return '{"error":"photo_upload_closed"}';
 end if;
 if not exists(select from public.grrr_published where id=p_id) then return '{"error":"stale"}'; end if;
 -- The authenticated handler supplies this ID from its own reservation, only
 -- after Storage acknowledged the bytes. Residents have no uploaded_by ID.
 perform 1 from public.grrr_photo_evidence
 where id=p_photo and submission_id=p_id and uploaded_by=p_actor and kind='compressed'
   and state='reserved' and expires_at>clock_timestamp() and retired_at is null
   and transferred_from is null and object_key=p_photo::text||'/compressed.jpg' for update;
 if not found then return '{"error":"stale"}'; end if;

 -- Keep the unique current-image constraint throughout the atomic swap.
 update public.grrr_photo_evidence set retired_at=clock_timestamp()
  where submission_id=p_id and kind='compressed' and state='approved'
    and expires_at is null and retired_at is null returning id into old_id;
 update public.grrr_photo_evidence set state='approved',expires_at=null,reviewed_by=p_actor,
   reviewed_at=clock_timestamp(),review_reason=note,preserve_original=false where id=p_photo;
 update public.grrr_published set corrected_at=clock_timestamp() where id=p_id;
 select edit_version into strict new_version from public.grrr_pending where id=p_id;
 if new_version=p_version or public.grrr_photo_public_key(p_id) is distinct from p_photo::text||'/compressed.jpg' then
  raise exception 'Could not confirm approved photo';
 end if;
 insert into public.grrr_observation_revisions(submission_id,actor,event,reason,previous,replacement)
 values (p_id,p_actor,'attach','Uploaded in the published report editor.',null,jsonb_build_object('photo',p_photo)),
        (p_id,p_actor,'approve_photo',note,jsonb_build_object('retired',old_id),jsonb_build_object('photo',p_photo));
 return jsonb_build_object('status','approved','version',new_version,'has_pending_photo',
   exists(select 1 from public.grrr_photo_evidence e where e.submission_id=p_id and e.kind='compressed'
     and e.state='pending' and e.expires_at>now()));
end $$;
revoke all on function public.grrr_edit_approve_upload(uuid,uuid,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.grrr_edit_approve_upload(uuid,uuid,uuid,uuid,boolean) to service_role;
