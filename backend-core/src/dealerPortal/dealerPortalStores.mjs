/**
 * Storage for Dealer Rewards. Two interchangeable stores:
 *   - memory: local dev + tests only
 *   - supabase: production (requires eliteos_dealer_rewards_v1.sql)
 *
 * Contract: list(table, where), insert(table, row), update(table, where, patch) -> updated rows.
 * `where` values: scalar (=), null (is null), array (in). update() is a compare-and-set: put the
 * expected status/payout_id in `where` and treat zero returned rows as a lost race.
 */

export const TABLES = Object.freeze({
  programs: "dealer_rewards_programs",
  accounts: "dealer_rewards_accounts",
  members: "dealer_rewards_members",
  jobs: "dealer_rewards_jobs",
  applications: "dealer_rewards_applications",
  payouts: "dealer_rewards_payouts",
  events: "dealer_rewards_events"
});
const VERSIONED = new Set(["programs", "accounts", "members", "jobs", "applications", "payouts"]);

export class UniqueViolation extends Error {
  constructor(message = "duplicate") {
    super(message);
    this.code = "unique_violation";
  }
}

const matches = (row, where) =>
  Object.entries(where).every(([k, v]) =>
    Array.isArray(v) ? v.includes(row[k] ?? null) : (row[k] ?? null) === (v ?? null)
  );

/** Mirrors the partial unique indexes in the SQL. */
const UNIQUE = {
  programs: [(r) => r.status !== "ended" && `${r.organization_id}`],
  // one company per name: "Hart Design" and "hart design" are the same company
  accounts: [(r) => `${r.organization_id}|${r.name_norm}`],
  members: [(r) => `${r.organization_id}|${r.email}`, (r) => r.auth_user_id && `${r.auth_user_id}`],
  // final invoice numbers are set at reconciliation; one live job per invoice
  jobs: [(r) => r.invoice_number_norm && !["declined", "withdrawn"].includes(r.status) && `${r.organization_id}|${r.invoice_number_norm}`],
  // one payout per reconciled job: a job can never be paid twice
  payouts: [(r) => `${r.job_id}`]
};

/** @param {object|null} [snapshot] a previous `snapshot()` to restore (demo persistence) */
export function createMemoryStore(snapshot = null) {
  const data = Object.fromEntries(Object.keys(TABLES).map((t) => [t, structuredClone(snapshot?.[t] ?? [])]));
  const assertUnique = (t, row) => {
    for (const keyOf of UNIQUE[t] ?? []) {
      const key = keyOf(row);
      if (key && data[t].some((r) => r.id !== row.id && keyOf(r) === key)) throw new UniqueViolation(t);
    }
  };
  return {
    kind: "memory",
    snapshot: () => structuredClone(data),
    async list(t, where = {}) {
      return data[t].filter((r) => matches(r, where)).map((r) => structuredClone(r));
    },
    async insert(t, row) {
      const now = new Date().toISOString();
      const full = { id: globalThis.crypto.randomUUID(), created_at: now, updated_at: now, ...structuredClone(row) };
      if (VERSIONED.has(t)) full.row_version = 1;
      assertUnique(t, full);
      data[t].push(full);
      return structuredClone(full);
    },
    async update(t, where, patch) {
      const out = [];
      for (const r of data[t]) {
        if (!matches(r, where)) continue;
        const next = { ...r, ...structuredClone(patch), updated_at: new Date().toISOString() };
        if (VERSIONED.has(t)) next.row_version = r.row_version + 1;
        assertUnique(t, next);
        Object.assign(r, next);
        out.push(structuredClone(r));
      }
      return out;
    }
  };
}

const PAGE = 1000;

export function createSupabaseStore(getSupabase) {
  const check = (error) => {
    if (!error) return;
    if (error.code === "23505") throw new UniqueViolation();
    throw new Error(`dealer rewards storage: ${error.message}`);
  };
  const apply = (q, where) => {
    for (const [k, v] of Object.entries(where)) {
      if (Array.isArray(v)) q = q.in(k, v);
      else if (v === null || v === undefined) q = q.is(k, null);
      else q = q.eq(k, v);
    }
    return q;
  };
  return {
    kind: "supabase",
    async list(t, where = {}) {
      const rows = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await apply(getSupabase().from(TABLES[t]).select("*"), where)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, from + PAGE - 1);
        check(error);
        rows.push(...(data ?? []));
        if ((data ?? []).length < PAGE) return rows;
      }
    },
    async insert(t, row) {
      const { data, error } = await getSupabase().from(TABLES[t]).insert(row).select("*").single();
      check(error);
      return data;
    },
    async update(t, where, patch) {
      const full = { ...patch };
      let cond = where;
      if (VERSIONED.has(t)) {
        const current = await this.list(t, where);
        const out = [];
        for (const r of current) {
          const { data, error } = await apply(
            getSupabase().from(TABLES[t]).update({ ...full, updated_at: new Date().toISOString(), row_version: r.row_version + 1 }),
            { ...cond, id: r.id, row_version: r.row_version }
          ).select("*");
          check(error);
          out.push(...(data ?? []));
        }
        return out;
      }
      const { data, error } = await apply(getSupabase().from(TABLES[t]).update(full), cond).select("*");
      check(error);
      return data ?? [];
    }
  };
}
