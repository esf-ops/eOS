-- eliteOS — ESF Rewards v1 (additive)
--
-- Flow (simplified 2026-12-04): a member signs up (name, email, company, role, phone, accepts the terms) ->
-- ESF approves them -> they sign in with an emailed code -> they submit a job (job name, customer, ESF
-- location, sale or referral, quote/invoice # optional) -> ESF approves it in the queue -> once the job is
-- installed and the invoice is paid in full, ESF reconciles the FINAL invoice total (incl. tax) -> 2% of it is
-- ready -> the member requests a payout any time -> finance sends it through Stripe Connect.
-- Bank and tax details live with Stripe, never here. Every step is logged in dealer_rewards_events.
--
-- STATUS: DRAFT. NOT APPLIED to any Supabase project. Do not apply until the go-live
-- checklist in docs/eliteos/dealer-portal-rewards.md is signed off.
--
-- Creates NEW tables only. Alters, drops and backfills nothing that already exists.
-- Access: Brain service role only (RLS enabled, no policies, grants revoked).
-- Privacy: there is deliberately no column for an SSN/EIN or bank details; only Stripe's account reference.
--
-- Rollback (only while empty):
--   drop table public.dealer_rewards_events, public.dealer_rewards_payouts, public.dealer_rewards_jobs,
--     public.dealer_rewards_applications, public.dealer_rewards_members, public.dealer_rewards_accounts,
--     public.dealer_rewards_programs;
--   drop function public.dealer_rewards_payouts_guard(), public.dealer_rewards_events_guard();

create table if not exists public.dealer_rewards_programs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  name text not null,
  status text not null default 'draft' check (status in ('draft', 'active', 'paused', 'ended')),
  rate_bps integer not null default 200 check (rate_bps between 1 and 1000),   -- 2% of the final invoice, fixed for now
  payout_sla_hours integer not null default 48 check (payout_sla_hours between 1 and 720),
  -- { locations: [text], banners: [{ headline, body, sponsor, active }] }
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  terms_version text not null,
  terms_text text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  row_version integer not null default 1
);
create unique index if not exists uq_dealer_rewards_programs_one_open
  on public.dealer_rewards_programs (organization_id) where status <> 'ended';

-- A company is the name members are grouped under (for filtering and reporting).
create table if not exists public.dealer_rewards_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  display_name text not null,
  name_norm text not null check (name_norm ~ '^[a-z0-9]+$'),   -- "Hart Design" and "hart design" are one company
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  row_version integer not null default 1,
  unique (organization_id, name_norm)
);

create table if not exists public.dealer_rewards_applications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  full_name text not null,
  company text not null,
  role text check (role is null or role in ('Designer', 'Homebuilder', 'Contractor', 'Other')),
  email text not null check (email = lower(email)),
  phone text,
  terms_version text not null,
  terms_accepted_at timestamptz not null,
  status text not null default 'new' check (status in ('new', 'approved', 'declined')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  row_version integer not null default 1
);
create index if not exists idx_dealer_rewards_applications_org_status
  on public.dealer_rewards_applications (organization_id, status, created_at desc);

create table if not exists public.dealer_rewards_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  rewards_account_id uuid not null references public.dealer_rewards_accounts (id),
  auth_user_id uuid references auth.users (id),   -- the email-code sign-in created when ESF approves them
  full_name text not null,
  email text not null check (email = lower(email)),
  phone text,
  role text check (role is null or role in ('Designer', 'Homebuilder', 'Contractor', 'Other')),
  status text not null default 'invited'
    check (status in ('invited', 'enrolling', 'active', 'suspended', 'closed')),
  terms_version text,
  terms_accepted_at timestamptz,
  payout_status text not null default 'not_started' check (payout_status in ('not_started', 'pending', 'ready')),
  payout_account_ref text check (payout_account_ref is null or payout_account_ref ~ '^[A-Za-z0-9_]{3,64}$'),
  payout_method_label text,                       -- display only, e.g. "Bank account ending 1234" from Stripe
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  row_version integer not null default 1,
  constraint dealer_rewards_members_active_complete check (
    status <> 'active' or (auth_user_id is not null and terms_accepted_at is not null)
  )
);
create unique index if not exists uq_dealer_rewards_members_org_email
  on public.dealer_rewards_members (organization_id, email);
create unique index if not exists uq_dealer_rewards_members_auth_user
  on public.dealer_rewards_members (auth_user_id) where auth_user_id is not null;
create index if not exists idx_dealer_rewards_members_account
  on public.dealer_rewards_members (rewards_account_id);

