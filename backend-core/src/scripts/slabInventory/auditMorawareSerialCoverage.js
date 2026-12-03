#!/usr/bin/env node
/**
 * Read-only gap report: Slabsmith stock vs Moraware serial-number identity.
 *
 * Today Brain syncs Moraware accounts/jobs/activities/forms — NOT SerialNumber /
 * SerialNumberAllocation. Until serials are mirrored (and mapped to Slabsmith
 * inventory_id), Live Inventory cannot honestly allocate / consume / return remnants.
 *
 *   node backend-core/src/scripts/slabInventory/auditMorawareSerialCoverage.js
 *
 * Writes nothing. Prints JSON summary to stdout.
 */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";

dotenv.config({ path: join(dirname(fileURLToPath(import.meta.url)), "../../../.env"), quiet: true });

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error(JSON.stringify({ ok: false, error: "SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY: MISSING" }));
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false } });

async function count(table, filter) {
  let q = db.from(table).select("id", { count: "exact", head: true });
  if (filter) q = filter(q);
  const { count: n, error } = await q;
  if (error) throw error;
  return n ?? 0;
}

async function sampleActivePieces(limit = 15) {
  const { data, error } = await db
    .from("slab_inventory")
    .select("inventory_id,external_slab_id,color_name,material_name,source_inventory_type,rack")
    .eq("external_source", "slabsmith")
    .eq("is_active", true)
    .in("source_inventory_type", ["Slab", "Remnant"])
    .order("updated_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data ?? [];
}

/** PostgREST: missing relation → error (PGRST205 / "Could not find the table"). */
async function probeSerialTables() {
  const candidates = [
    "brain_moraware_serial_numbers",
    "moraware_serial_numbers",
    "serial_numbers",
    "brain_moraware_allocations",
    "moraware_allocations",
  ];
  const found = [];
  const missing = [];
  for (const table of candidates) {
    const { error } = await db.from(table).select("*").limit(1);
    if (!error) found.push(table);
    else missing.push({ table, code: error.code || null, message: String(error.message || error).slice(0, 120) });
  }
  return { found, missing };
}

const [activeTyped, activeSlabs, activeRemnants, unnamedColor, latestSync, serialProbe, sample] =
  await Promise.all([
    count("slab_inventory", (q) =>
      q.eq("external_source", "slabsmith").eq("is_active", true).in("source_inventory_type", ["Slab", "Remnant"])
    ),
    count("slab_inventory", (q) =>
      q.eq("external_source", "slabsmith").eq("is_active", true).eq("source_inventory_type", "Slab")
    ),
    count("slab_inventory", (q) =>
      q.eq("external_source", "slabsmith").eq("is_active", true).eq("source_inventory_type", "Remnant")
    ),
    count("slab_inventory", (q) =>
      q
        .eq("external_source", "slabsmith")
        .eq("is_active", true)
        .in("source_inventory_type", ["Slab", "Remnant"])
        .or("color_name.is.null,color_name.eq.")
    ),
    db
      .from("slabcloud_sync_runs")
      .select("id,started_at,finished_at,status,slab_upserted_count,slab_deactivated_count")
      .eq("external_source", "slabsmith")
      .eq("status", "completed")
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle()
      .then((r) => r.data),
    probeSerialTables(),
    sampleActivePieces(),
  ]);

const report = {
  ok: true,
  generated_at: new Date().toISOString(),
  verdict: serialProbe.found.length
    ? "serial_mirror_present_review_mapping"
    : "blocker_no_moraware_serial_mirror",
  slabsmith: {
    active_typed: activeTyped,
    slabs: activeSlabs,
    remnants: activeRemnants,
    unnamed_color: unnamedColor,
    latest_completed_sync: latestSync,
  },
  moraware_serial_mirror: {
    tables_found: serialProbe.found,
    tables_missing: serialProbe.missing,
    note: serialProbe.found.length
      ? "A candidate table exists — inspect schema and mapping before any allocate writeback."
      : "Brain does not mirror Moraware SerialNumber / SerialNumberAllocation. Job notes mentioning piece IDs are not identity. Allocation writeback must stay blocked until serials are synced and mapped 1:1 to Slabsmith inventory_id.",
  },
  next_steps: [
    "Enable a read-only Moraware SerialNumber ingest (Windows JobTrackerAPI5 path if required).",
    "Map SerialNumberName / InventoryID ↔ slab_inventory.inventory_id (exact; no fuzzy).",
    "Only then propose allocate / deallocate / remnant-return writeback (explicit approval).",
  ],
  sample_pieces_needing_serial_tags: sample,
};

console.log(JSON.stringify(report, null, 2));
