/**
 * rawRecordRetention — bounded retention for public.slab_inventory_raw_records.
 *
 * WHY: every SlabCloud (hourly) and Slabsmith sync inserts a full raw JSON copy
 * of every slab. Nothing read the old copies (the only reader is the Slabsmith
 * preflight "is the table readable" probe), but they were kept forever and grew
 * to ~13 GB / 6.7M rows by 2026-12-06 — past the Supabase Pro disk allowance.
 *
 * POLICY (see FEATURE_DECISIONS "Slab raw-record retention"):
 *   - Keep raw rows for every run started within the last N days (default 7).
 *   - Always keep the newest COMPLETED run for each org + source, however old.
 *   - Never touch runs that are not status=completed (failed / running / pending
 *     stay for debugging).
 *   - Prune at most M runs per pass (default 3) so an hourly cron stays inside its
 *     serverless timeout and the Micro compute instance is not hammered.
 *   - Only raw rows are deleted. slabcloud_sync_runs rows are kept (they are small
 *     and referenced by slab_inventory.last_seen_sync_run_id); the run is stamped
 *     with raw_records_pruned_at / raw_records_pruned_count instead.
 *
 * SAFETY:
 *   - Opt-in: the sync routes prune only when SLAB_RAW_RETENTION_PRUNE_ENABLED=1.
 *   - Requires the additive migration
 *     backend-core/supabase/eliteos_slab_raw_records_retention.sql (adds the
 *     raw_records_pruned_* columns). Without it the candidate query errors and the
 *     prune reports the error without deleting anything.
 *   - Every delete is scoped by organization_id AND sync_run_id (indexed).
 *   - pruneRawRecords() never throws; callers treat it as best-effort.
 */

export const TABLE_SYNC_RUNS = "slabcloud_sync_runs";
export const TABLE_RAW_RECORDS = "slab_inventory_raw_records";

export const RAW_RETENTION_ENABLED_ENV = "SLAB_RAW_RETENTION_PRUNE_ENABLED";
export const RAW_RETENTION_DAYS_ENV = "SLAB_RAW_RETENTION_DAYS";
export const RAW_RETENTION_MAX_RUNS_ENV = "SLAB_RAW_RETENTION_MAX_RUNS_PER_PASS";

export const DEFAULT_RAW_RETENTION_DAYS = 7;
export const MIN_RAW_RETENTION_DAYS = 1;
export const DEFAULT_MAX_RUNS_PER_PASS = 3;
export const MAX_RUNS_PER_PASS_LIMIT = 200;

const DAY_MS = 24 * 60 * 60 * 1000;

