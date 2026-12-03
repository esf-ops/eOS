/**
 *   node --experimental-strip-types app-live-inventory/src/lib/quotePrefill.test.ts
 */
import assert from "node:assert/strict";
import {
  buildLiveInventoryQuotePrefill,
  LIVE_INVENTORY_QUOTE_PREFILL_KEY,
  internalEstimateUrl,
  saveLiveInventoryQuotePrefill,
} from "./quotePrefill.ts";

{
  const p = buildLiveInventoryQuotePrefill({
    piece: {
      inventory_id: "1",
      color_name: "X",
      material_name: "Q",
      source_inventory_type: "Remnant",
      thickness_nominal: "3 cm",
      length_actual_in: 60,
      width_actual_in: 26,
    },
    layoutPieces: [
      { label: "A", lengthIn: 110, widthIn: 25.5 },
      { label: "bad", lengthIn: 0, widthIn: 10 },
    ],
    usedSqft: 19.5,
    stoneSqft: 10,
  });
  assert.equal(p.v, 1);
  assert.equal(p.layoutPieces.length, 1);
  assert.equal(p.layoutPieces[0].label, "A");
  assert.equal(LIVE_INVENTORY_QUOTE_PREFILL_KEY, "li.quotePrefill.v1");
  assert.match(internalEstimateUrl(), /^https:\/\//);
  console.log("ok: quote prefill builder");
}

{
  const slab = buildLiveInventoryQuotePrefill({
    piece: {
      inventory_id: "2",
      color_name: "Y",
      material_name: "Q",
      source_inventory_type: "Slab",
      thickness_nominal: "3 cm",
      length_actual_in: 120,
      width_actual_in: 60,
    },
    layoutPieces: [{ label: "A", lengthIn: 100, widthIn: 25.5 }],
  });
  assert.throws(() => saveLiveInventoryQuotePrefill(slab), /Only remnants/);
  console.log("ok: slabs cannot be saved for quote handoff");
}

console.log("\nquotePrefill: all tests passed");
