/**
 * rawRecordRetention — unit tests. Mock Supabase only; no network.
 * Run: npm run eos:test:slab-raw-retention
 */
import assert from "node:assert/strict";

import {
  pruneRawRecords,
  maybePruneRawRecordsAfterSync,
  readRawRetentionConfig,
  retentionCutoffIso,
  selectRunsToPrune,
  summarizeRawRetention,
  TABLE_RAW_RECORDS,
  TABLE_SYNC_RUNS,
  DEFAULT_RAW_RETENTION_DAYS,
  DEFAULT_MAX_RUNS_PER_PASS,
} from "./rawRecordRetention.js";
import { parseArgs } from "../scripts/slabcloud/pruneSlabRawRecordsBacklog.js";

const ORG = "89180433-9fab-4024-bec9-a14d870bd0a8";
const OTHER_ORG = "11111111-1111-1111-1111-111111111111";
const NOW = "2026-12-06T12:00:00.000Z";
const daysAgo = (d) => new Date(new Date(NOW).getTime() - d * 86400000).toISOString();

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ok  ${name}`);
  } catch (err) {
    failures += 1;
    console.error(`  FAIL ${name}\n       ${err?.stack || err}`);
  }
}

// ── In-memory mock that actually applies filters ─────────────────────────────
function createDb({ runs = [], raw = [], failOn = null } = {}) {
  const state = { runs: runs.map((r) => ({ ...r })), raw: raw.map((r) => ({ ...r })) };
  const calls = { deletes: [], updates: [], selects: [] };

  function from(table) {
    const filters = [];
    let op = "select";
    let payload = null;
    let opts = {};
    let order = null;
    let limitN = null;
    const rows = () => (table === TABLE_SYNC_RUNS ? state.runs : state.raw);
    const match = (r) => filters.every((f) => f(r));

    const b = {
      select(_cols, o = {}) {
        if (op === "select") opts = o;
        calls.selects.push({ table, o });
        return b;
      },
      delete(o = {}) {
        op = "delete";
        opts = o;
        return b;
      },
      update(p) {
        op = "update";
        payload = p;
        return b;
      },
      eq(c, v) {
        filters.push((r) => r[c] === v);
        return b;
      },
      is(c, v) {
        filters.push((r) => (r[c] ?? null) === v);
        return b;
      },
      lt(c, v) {
        filters.push((r) => new Date(r[c]) < new Date(v));
        return b;
      },
      order(c, { ascending }) {
        order = { c, ascending };
        return b;
      },
      limit(n) {
        limitN = n;
        return b;
      },
      then(resolve, reject) {
        try {
          if (failOn && failOn.table === table && failOn.op === op) {
            return resolve({ data: null, count: null, error: { message: "mock failure", code: "MOCK" } });
          }
          if (op === "delete") {
            const before = state.raw.length;
            const hit = state.raw.filter(match);
            state.raw = state.raw.filter((r) => !match(r));
            calls.deletes.push({ table, n: hit.length });
            return resolve({ data: null, count: before - state.raw.length, error: null });
          }
          if (op === "update") {
            const hit = rows().filter(match);
            hit.forEach((r) => Object.assign(r, payload));
            calls.updates.push({ table, payload, n: hit.length });
            return resolve({ data: null, error: null });
          }
          let data = rows().filter(match);
          if (order) {
            data = [...data].sort((a, b2) => {
              const d = new Date(a[order.c]) - new Date(b2[order.c]);
              return order.ascending ? d : -d;
            });
          }
          if (limitN != null) data = data.slice(0, limitN);
          if (opts.head) return resolve({ data: null, count: data.length, error: null });
          return resolve({ data, count: data.length, error: null });
        } catch (e) {
          reject(e);
        }
      },
    };
    return b;
  }
  return { from, state, calls };
}

function run(id, startedDaysAgo, status = "completed", extra = {}) {
  return {
    id,
    organization_id: ORG,
    external_source: "slabcloud",
    status,
    started_at: daysAgo(startedDaysAgo),
    raw_records_pruned_at: null,
    ...extra,
  };
}
function rawFor(runId, n, org = ORG) {
  return Array.from({ length: n }, (_, i) => ({ id: `${runId}-${i}`, sync_run_id: runId, organization_id: org }));
}

console.log("rawRecordRetention");

await test("config defaults: disabled, 7 days, 3 runs", () => {
  const c = readRawRetentionConfig({});
  assert.deepEqual(c, {
    enabled: false,
    retentionDays: DEFAULT_RAW_RETENTION_DAYS,
    maxRunsPerPass: DEFAULT_MAX_RUNS_PER_PASS,
  });
});

await test("config: enabled only on exactly '1'; bad numbers fall back; caps applied", () => {
  assert.equal(readRawRetentionConfig({ SLAB_RAW_RETENTION_PRUNE_ENABLED: "true" }).enabled, false);
  assert.equal(readRawRetentionConfig({ SLAB_RAW_RETENTION_PRUNE_ENABLED: " 1 " }).enabled, true);
  assert.equal(readRawRetentionConfig({ SLAB_RAW_RETENTION_DAYS: "0" }).retentionDays, 7);
  assert.equal(readRawRetentionConfig({ SLAB_RAW_RETENTION_DAYS: "-3" }).retentionDays, 7);
  assert.equal(readRawRetentionConfig({ SLAB_RAW_RETENTION_DAYS: "30" }).retentionDays, 30);
  assert.equal(readRawRetentionConfig({ SLAB_RAW_RETENTION_MAX_RUNS_PER_PASS: "9999" }).maxRunsPerPass, 200);
});

await test("cutoff is now minus N days", () => {
  assert.equal(retentionCutoffIso(NOW, 7), daysAgo(7));
});

await test("selectRunsToPrune keeps recent, failed, running, already-pruned and the newest completed run", () => {
  const runs = [
    run("old-1", 30),
    run("old-2", 20),
    run("failed", 25, "failed"),
    run("running", 40, "running"),
    run("pruned", 50, "completed", { raw_records_pruned_at: daysAgo(1) }),
    run("recent", 2),
    run("newest", 60), // pretend it is the newest completed (e.g. syncs stopped)
  ];
  const picked = selectRunsToPrune(runs, { cutoffIso: daysAgo(7), keepRunId: "newest", maxRuns: 10 });
  assert.deepEqual(picked.map((r) => r.id), ["old-1", "old-2"]);
});

await test("selectRunsToPrune: oldest first and capped", () => {
  const runs = [run("a", 10), run("b", 30), run("c", 20)];
  const picked = selectRunsToPrune(runs, { cutoffIso: daysAgo(7), keepRunId: null, maxRuns: 2 });
  assert.deepEqual(picked.map((r) => r.id), ["b", "c"]);
});

await test("prune deletes only old completed runs' raw rows, stamps runs, keeps the rest", async () => {
  const db = createDb({
    runs: [run("old-1", 30), run("old-2", 20), run("failed", 25, "failed"), run("recent", 1), run("newest", 0.01)],
    raw: [
      ...rawFor("old-1", 4),
      ...rawFor("old-2", 3),
      ...rawFor("failed", 2),
      ...rawFor("recent", 5),
      ...rawFor("newest", 5),
    ],
  });
  const res = await pruneRawRecords({
    db, organizationId: ORG, externalSource: "slabcloud", retentionDays: 7, maxRuns: 10, now: () => NOW,
  });
  assert.equal(res.ok, true, res.error);
  assert.equal(res.keptNewestRunId, "newest");
  assert.equal(res.runsPruned, 2);
  assert.equal(res.rowsDeleted, 7);
  const left = new Set(db.state.raw.map((r) => r.sync_run_id));
  assert.deepEqual([...left].sort(), ["failed", "newest", "recent"]);
  const old1 = db.state.runs.find((r) => r.id === "old-1");
  assert.equal(old1.raw_records_pruned_at, NOW);
  assert.equal(old1.raw_records_pruned_count, 4);
  assert.equal(db.state.runs.length, 5, "sync run rows are never deleted");

  // Second pass: nothing left to do (already stamped).
  const again = await pruneRawRecords({
    db, organizationId: ORG, externalSource: "slabcloud", retentionDays: 7, maxRuns: 10, now: () => NOW,
  });
  assert.equal(again.runsPruned, 0);
  assert.equal(again.rowsDeleted, 0);
});

await test("prune never touches another org or another source", async () => {
  const db = createDb({
    runs: [
      run("mine-old", 30),
      run("mine-new", 0.01),
      { ...run("other-org-old", 30), organization_id: OTHER_ORG },
      { ...run("other-org-new", 0.01), organization_id: OTHER_ORG },
      { ...run("smith-old", 30), external_source: "slabsmith" },
      { ...run("smith-new", 0.01), external_source: "slabsmith" },
    ],
    raw: [
      ...rawFor("mine-old", 2),
      ...rawFor("other-org-old", 2, OTHER_ORG),
      ...rawFor("smith-old", 2),
    ],
  });
  const res = await pruneRawRecords({
    db, organizationId: ORG, externalSource: "slabcloud", retentionDays: 7, maxRuns: 10, now: () => NOW,
  });
  assert.equal(res.rowsDeleted, 2);
  assert.deepEqual(
    [...new Set(db.state.raw.map((r) => r.sync_run_id))].sort(),
    ["other-org-old", "smith-old"]
  );
});

await test("only the newest completed run survives when every run is old", async () => {
  const db = createDb({
    runs: [run("r1", 40), run("r2", 30), run("r3", 20)],
    raw: [...rawFor("r1", 1), ...rawFor("r2", 1), ...rawFor("r3", 1)],
  });
  const res = await pruneRawRecords({
    db, organizationId: ORG, externalSource: "slabcloud", retentionDays: 7, maxRuns: 10, now: () => NOW,
  });
  assert.equal(res.keptNewestRunId, "r3");
  assert.deepEqual(db.state.raw.map((r) => r.sync_run_id), ["r3"]);
});

await test("maxRuns caps a pass (oldest first)", async () => {
  const db = createDb({
    runs: [run("a", 40), run("b", 30), run("c", 20), run("d", 10), run("new", 0.01)],
    raw: ["a", "b", "c", "d", "new"].flatMap((id) => rawFor(id, 1)),
  });
  const res = await pruneRawRecords({
    db, organizationId: ORG, externalSource: "slabcloud", retentionDays: 7, maxRuns: 2, now: () => NOW,
  });
  assert.deepEqual(res.runs.map((r) => r.id), ["a", "b"]);
  assert.equal(db.state.raw.length, 3);
});

await test("dryRun counts but deletes and stamps nothing", async () => {
  const db = createDb({ runs: [run("old", 30), run("new", 0.01)], raw: [...rawFor("old", 6), ...rawFor("new", 2)] });
  const res = await pruneRawRecords({
    db, organizationId: ORG, externalSource: "slabcloud", retentionDays: 7, maxRuns: 5, dryRun: true, now: () => NOW,
  });
  assert.equal(res.ok, true);
  assert.equal(res.rowsDeleted, 6);
  assert.equal(db.state.raw.length, 8);
  assert.equal(db.calls.deletes.length, 0);
  assert.equal(db.calls.updates.length, 0);
});

await test("no completed runs → ok, nothing deleted", async () => {
  const db = createDb({ runs: [run("f", 30, "failed")], raw: rawFor("f", 3) });
  const res = await pruneRawRecords({ db, organizationId: ORG, externalSource: "slabcloud", now: () => NOW });
  assert.equal(res.ok, true);
  assert.equal(db.state.raw.length, 3);
});

await test("query error (e.g. migration not applied) → ok:false, no throw, nothing deleted", async () => {
  const db = createDb({
    runs: [run("old", 30), run("new", 0.01)],
    raw: rawFor("old", 3),
    failOn: { table: TABLE_SYNC_RUNS, op: "select" },
  });
  const res = await pruneRawRecords({ db, organizationId: ORG, externalSource: "slabcloud", now: () => NOW });
  assert.equal(res.ok, false);
  assert.match(res.error, /query failed/);
  assert.equal(db.state.raw.length, 3);
});

await test("delete error → ok:false, no throw", async () => {
  const db = createDb({
    runs: [run("old", 30), run("new", 0.01)],
    raw: rawFor("old", 3),
    failOn: { table: TABLE_RAW_RECORDS, op: "delete" },
  });
  const res = await pruneRawRecords({ db, organizationId: ORG, externalSource: "slabcloud", now: () => NOW });
  assert.equal(res.ok, false);
  assert.match(res.error, /delete failed/);
});

await test("missing org / source / db → ok:false without any query", async () => {
  assert.equal((await pruneRawRecords({ db: createDb(), externalSource: "slabcloud" })).ok, false);
  assert.equal((await pruneRawRecords({ db: createDb(), organizationId: ORG })).ok, false);
  assert.equal((await pruneRawRecords({ organizationId: ORG, externalSource: "slabcloud" })).ok, false);
});

await test("maybePrune: skipped when disabled or the write did not succeed", async () => {
  const db = createDb({ runs: [run("old", 30), run("new", 0.01)], raw: rawFor("old", 3) });
  assert.equal(
    await maybePruneRawRecordsAfterSync({ db, organizationId: ORG, externalSource: "slabcloud", writeSucceeded: true, env: {} }),
    null
  );
  assert.equal(
    await maybePruneRawRecordsAfterSync({
      db, organizationId: ORG, externalSource: "slabcloud", writeSucceeded: false,
      env: { SLAB_RAW_RETENTION_PRUNE_ENABLED: "1" },
    }),
    null
  );
  assert.equal(db.state.raw.length, 3);
});

await test("maybePrune: prunes when enabled after a successful write", async () => {
  const db = createDb({ runs: [run("old", 30), run("new", 0.01)], raw: [...rawFor("old", 3), ...rawFor("new", 1)] });
  const res = await maybePruneRawRecordsAfterSync({
    db, organizationId: ORG, externalSource: "slabcloud", writeSucceeded: true,
    env: { SLAB_RAW_RETENTION_PRUNE_ENABLED: "1" }, logger: null,
  });
  assert.equal(res.rowsDeleted, 3);
  assert.equal(db.state.raw.length, 1);
  assert.deepEqual(summarizeRawRetention(res), {
    enabled: true, ok: true, cutoff: res.cutoff, runs_pruned: 1, rows_deleted: 3, error: null,
  });
  assert.deepEqual(summarizeRawRetention(null), { enabled: false });
});

await test("backlog script: dry-run by default, flags parsed and clamped", () => {
  const d = parseArgs([]);
  assert.equal(d.confirm, false);
  assert.deepEqual(d.sources, ["slabcloud", "slabsmith"]);
  assert.equal(d.retentionDays, 7);
  const c = parseArgs(["--confirm", "--source", "slabcloud", "--retention-days", "0", "--runs-per-batch", "999"]);
  assert.equal(c.confirm, true);
  assert.deepEqual(c.sources, ["slabcloud"]);
  assert.equal(c.retentionDays, 7);
  assert.equal(c.runsPerBatch, 50);
  assert.throws(() => parseArgs(["--yes"]), /Unknown flag/);
});

if (failures) {
  console.error(`\n${failures} test(s) failed`);
  process.exit(1);
}
console.log("\nall rawRecordRetention tests passed");
