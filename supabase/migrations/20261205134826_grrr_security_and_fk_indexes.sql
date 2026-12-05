-- Keep Supabase's existing automatic RLS event trigger; remove direct execution grants.
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
create index grrr_pending_segment_id_idx on public.grrr_pending(segment_id);
create index grrr_published_segment_id_idx on public.grrr_published(segment_id);
create index grrr_published_supersedes_idx on public.grrr_published(supersedes);
