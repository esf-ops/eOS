/**
 * Live Inventory → Internal Estimate handoff (session draft only — not quote authority).
 * Internal Estimate reads the same key, applies once, and clears it.
 * Billable sq ft = sum of layout piece rectangles; stone % / offcut never price.
 */

export const LIVE_INVENTORY_QUOTE_PREFILL_KEY = "li.quotePrefill.v1";

export type LiveInventoryQuotePrefillPiece = {
  label: string;
  lengthIn: number;
  widthIn: number;
};

export type LiveInventoryQuotePrefill = {
  v: 1;
  createdAt: string;
  piece: {
    inventory_id: string | null;
    color_name: string | null;
    material_name: string | null;
    source_inventory_type: string | null;
    thickness_nominal: string | null;
    length_actual_in: number | null;
    width_actual_in: number | null;
  };
  layoutPieces: LiveInventoryQuotePrefillPiece[];
  /** Informational only — not used as the billed quantity. */
  usedSqft: number | null;
  stoneSqft: number | null;
};

export function buildLiveInventoryQuotePrefill(input: {
  piece: LiveInventoryQuotePrefill["piece"];
  layoutPieces: LiveInventoryQuotePrefillPiece[];
  usedSqft?: number | null;
  stoneSqft?: number | null;
}): LiveInventoryQuotePrefill {
  return {
    v: 1,
    createdAt: new Date().toISOString(),
    piece: input.piece,
    layoutPieces: input.layoutPieces
      .filter((p) => Number.isFinite(p.lengthIn) && Number.isFinite(p.widthIn) && p.lengthIn > 0 && p.widthIn > 0)
      .map((p) => ({
        label: String(p.label || "Piece").trim() || "Piece",
        lengthIn: Math.round(p.lengthIn * 100) / 100,
        widthIn: Math.round(p.widthIn * 100) / 100,
      })),
    usedSqft: input.usedSqft ?? null,
    stoneSqft: input.stoneSqft ?? null,
  };
}

export function saveLiveInventoryQuotePrefill(prefill: LiveInventoryQuotePrefill) {
  if (!prefill.layoutPieces.length) throw new Error("Add at least one layout piece before quoting.");
  if (String(prefill.piece.source_inventory_type || "").toLowerCase() !== "remnant") {
    throw new Error("Only remnants can be quoted from Live Inventory.");
  }
  sessionStorage.setItem(LIVE_INVENTORY_QUOTE_PREFILL_KEY, JSON.stringify(prefill));
}

/** Production Internal Estimate host; override with VITE_INTERNAL_ESTIMATE_URL. */
export function internalEstimateUrl(): string {
  const env = (import.meta as ImportMeta & { env?: Record<string, string> }).env;
  const raw = String(env?.VITE_INTERNAL_ESTIMATE_URL || "https://internal.eliteosfab.com").trim();
  return raw.replace(/\/+$/, "");
}
