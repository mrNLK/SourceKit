-- Per-company and per-user monthly spend caps for recruiting provider calls.
-- Service role reserves an estimate before a paid call. Authenticated users can read their own rows.
-- One company domain shares a cap. Consumer mailboxes (gmail.com and the like) do not share a cap.
-- $200 per provider per UTC month, for the company scope and again for the user.

create table if not exists public.sourcing_spend_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  spend_scope text not null,
  provider text not null,
  action text not null,
  amount_usd numeric(12, 4) not null check (amount_usd > 0 and amount_usd <= 200),
  person_count integer not null check (person_count > 0 and person_count <= 200),
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key, provider)
);

create index if not exists sourcing_spend_scope_idx
  on public.sourcing_spend_ledger (spend_scope, provider, created_at desc);
create index if not exists sourcing_spend_user_idx
  on public.sourcing_spend_ledger (user_id, provider, created_at desc);

alter table public.sourcing_spend_ledger enable row level security;

drop policy if exists sourcing_spend_select_own on public.sourcing_spend_ledger;
create policy sourcing_spend_select_own
  on public.sourcing_spend_ledger
  for select to authenticated
  using (user_id = auth.uid());

create or replace function public.sourcing_reserve_spend(
  p_user_id uuid,
  p_spend_scope text,
  p_idempotency_key text,
  p_parts jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_start timestamptz;
  v_part jsonb;
  v_provider text;
  v_action text;
  v_amount numeric;
  v_count integer;
  v_company numeric;
  v_user numeric;
  v_allowed_providers text[] := array['exa', 'parallel', 'airscale', 'harmonic', 'firecrawl', 'github', 'anthropic'];
  v_allowed_actions text[] := array['people_search', 'entity_search', 'findall', 'agent_search', 'personal_email', 'career_history', 'role_check', 'evidence_read', 'location_lookup'];
  v_refused_actions text[] := array['location_sweep', 'bulk_location', 'locate_resume_people', 'work_email'];
begin
  if p_user_id is null or p_spend_scope is null or p_idempotency_key is null then
    return jsonb_build_object('allowed', false, 'error', 'invalid');
  end if;
  if p_spend_scope !~ '^(company|user):[a-z0-9.@_-]+$' or length(p_idempotency_key) < 8 or length(p_idempotency_key) > 80 then
    return jsonb_build_object('allowed', false, 'error', 'invalid');
  end if;
  if p_idempotency_key !~ '^[A-Za-z0-9._:-]+$' then
    return jsonb_build_object('allowed', false, 'error', 'invalid');
  end if;
  if jsonb_typeof(p_parts) <> 'array' or jsonb_array_length(p_parts) = 0 then
    return jsonb_build_object('allowed', false, 'error', 'invalid');
  end if;
  if not exists (select 1 from auth.users where id = p_user_id) then
    return jsonb_build_object('allowed', false, 'error', 'invalid');
  end if;
  if exists (
    select 1 from public.sourcing_spend_ledger
    where user_id = p_user_id and idempotency_key = p_idempotency_key
  ) then
    return jsonb_build_object('allowed', false, 'error', 'confirmation_used');
  end if;

  v_start := date_trunc('month', now() at time zone 'utc') at time zone 'utc';

  for v_part in select value from jsonb_array_elements(p_parts) as t(value)
  loop
    v_provider := lower(coalesce(v_part->>'provider', ''));
    v_action := lower(coalesce(v_part->>'action', ''));
    v_amount := nullif(v_part->>'amountUsd', '')::numeric;
    v_count := nullif(v_part->>'count', '')::integer;
    if v_provider = any(v_refused_actions) or v_action = any(v_refused_actions) then
      return jsonb_build_object('allowed', false, 'error', 'refused_action', 'provider', v_provider);
    end if;
    if not (v_provider = any(v_allowed_providers)) or not (v_action = any(v_allowed_actions)) then
      return jsonb_build_object('allowed', false, 'error', 'invalid');
    end if;
    if v_amount is null or v_amount <= 0 or v_amount > 200 or v_count is null or v_count < 1 or v_count > 200 then
      return jsonb_build_object('allowed', false, 'error', 'invalid');
    end if;
    if v_action = 'location_lookup' and v_count > 8 then
      return jsonb_build_object('allowed', false, 'error', 'refused_action', 'provider', v_provider, 'limit', 8);
    end if;
    if v_action = 'personal_email' and v_count > 25 then
      return jsonb_build_object('allowed', false, 'error', 'invalid');
    end if;
    if v_action = 'people_search' and v_count > 50 then
      return jsonb_build_object('allowed', false, 'error', 'invalid');
    end if;

    select coalesce(sum(amount_usd), 0) into v_company
    from public.sourcing_spend_ledger
    where spend_scope = p_spend_scope and provider = v_provider and created_at >= v_start;

    select coalesce(sum(amount_usd), 0) into v_user
    from public.sourcing_spend_ledger
    where user_id = p_user_id and provider = v_provider and created_at >= v_start;

    if v_company + v_amount > 200 then
      return jsonb_build_object('allowed', false, 'error', 'company_cap', 'provider', v_provider, 'used', v_company, 'limit', 200);
    end if;
    if v_user + v_amount > 200 then
      return jsonb_build_object('allowed', false, 'error', 'user_cap', 'provider', v_provider, 'used', v_user, 'limit', 200);
    end if;
  end loop;

  for v_part in select value from jsonb_array_elements(p_parts) as t(value)
  loop
    insert into public.sourcing_spend_ledger (user_id, spend_scope, provider, action, amount_usd, person_count, idempotency_key)
    values (
      p_user_id,
      p_spend_scope,
      lower(v_part->>'provider'),
      lower(v_part->>'action'),
      (v_part->>'amountUsd')::numeric,
      (v_part->>'count')::integer,
      p_idempotency_key
    );
  end loop;

  return jsonb_build_object('allowed', true, 'limit', 200);
end $$;

revoke all on function public.sourcing_reserve_spend(uuid, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.sourcing_reserve_spend(uuid, text, text, jsonb) to service_role;

revoke all on public.sourcing_spend_ledger from anon;
grant select on public.sourcing_spend_ledger to authenticated;