function parsePositiveInt(value, fallback) {
  const n = parseInt(String(value ?? "").trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Read retention settings from env (call time, not module load).
 * Retention days are clamped to >= 1 so a typo can never prune the current day.
 */
export function readRawRetentionConfig(env = process.env) {
  return {
    enabled: String(env[RAW_RETENTION_ENABLED_ENV] ?? "").trim() === "1",
    retentionDays: Math.max(
      MIN_RAW_RETENTION_DAYS,
      parsePositiveInt(env[RAW_RETENTION_DAYS_ENV], DEFAULT_RAW_RETENTION_DAYS)
    ),
    maxRunsPerPass: Math.min(
      MAX_RUNS_PER_PASS_LIMIT,
      parsePositiveInt(env[RAW_RETENTION_MAX_RUNS_ENV], DEFAULT_MAX_RUNS_PER_PASS)
    ),
  };
}

export function retentionCutoffIso(nowIso, retentionDays) {
  const days = Math.max(MIN_RAW_RETENTION_DAYS, Number(retentionDays) || DEFAULT_RAW_RETENTION_DAYS);
  return new Date(new Date(nowIso).getTime() - days * DAY_MS).toISOString();
}

/**
 * Pure selection: which candidate runs may have their raw rows pruned.
 * Re-checks every rule even though the DB query already filters, so a loose
 * query (or a mock) can never widen what gets deleted.
 *
 * @param {Array<{id:string,status:string,started_at:string,raw_records_pruned_at?:string|null}>} runs
 * @param {{ cutoffIso:string, keepRunId?:string|null, maxRuns:number }} opts
 */
export function selectRunsToPrune(runs, { cutoffIso, keepRunId = null, maxRuns }) {
  const cutoff = new Date(cutoffIso).getTime();
  return (Array.isArray(runs) ? runs : [])
    .filter((r) => r && r.id && r.id !== keepRunId)
    .filter((r) => r.status === "completed")
    .filter((r) => !r.raw_records_pruned_at)
    .filter((r) => {
      const t = new Date(r.started_at).getTime();
      return Number.isFinite(t) && t < cutoff;
    })
    .sort((a, b) => new Date(a.started_at) - new Date(b.started_at))
    .slice(0, Math.max(0, maxRuns));
}

function errMessage(error) {
  if (!error) return "unknown error";
  return [error.message, error.code && `[code=${error.code}]`].filter(Boolean).join(" ");
}

/**
 * Delete raw rows for old completed runs of one org + external source.
 *
 * @param {object} p
 * @param {import("@supabase/supabase-js").SupabaseClient} p.db  service-role client
 * @param {string} p.organizationId
 * @param {string} p.externalSource   "slabcloud" | "slabsmith"
 * @param {number} [p.retentionDays]
 * @param {number} [p.maxRuns]        runs to prune in this pass
 * @param {boolean} [p.dryRun]        count only, delete nothing
 * @param {() => string} [p.now]
 * @returns {Promise<{ok:boolean, dryRun:boolean, cutoff:string|null, keptNewestRunId:string|null,
 *   runsPruned:number, rowsDeleted:number, runs:Array<object>, error:string|null}>}
 */
export async function pruneRawRecords({
  db,
  organizationId,
  externalSource,
  retentionDays = DEFAULT_RAW_RETENTION_DAYS,
  maxRuns = DEFAULT_MAX_RUNS_PER_PASS,
  dryRun = false,
  now = () => new Date().toISOString(),
} = {}) {
  const summary = {
    ok: false,
    dryRun: Boolean(dryRun),
    externalSource: externalSource ?? null,
    cutoff: null,
    keptNewestRunId: null,
    runsPruned: 0,
    rowsDeleted: 0,
    runs: [],
    error: null,
  };

  try {
    if (!db) throw new Error("no Supabase client");
    if (!organizationId) throw new Error("organizationId is required");
    if (!externalSource) throw new Error("externalSource is required");

    const nowIso = now();
    summary.cutoff = retentionCutoffIso(nowIso, retentionDays);

    // Newest completed run for this org + source is always kept.
    const newest = await db
      .from(TABLE_SYNC_RUNS)
      .select("id, started_at")
      .eq("organization_id", organizationId)
      .eq("external_source", externalSource)
      .eq("status", "completed")
      .order("started_at", { ascending: false })
      .limit(1);
    if (newest.error) throw new Error(`newest-run query failed: ${errMessage(newest.error)}`);
    summary.keptNewestRunId = newest.data?.[0]?.id ?? null;
    if (!summary.keptNewestRunId) {
      summary.ok = true; // nothing completed yet → nothing to prune
      return summary;
    }

    const candidates = await db
      .from(TABLE_SYNC_RUNS)
      .select("id, status, started_at, raw_records_pruned_at")
      .eq("organization_id", organizationId)
      .eq("external_source", externalSource)
      .eq("status", "completed")
      .is("raw_records_pruned_at", null)
      .lt("started_at", summary.cutoff)
      .order("started_at", { ascending: true })
      .limit(Math.max(1, maxRuns) + 1);
    if (candidates.error) {
      throw new Error(`candidate-run query failed: ${errMessage(candidates.error)}`);
    }

    const toPrune = selectRunsToPrune(candidates.data, {
      cutoffIso: summary.cutoff,
      keepRunId: summary.keptNewestRunId,
      maxRuns,
    });

    for (const run of toPrune) {
      let rows = 0;
      if (dryRun) {
        const { count, error } = await db
          .from(TABLE_RAW_RECORDS)
          .select("id", { count: "exact", head: true })
          .eq("organization_id", organizationId)
          .eq("sync_run_id", run.id);
        if (error) throw new Error(`count failed for run ${run.id}: ${errMessage(error)}`);
        rows = count ?? 0;
      } else {
        const { count, error } = await db
          .from(TABLE_RAW_RECORDS)
          .delete({ count: "exact" })
          .eq("organization_id", organizationId)
          .eq("sync_run_id", run.id);
        if (error) throw new Error(`delete failed for run ${run.id}: ${errMessage(error)}`);
        rows = count ?? 0;

        const stamp = await db
          .from(TABLE_SYNC_RUNS)
          .update({ raw_records_pruned_at: now(), raw_records_pruned_count: rows })
          .eq("id", run.id)
          .eq("organization_id", organizationId);
        if (stamp.error) throw new Error(`stamp failed for run ${run.id}: ${errMessage(stamp.error)}`);
      }
      summary.runs.push({ id: run.id, started_at: run.started_at, rows });
      summary.runsPruned += 1;
      summary.rowsDeleted += rows;
    }

    summary.ok = true;
    return summary;
  } catch (err) {
    summary.error = String(err?.message || err);
    return summary;
  }
}

/**
 * Best-effort hook for sync routes: prune after a successful WRITE sync when
 * SLAB_RAW_RETENTION_PRUNE_ENABLED=1. Returns null when skipped. Never throws.
 */
export async function maybePruneRawRecordsAfterSync({
  db,
  organizationId,
  externalSource,
  writeSucceeded,
  env = process.env,
  logger = console,
} = {}) {
  const cfg = readRawRetentionConfig(env);
  if (!cfg.enabled || !writeSucceeded || !db || !organizationId) return null;
  const result = await pruneRawRecords({
    db,
    organizationId,
    externalSource,
    retentionDays: cfg.retentionDays,
    maxRuns: cfg.maxRunsPerPass,
  });
  if (!result.ok) {
    logger?.warn?.(`[raw-retention] ${externalSource} prune skipped: ${result.error}`);
  } else if (result.runsPruned > 0) {
    logger?.info?.(
      `[raw-retention] ${externalSource}: pruned ${result.rowsDeleted} raw rows from ${result.runsPruned} run(s) older than ${result.cutoff}`
    );
  }
  return result;
}

/**
 * Compact, secret-free summary for sync route JSON responses.
 * null → retention disabled / skipped for this run.
 */
export function summarizeRawRetention(result) {
  if (!result) return { enabled: false };
  return {
    enabled: true,
    ok: Boolean(result.ok),
    cutoff: result.cutoff ?? null,
    runs_pruned: Number(result.runsPruned ?? 0),
    rows_deleted: Number(result.rowsDeleted ?? 0),
    error: result.error ?? null,
  };
}
