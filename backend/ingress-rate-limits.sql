create table public.grrr_ingress_attempts(
 nonce text primary key check(nonce ~ '^[0-9a-f]{32}$'),
 network text not null check(network ~ '^[0-9a-f]{64}$'),
 admitted_at timestamptz not null default now()
);
alter table public.grrr_ingress_attempts enable row level security;
revoke all on public.grrr_ingress_attempts from public,anon,authenticated;
grant select,insert,delete on public.grrr_ingress_attempts to service_role;
create index grrr_ingress_attempts_at_idx on public.grrr_ingress_attempts(admitted_at);
create index grrr_ingress_attempts_network_at_idx on public.grrr_ingress_attempts(network,admitted_at);
create function public.grrr_ingress_admit(p_nonce text,p_network text)
returns text language plpgsql security invoker set search_path='' as $$
begin
 if p_nonce is null or p_nonce !~ '^[0-9a-f]{32}$' or p_network is null or p_network !~ '^[0-9a-f]{64}$' then return 'invalid';end if;
 -- Serialize only the small admission ledger; avoid races across Worker locations.
 perform pg_advisory_xact_lock(1875142301,4196);
 delete from public.grrr_ingress_attempts where admitted_at<now()-interval '25 hours';
 if exists(select 1 from public.grrr_ingress_attempts where nonce=p_nonce) then return 'replay';end if;
 if (select count(*) from public.grrr_ingress_attempts where admitted_at>now()-interval '1 minute')>=30 then return 'rate_limited';end if;
 if (select count(*) from public.grrr_ingress_attempts where network=p_network and admitted_at>now()-interval '1 minute')>=6 then return 'rate_limited';end if;
 if (select count(*) from public.grrr_ingress_attempts where network=p_network and admitted_at>now()-interval '24 hours')>=20 then return 'rate_limited';end if;
 insert into public.grrr_ingress_attempts(nonce,network) values(p_nonce,p_network);
 return 'allowed';
end $$;
revoke all on function public.grrr_ingress_admit(text,text) from public,anon,authenticated;
grant execute on function public.grrr_ingress_admit(text,text) to service_role;
