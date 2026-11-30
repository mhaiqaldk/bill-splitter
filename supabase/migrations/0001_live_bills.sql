-- Patungan: live shared bills + push subscriptions.
-- Lives in cuaca's Supabase project (free plan allows 2 active projects).
-- Safe to run more than once (SQL Editor → New query → paste → Run).
--
-- Access model:
--   * The browser never talks to the database.
--   * Patungan's server connects as its own role, patungan_app, which can only
--     touch these three tables. It never gets cuaca's secret key, and it has no
--     grants on cuaca's tables.
--   * RLS is on. The only policies are for patungan_app. anon/authenticated
--     (the public Supabase keys) get no grants and no policies.

create table if not exists public.live_bills (
  id text primary key,                      -- sha256 hex of the link token
  owner_hash text not null,                 -- sha256 hex of the owner token
  data text not null check (char_length(data) between 1 and 30000), -- lz-string packed bill
  all_paid_notified boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '90 days'
);

create table if not exists public.live_payments (
  bill_id text not null references public.live_bills (id) on delete cascade,
  transfer_key text not null check (transfer_key ~ '^[0-9]{1,2}>[0-9]{1,2}$'), -- "fromIndex>toIndex"
  paid_at timestamptz not null default now(),
  primary key (bill_id, transfer_key)
);

create table if not exists public.push_subscriptions (
  id bigint generated always as identity primary key,
  bill_id text not null references public.live_bills (id) on delete cascade,
  person_index smallint not null check (person_index between 0 and 29),
  endpoint text not null check (char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  created_at timestamptz not null default now(),
  unique (bill_id, person_index, endpoint)
);

create index if not exists live_bills_expires_at_idx on public.live_bills (expires_at);
create index if not exists push_subscriptions_bill_idx on public.push_subscriptions (bill_id, person_index);

alter table public.live_bills enable row level security;
alter table public.live_payments enable row level security;
alter table public.push_subscriptions enable row level security;

-- The public Supabase keys can't see or change anything here.
revoke all on table public.live_bills, public.live_payments, public.push_subscriptions from anon, authenticated;
revoke all on sequence public.push_subscriptions_id_seq from anon, authenticated;

-- Patungan's own database user. It can't log in until 0002 gives it a password.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'patungan_app') then
    create role patungan_app nologin noinherit nocreatedb nocreaterole nobypassrls connection limit 20;
  end if;
end
$$;
alter role patungan_app set statement_timeout = '8s';
alter role patungan_app set search_path = public;

grant usage on schema public to patungan_app;
grant select, insert, update, delete on table public.live_bills, public.live_payments, public.push_subscriptions to patungan_app;
grant usage on sequence public.push_subscriptions_id_seq to patungan_app;

drop policy if exists patungan_app_all on public.live_bills;
create policy patungan_app_all on public.live_bills for all to patungan_app using (true) with check (true);
drop policy if exists patungan_app_all on public.live_payments;
create policy patungan_app_all on public.live_payments for all to patungan_app using (true) with check (true);
drop policy if exists patungan_app_all on public.push_subscriptions;
create policy patungan_app_all on public.push_subscriptions for all to patungan_app using (true) with check (true);
