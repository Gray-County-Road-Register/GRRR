-- Private attachment lifecycle metadata. No public storage permission is granted.
create table public.grrr_photo_evidence (
 id uuid primary key default gen_random_uuid(),
 submission_id uuid not null references public.grrr_pending(id) on delete restrict,
 kind text not null check(kind in ('compressed','original')),
 object_key text not null unique check(object_key ~ '^[0-9a-f-]{36}/(compressed|original)\.jpg$'),
 byte_count integer not null check(byte_count between 1 and 12582912),
 sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),
 state text not null default 'reserved' check(state in ('reserved','pending','approved','rejected','deleting','deleted')),
 created_at timestamptz not null default now(),
 expires_at timestamptz default now()+interval '30 days',
 preserve_original boolean not null default false check(not preserve_original or kind='original'),
 reviewed_by uuid,
 reviewed_at timestamptz,
 review_reason text check(length(review_reason)<=300),
 unique(submission_id,kind),
 check(kind='original' or byte_count<=512000),
 check(object_key=submission_id::text||'/'||kind||'.jpg'),
 check(expires_at is not null or (state='approved' and (kind='compressed' or preserve_original)))
);
alter table public.grrr_photo_evidence enable row level security;
revoke all on public.grrr_photo_evidence from public,anon,authenticated;
grant select,insert,update on public.grrr_photo_evidence to service_role;
create index grrr_photo_expiration_idx on public.grrr_photo_evidence(expires_at) where state in ('reserved','pending','approved','rejected','deleting');
-- Approval requires a published parent and a separately authorized reviewer.
create function public.grrr_review_photo(p_actor uuid,p_id uuid,p_approve boolean,p_preserve boolean,p_reason text) returns text
language plpgsql security invoker set search_path='' as $$
declare photo public.grrr_photo_evidence%rowtype;
declare parent_status text;
begin
 if not exists(select 1 from public.grrr_moderators where user_id=p_actor and enabled) then return 'forbidden'; end if;
 if p_reason is null or length(trim(p_reason)) not between 1 and 300 or p_approve is null or p_preserve is null then return 'invalid'; end if;
 select * into photo from public.grrr_photo_evidence where id=p_id for update;
 if not found or photo.state<>'pending' or photo.expires_at<=now() then return 'not_pending'; end if;
 select status into parent_status from public.grrr_pending where id=photo.submission_id;
 if p_approve and parent_status<>'published' then return 'parent_not_published'; end if;
 if p_preserve and (not p_approve or photo.kind<>'original') then return 'invalid'; end if;
 update public.grrr_photo_evidence set state=case when p_approve then 'approved' else 'rejected' end,
 expires_at=case when not p_approve then now()+interval '7 days' when photo.kind='compressed' or p_preserve then null else now()+interval '30 days' end,
 preserve_original=p_preserve,reviewed_by=p_actor,reviewed_at=now(),review_reason=trim(p_reason) where id=p_id;
 return case when p_approve then 'approved' else 'rejected' end;
end; $$;
revoke all on function public.grrr_review_photo(uuid,uuid,boolean,boolean,text) from public,anon,authenticated;
grant execute on function public.grrr_review_photo(uuid,uuid,boolean,boolean,text) to service_role;
-- Parent rejection also starts retention clock on any associated evidence.
create function public.grrr_photo_parent_rejected() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if new.status='rejected' and old.status is distinct from new.status then
 update public.grrr_photo_evidence set state='rejected',expires_at=least(expires_at,now()+interval '7 days') where submission_id=new.id and state in ('reserved','pending');
 end if;
 return new;
end; $$;
revoke all on function public.grrr_photo_parent_rejected() from public,anon,authenticated;
grant execute on function public.grrr_photo_parent_rejected() to service_role;
create trigger grrr_photo_parent_rejected after update of status on public.grrr_pending for each row execute function public.grrr_photo_parent_rejected();