create table if not exists public.dealer_rewards_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  program_id uuid not null references public.dealer_rewards_programs (id),
  rewards_account_id uuid not null references public.dealer_rewards_accounts (id),
  member_id uuid not null references public.dealer_rewards_members (id),
  submitted_at timestamptz not null default now(),   -- decides who gets credit; set by the server, never the browser
  -- what the member submits
  job_name text not null check (length(btrim(job_name)) between 1 and 80),
  customer_name text not null,
  customer_name_norm text not null,                  -- duplicate check
  location text not null,
  path text not null check (path in ('referral', 'sale')),
  quote_ref text,                                    -- ESF quote or invoice #, optional; can be added later
  quote_ref_norm text,
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'payable', 'declined', 'withdrawn')),
  -- queue: ESF approves (credit_note explains an override) or declines (decline_note is shown to the member)
  credit_note text,
  decline_note text,
  reviewed_by uuid,
  reviewed_at timestamptz,
  -- reconcile: installed and paid in full; the FINAL invoice total incl. tax (status payable)
  invoice_number text,
  invoice_number_norm text,
  invoice_total_cents bigint check (invoice_total_cents is null or invoice_total_cents > 0),
  verified_paid boolean not null default false,
  reconcile_note text,
  reconciled_by uuid,
  reconciled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  row_version integer not null default 1,
  constraint dealer_rewards_jobs_reviewed check (status not in ('approved', 'payable', 'declined') or reviewed_by is not null),
  constraint dealer_rewards_jobs_payable_complete check (
    status <> 'payable' or (invoice_number_norm is not null and invoice_total_cents is not null and verified_paid and reconciled_by is not null)
  )
);
-- One live job per invoice: a job can never earn twice.
create unique index if not exists uq_dealer_rewards_jobs_live_invoice
  on public.dealer_rewards_jobs (organization_id, invoice_number_norm)
  where invoice_number_norm is not null and status not in ('declined', 'withdrawn');
create index if not exists idx_dealer_rewards_jobs_org_status
  on public.dealer_rewards_jobs (organization_id, status, submitted_at);
create index if not exists idx_dealer_rewards_jobs_member
  on public.dealer_rewards_jobs (member_id, submitted_at desc);
create index if not exists idx_dealer_rewards_jobs_customer
  on public.dealer_rewards_jobs (organization_id, customer_name_norm);
create index if not exists idx_dealer_rewards_jobs_quote
  on public.dealer_rewards_jobs (organization_id, quote_ref_norm) where quote_ref_norm is not null;

-- One payout per reconciled job. Amount is locked at reconciliation; only the send status can change.
create table if not exists public.dealer_rewards_payouts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  member_id uuid not null references public.dealer_rewards_members (id),
  job_id uuid not null references public.dealer_rewards_jobs (id),
  base_cents bigint not null check (base_cents > 0),           -- final invoice total
  rate_bps integer not null check (rate_bps between 1 and 1000),
  amount_cents bigint not null check (amount_cents > 0),
  status text not null default 'available' check (status in ('available', 'queued', 'sending', 'sent')),
  approved_by uuid not null,
  approved_at timestamptz not null,
  requested_at timestamptz,             -- when the member tapped Request payout
  due_by timestamptz,                   -- requested_at + payout target (48 hours)
  sent_at timestamptz,
  sent_by uuid,
  provider_ref text,                    -- Stripe transfer id; the payout id is the idempotency key
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  row_version integer not null default 1,
  constraint dealer_rewards_payouts_requested_complete check (status = 'available' or (requested_at is not null and due_by is not null)),
  constraint dealer_rewards_payouts_sent_complete check (status <> 'sent' or (sent_at is not null and provider_ref is not null))
);
create unique index if not exists uq_dealer_rewards_payouts_job
  on public.dealer_rewards_payouts (job_id);
create index if not exists idx_dealer_rewards_payouts_queue
  on public.dealer_rewards_payouts (organization_id, due_by) where status <> 'sent';
create index if not exists idx_dealer_rewards_payouts_sent
  on public.dealer_rewards_payouts (organization_id, sent_at) where status = 'sent';

-- Payout amounts are append-only: nothing about the money can be edited after reconciliation.
create or replace function public.dealer_rewards_payouts_guard() returns trigger language plpgsql
set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'dealer_rewards_payouts cannot be deleted'; end if;
  if new.amount_cents is distinct from old.amount_cents or new.base_cents is distinct from old.base_cents
     or new.rate_bps is distinct from old.rate_bps or new.member_id is distinct from old.member_id
     or new.job_id is distinct from old.job_id then
    raise exception 'dealer_rewards_payouts amounts are locked at reconciliation';
  end if;
  if old.status = 'sent' and new.status <> 'sent' then raise exception 'a sent payout cannot be reopened'; end if;
  return new;
end $$;
drop trigger if exists dealer_rewards_payouts_guard on public.dealer_rewards_payouts;
create trigger dealer_rewards_payouts_guard before update or delete on public.dealer_rewards_payouts
  for each row execute function public.dealer_rewards_payouts_guard();

-- Everything that happens, for tracking and analytics. Append-only.
create table if not exists public.dealer_rewards_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id),
  actor_user_id uuid,
  actor_kind text not null check (actor_kind in ('staff', 'designer', 'public')),
  action text not null,
  entity_type text not null,
  entity_id uuid not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_dealer_rewards_events_entity
  on public.dealer_rewards_events (organization_id, entity_type, entity_id, created_at desc);
create or replace function public.dealer_rewards_events_guard() returns trigger language plpgsql
set search_path = '' as $$
begin raise exception 'dealer_rewards_events is append-only'; end $$;
drop trigger if exists dealer_rewards_events_guard on public.dealer_rewards_events;
create trigger dealer_rewards_events_guard before update or delete on public.dealer_rewards_events
  for each row execute function public.dealer_rewards_events_guard();

do $$
declare t text;
begin
  foreach t in array array['programs','accounts','applications','members','jobs','payouts','events'] loop
    execute format('alter table public.dealer_rewards_%s enable row level security', t);
    execute format('revoke all on public.dealer_rewards_%s from anon, authenticated', t);
  end loop;
end $$;
