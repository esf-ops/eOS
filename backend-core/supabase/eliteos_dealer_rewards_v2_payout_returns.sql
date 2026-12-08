-- eliteOS — ESF Rewards v2: payouts the bank sends back (additive)
--
-- A payout can be "sent" (Stripe accepted it) and still come back days later: the member's bank rejected it,
-- or Stripe failed or canceled it. Stripe tells the Brain (webhook), and the payout must go back to the staff
-- "Requested" list so it can be sent again. v1's guard forbids ANY sent -> other change; this allows exactly one:
-- sent -> queued, only when return_count goes up by one and a reason is recorded. Amounts stay locked.
--
-- Adds one column (return_count, default 0; also makes each re-send a NEW Stripe idempotency key) and replaces
-- the guard function. Drops nothing, backfills nothing.
--
-- Rollback: re-run the dealer_rewards_payouts_guard function from eliteos_dealer_rewards_v1.sql, then
--   alter table public.dealer_rewards_payouts drop column return_count;

alter table public.dealer_rewards_payouts
  add column if not exists return_count integer not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'dealer_rewards_payouts_return_count_check') then
    alter table public.dealer_rewards_payouts
      add constraint dealer_rewards_payouts_return_count_check check (return_count >= 0);
  end if;
end $$;

create or replace function public.dealer_rewards_payouts_guard() returns trigger language plpgsql
set search_path = '' as $$
begin
  if tg_op = 'DELETE' then raise exception 'dealer_rewards_payouts cannot be deleted'; end if;
  if new.amount_cents is distinct from old.amount_cents or new.base_cents is distinct from old.base_cents
     or new.rate_bps is distinct from old.rate_bps or new.member_id is distinct from old.member_id
     or new.job_id is distinct from old.job_id then
    raise exception 'dealer_rewards_payouts amounts are locked at reconciliation';
  end if;
  if new.return_count < old.return_count then raise exception 'return_count only goes up'; end if;
  if old.status = 'sent' and new.status <> 'sent' then
    -- The only way back: the payment came back (bank return, failure, cancel). One return per update, with a reason.
    if not (new.status = 'queued' and new.return_count = old.return_count + 1 and coalesce(new.last_error, '') <> '') then
      raise exception 'a sent payout cannot be reopened';
    end if;
  end if;
  return new;
end $$;
