-- Monthly provider spend for people search, deep search, and personal-email lookup.
-- Recruiters can read their own rows. Company totals are summed in the edge function
-- with the service role and returned as totals only.

create table if not exists public.provider_spend_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  company_key text not null default '',
  kind text not null check (kind in ('search', 'email', 'firecrawl')),
  provider text not null,
  amount_usd numeric(12, 4) not null default 0,
  units integer not null default 0,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists provider_spend_ledger_user_created
  on public.provider_spend_ledger (user_id, created_at desc);

create index if not exists provider_spend_ledger_company_created
  on public.provider_spend_ledger (company_key, created_at desc)
  where company_key <> '';

alter table public.provider_spend_ledger enable row level security;

drop policy if exists "provider_spend_ledger_owner_select" on public.provider_spend_ledger;
create policy "provider_spend_ledger_owner_select"
  on public.provider_spend_ledger
  for select
  to authenticated
  using (user_id = auth.uid());

revoke all on public.provider_spend_ledger from anon, authenticated;
grant select on public.provider_spend_ledger to authenticated;
