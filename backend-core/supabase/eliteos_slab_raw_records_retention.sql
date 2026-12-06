-- =============================================================================
-- eliteOS — slab_inventory_raw_records bounded retention
-- File: backend-core/supabase/eliteos_slab_raw_records_retention.sql
-- Date: 2026-12-06
--
-- WHY
--   Every hourly SlabCloud sync (and every Slabsmith ingest) inserted a full raw
--   JSON copy of every slab and nothing ever removed them. On 2026-12-06 the
--   table was ~13 GB / 6.7M rows of a 17.3 GB database (4,397 runs since
--   2026-06-04), pushing the project past the Supabase Pro 8 GB disk allowance.
--   No code reads old raw rows (only the Slabsmith preflight "readable" probe).
--
-- POLICY (code: backend-core/src/slabcloud/rawRecordRetention.js)
--   Keep raw rows for runs started in the last 7 days, the newest completed run
--   per org + source, and every non-completed (failed/running) run. Older
--   completed runs lose their raw rows; the slabcloud_sync_runs row is kept and
--   stamped with raw_records_pruned_at / raw_records_pruned_count.
--
-- SECTION 1 is ADDITIVE ONLY (new nullable columns + a small partial index).
-- Safe to re-run. Apply it BEFORE enabling SLAB_RAW_RETENTION_PRUNE_ENABLED=1
-- or running the backlog script.
--
-- SECTIONS 2–4 are reference queries. Nothing below Section 1 runs
-- automatically: the deletes are commented out and need Chris's approval.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- SECTION 1 — additive migration
-- -----------------------------------------------------------------------------

alter table public.slabcloud_sync_runs
  add column if not exists raw_records_pruned_at timestamptz;

alter table public.slabcloud_sync_runs
  add column if not exists raw_records_pruned_count integer;

comment on column public.slabcloud_sync_runs.raw_records_pruned_at is
  'When this run''s slab_inventory_raw_records rows were removed by the bounded '
  'retention prune (rawRecordRetention.js). Null = raw rows still present. '
  'The run row itself is always kept.';

comment on column public.slabcloud_sync_runs.raw_records_pruned_count is
  'How many slab_inventory_raw_records rows the retention prune deleted for this run.';

-- Finds the next completed, not-yet-pruned runs cheaply (table is small; the
-- index just keeps the hourly prune query trivial).
create index if not exists idx_slabcloud_sync_runs_raw_prune_candidates
  on public.slabcloud_sync_runs (organization_id, external_source, started_at)
  where status = 'completed' and raw_records_pruned_at is null;

comment on table public.slab_inventory_raw_records is
  'Raw SlabCloud/Slabsmith JSON records as received, keyed to a sync run. Written '
  'every run (even if normalization fails). Bounded retention: raw rows for '
  'completed runs older than SLAB_RAW_RETENTION_DAYS (default 7) are pruned, except '
  'the newest completed run per org/source; failed/running runs are kept. '
  'No writeback to SlabCloud/Slabsmith.';


-- -----------------------------------------------------------------------------
-- SECTION 2 — read-only sizing (run any time)
-- -----------------------------------------------------------------------------

-- Table size (heap + TOAST + indexes):
-- select pg_size_pretty(pg_total_relation_size('public.slab_inventory_raw_records')) as total,
--        pg_size_pretty(pg_relation_size('public.slab_inventory_raw_records'))       as heap,
--        pg_size_pretty(pg_indexes_size('public.slab_inventory_raw_records'))        as indexes;

-- What the 7-day policy would remove, per source (uses the recorded run counts,
-- so it does not scan the 6.7M-row table):
-- with newest as (
--   select distinct on (organization_id, external_source) id
--   from public.slabcloud_sync_runs
--   where status = 'completed'
--   order by organization_id, external_source, started_at desc
-- )
-- select r.external_source,
--        count(*)                              as runs_to_prune,
--        sum(coalesce(r.slab_raw_written_count, 0)) as approx_rows_to_delete,
--        min(r.started_at)                     as oldest,
--        max(r.started_at)                     as newest_pruned
-- from public.slabcloud_sync_runs r
-- where r.status = 'completed'
--   and r.raw_records_pruned_at is null
--   and r.started_at < now() - interval '7 days'
--   and r.id not in (select id from newest)
-- group by r.external_source;


-- -----------------------------------------------------------------------------
-- SECTION 3 — one-time backlog delete  *** NEEDS CHRIS'S EXPLICIT APPROVAL ***
-- -----------------------------------------------------------------------------
-- Preferred: the batched Node script, which applies exactly the same rules as
-- the hourly prune and pauses between batches:
--   npm run eos:slab:raw-retention-backlog                 (dry-run report)
--   npm run eos:slab:raw-retention-backlog -- --confirm    (delete)
--
-- SQL-editor alternative: ONE batch (5 runs ≈ 7.5k rows) per execution. Re-run
-- until it reports 0 rows. Each execution is its own short transaction.
--
-- with newest as (
--   select distinct on (organization_id, external_source) id
--   from public.slabcloud_sync_runs
--   where status = 'completed'
--   order by organization_id, external_source, started_at desc
-- ),
-- batch as (
--   select r.id
--   from public.slabcloud_sync_runs r
--   where r.status = 'completed'
--     and r.raw_records_pruned_at is null
--     and r.started_at < now() - interval '7 days'
--     and r.id not in (select id from newest)
--   order by r.started_at
--   limit 5
-- ),
-- deleted as (
--   delete from public.slab_inventory_raw_records d
--   using batch b
--   where d.sync_run_id = b.id
--   returning d.sync_run_id
-- ),
-- counts as (
--   select b.id, count(d.sync_run_id) as n
--   from batch b left join deleted d on d.sync_run_id = b.id
--   group by b.id
-- )
-- update public.slabcloud_sync_runs r
-- set raw_records_pruned_at = now(), raw_records_pruned_count = c.n
-- from counts c
-- where r.id = c.id
-- returning r.id, r.started_at, c.n as rows_deleted;


-- -----------------------------------------------------------------------------
-- SECTION 4 — reclaiming space (read before expecting the disk to shrink)
-- -----------------------------------------------------------------------------
-- * DELETE only marks rows dead. Run this after the backlog delete so the space
--   becomes reusable by new rows (no long lock, safe on a live database):
--     vacuum (analyze) public.slab_inventory_raw_records;
--   After this the table stops growing in file size; the "database size" number
--   in Supabase does NOT drop yet.
--
-- * To give the ~12 GB back to the database size metric, the table must be
--   rewritten. Options (each a separate approval):
--     a) vacuum full public.slab_inventory_raw_records;
--        Takes an ACCESS EXCLUSIVE lock for the duration (syncs writing raw rows
--        and the Slabsmith preflight probe block). Needs free disk roughly equal
--        to the rows that remain (~0.3–0.5 GB after a 7-day prune). Run in a quiet
--        window; pause the hourly cron first.
--     b) pg_repack (Supabase extension) — online rewrite, short locks only.
--
-- * The PROVISIONED disk (27 GB) does not shrink by itself after either. Supabase
--   only right-sizes the disk on a Postgres version upgrade or a restore into a
--   new project — check Supabase's current "reduce disk size" docs before
--   planning on it. Until then, the win is that the database stops growing and
--   stays well under the current disk, so no further autoscale is needed.
