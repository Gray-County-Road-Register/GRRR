-- Expose only an approved-photo availability flag, not private storage keys.
alter table public.grrr_published add column has_approved_photo boolean not null default false;
create function public.grrr_sync_public_photo_flag() returns trigger language plpgsql security invoker set search_path='' as $$
declare sid uuid;
begin
 sid:=case when tg_op='DELETE' then old.submission_id else new.submission_id end;
 update public.grrr_published p set has_approved_photo=exists(select 1 from public.grrr_photo_evidence e where e.submission_id=p.id and e.kind='compressed' and e.state='approved' and e.expires_at is null) where p.id=sid;
 return null;
end; $$;
revoke all on function public.grrr_sync_public_photo_flag() from public,anon,authenticated;
grant execute on function public.grrr_sync_public_photo_flag() to service_role;
create trigger grrr_sync_public_photo_flag after insert or update of state,expires_at or delete on public.grrr_photo_evidence for each row execute function public.grrr_sync_public_photo_flag();
update public.grrr_published p set has_approved_photo=exists(select 1 from public.grrr_photo_evidence e where e.submission_id=p.id and e.kind='compressed' and e.state='approved' and e.expires_at is null);
