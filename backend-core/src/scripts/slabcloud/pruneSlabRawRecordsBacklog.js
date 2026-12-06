#!/usr/bin/env node
/**
 * pruneSlabRawRecordsBacklog — ONE-TIME, batched cleanup of old
 * public.slab_inventory_raw_records rows (the backlog from before retention).
 *
 * DRY-RUN BY DEFAULT. Deletes only with --confirm, and only after Chris approves.
 *
 * Same rules as the hourly prune (backend-core/src/slabcloud/rawRecordRetention.js):
 *   - keeps raw rows for runs started within --retention-days (default 7)
 *   - keeps the newest completed run per org + source
 *   - keeps every failed / running / pending run
 *   - deletes by (organization_id, sync_run_id) — indexed — a few runs per batch,
 *     pausing between batches so the Micro compute instance stays responsive
 *   - stamps slabcloud_sync_runs.raw_records_pruned_at / _count; never deletes runs
 *
 * PREREQUISITE: apply backend-core/supabase/eliteos_slab_raw_records_retention.sql
 * (additive columns). Without it the script stops at the first query.
 *
 * Usage:
 *   npm run eos:slab:raw-retention-backlog                       # dry-run report
 *   npm run eos:slab:raw-retention-backlog -- --confirm          # delete (approved only)
 *
 * Flags:
 *   --confirm              actually delete (otherwise report only)
 *   --source <s>           slabcloud | slabsmith | all   (default all)
 *   --retention-days <n>   default 7 (minimum 1)
 *   --runs-per-batch <n>   default 5 (~7.5k rows per batch at ~1.5k slabs/run)
 *   --pause-ms <n>         pause between batches, default 2000
 *   --max-batches <n>      stop after n batches (default: until done)
 *
 * Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 *      SLABOS_ORGANIZATION_ID (or SLABCLOUD_ORGANIZATION_ID)
 *
 * After deleting: run `VACUUM (ANALYZE) public.slab_inventory_raw_records;`
 * so the space is reusable. The disk does NOT shrink from DELETE or VACUUM —
 * see the SQL file for VACUUM FULL / pg_repack notes.
 */

import "dotenv/config";

import {
  pruneRawRecords,
  retentionCutoffIso,
  TABLE_SYNC_RUNS,
} from "../../slabcloud/rawRecordRetention.js";

const PAGE = 1000;

function env(name, fallback = "") {
  return String(process.env[name] ?? "").trim() || fallback;
}

export function parseArgs(argv) {
  const args = {
    confirm: false,
    sources: ["slabcloud", "slabsmith"],
    retentionDays: 7,
    runsPerBatch: 5,
    pauseMs: 2000,
    maxBatches: Infinity,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--confirm") args.confirm = true;
    else if (a === "--source") {
      const s = next();
      args.sources = s === "all" ? ["slabcloud", "slabsmith"] : [s];
    } else if (a === "--retention-days") args.retentionDays = Math.max(1, Number(next()) || 7);
    else if (a === "--runs-per-batch") args.runsPerBatch = Math.min(50, Math.max(1, Number(next()) || 5));
    else if (a === "--pause-ms") args.pauseMs = Math.max(0, Number(next()) || 0);
    else if (a === "--max-batches") args.maxBatches = Math.max(1, Number(next()) || 1);
    else throw new Error(`Unknown flag: ${a}`);
  }
  return args;
}

async function createServiceRoleClient() {
  const url = env("SUPABASE_URL");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!url) throw new Error("SUPABASE_URL is missing.");
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is missing.");
  const { createClient } = await import("@supabase/supabase-js");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Read-only report: candidate runs and their recorded raw counts. */
async function report(db, organizationId, source, cutoff) {
  const newest = await db
    .from(TABLE_SYNC_RUNS)
    .select("id, started_at")
    .eq("organization_id", organizationId)
    .eq("external_source", source)
    .eq("status", "completed")
    .order("started_at", { ascending: false })
    .limit(1);
  if (newest.error) throw new Error(newest.error.message);
  const keepId = newest.data?.[0]?.id ?? null;

  let runs = 0;
  let rows = 0;
  let oldest = null;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from(TABLE_SYNC_RUNS)
      .select("id, started_at, slab_raw_written_count")
      .eq("organization_id", organizationId)
      .eq("external_source", source)
      .eq("status", "completed")
      .is("raw_records_pruned_at", null)
      .lt("started_at", cutoff)
      .order("started_at", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    for (const r of data ?? []) {
      if (r.id === keepId) continue;
      runs += 1;
      rows += Number(r.slab_raw_written_count ?? 0);
      oldest ??= r.started_at;
    }
    if (!data || data.length < PAGE) break;
  }
  return { source, keepId, runs, approxRows: rows, oldest };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const organizationId = env("SLABOS_ORGANIZATION_ID") || env("SLABCLOUD_ORGANIZATION_ID");
  if (!organizationId) throw new Error("SLABOS_ORGANIZATION_ID (or SLABCLOUD_ORGANIZATION_ID) is missing.");
  const db = await createServiceRoleClient();
  const cutoff = retentionCutoffIso(new Date().toISOString(), args.retentionDays);

  console.log(`Mode: ${args.confirm ? "DELETE (--confirm)" : "dry-run (no changes)"}`);
  console.log(`Retention: ${args.retentionDays} days → prune completed runs started before ${cutoff}`);

  for (const source of args.sources) {
    const r = await report(db, organizationId, source, cutoff);
    console.log(
      `\n[${source}] ${r.runs} run(s) to prune, ~${r.approxRows.toLocaleString()} raw rows ` +
        `(oldest ${r.oldest ?? "-"}); always keeping newest completed run ${r.keepId ?? "-"}`
    );
    if (!args.confirm || r.runs === 0) continue;

    let batches = 0;
    let totalRows = 0;
    let totalRuns = 0;
    while (batches < args.maxBatches) {
      const res = await pruneRawRecords({
        db,
        organizationId,
        externalSource: source,
        retentionDays: args.retentionDays,
        maxRuns: args.runsPerBatch,
      });
      if (!res.ok) throw new Error(`[${source}] batch ${batches + 1} failed: ${res.error}`);
      if (res.runsPruned === 0) break;
      batches += 1;
      totalRuns += res.runsPruned;
      totalRows += res.rowsDeleted;
      console.log(
        `[${source}] batch ${batches}: ${res.rowsDeleted} rows from ${res.runsPruned} run(s) ` +
          `(total ${totalRows.toLocaleString()} rows / ${totalRuns} runs)`
      );
      if (args.pauseMs) await sleep(args.pauseMs);
    }
    console.log(`[${source}] done: ${totalRows.toLocaleString()} rows deleted from ${totalRuns} run(s).`);
  }

  if (args.confirm) {
    console.log(
      "\nNext: run `VACUUM (ANALYZE) public.slab_inventory_raw_records;` in the Supabase SQL editor."
    );
  } else {
    console.log("\nDry-run only. Re-run with --confirm after approval to delete.");
  }
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  main().catch((err) => {
    console.error(String(err?.message || err));
    process.exit(1);
  });
}
