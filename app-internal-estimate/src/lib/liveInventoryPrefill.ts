/**
 * Consume a Live Inventory layout handoff (sessionStorage draft).
 * Applies Remnant material group for remnant stock; billed sq ft comes from
 * layout piece rectangles via existing guided-shape math — never from stone % / offcut.
 */

import { normalizeGuidedShapeRoom } from "@quote-lib/guidedShapeGroups";
import { createEstimatorRoom } from "@quote-lib/prototypeQuoteMath";
import type { GuidedPiece, RoomDraft } from "@quote-lib/quoteTypes";

export const LIVE_INVENTORY_QUOTE_PREFILL_KEY = "li.quotePrefill.v1";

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
  layoutPieces: Array<{ label: string; lengthIn: number; widthIn: number }>;
  usedSqft: number | null;
  stoneSqft: number | null;
};

export type LiveInventoryPrefillResult = {
  room: RoomDraft;
  banner: string;
  projectName: string;
  notesLine: string;
  isRemnant: boolean;
};

function newId() {
  return globalThis.crypto?.randomUUID?.() ?? `li-${Math.random().toString(36).slice(2, 10)}`;
}

/** Pure mapping used by apply + tests — length = longer side, depth = shorter (no splash). */
export function layoutPiecesToGuidedPieces(
  layoutPieces: Array<{ label: string; lengthIn: number; widthIn: number }>
): GuidedPiece[] {
  return layoutPieces.map((p, i) => {
    const a = Number(p.lengthIn);
    const b = Number(p.widthIn);
    return {
      id: newId(),
      pieceType: "counter",
      name: String(p.label || `Piece ${i + 1}`).trim() || `Piece ${i + 1}`,
      lengthIn: Math.max(a, b),
      depthIn: Math.min(a, b),
      shape: "rect",
      addSplash: false,
    };
  });
}

function parsePrefill(raw: string | null): LiveInventoryQuotePrefill | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as LiveInventoryQuotePrefill;
    if (data?.v !== 1 || !Array.isArray(data.layoutPieces) || !data.layoutPieces.length) return null;
    const age = Date.now() - Date.parse(data.createdAt);
    if (!Number.isFinite(age) || age < 0 || age > 2 * 60 * 60 * 1000) return null; // 2h TTL
    return data;
  } catch {
    return null;
  }
}

/** Read + clear. Returns null when absent, stale, or invalid. */
export function consumeLiveInventoryQuotePrefill(): LiveInventoryQuotePrefill | null {
  const raw = sessionStorage.getItem(LIVE_INVENTORY_QUOTE_PREFILL_KEY);
  sessionStorage.removeItem(LIVE_INVENTORY_QUOTE_PREFILL_KEY);
  return parsePrefill(raw);
}

export function applyLiveInventoryQuotePrefill(prefill: LiveInventoryQuotePrefill): LiveInventoryPrefillResult {
  const isRemnant = String(prefill.piece.source_inventory_type || "").toLowerCase() === "remnant";
  const materialGroup = isRemnant ? "Remnant" : "Group Promo";
  const guidedPieces = layoutPiecesToGuidedPieces(prefill.layoutPieces);

  const color = String(prefill.piece.color_name || "").trim() || "Unnamed color";
  const item = prefill.piece.inventory_id ? `#${prefill.piece.inventory_id}` : "no item #";
  const stone =
    prefill.piece.length_actual_in != null && prefill.piece.width_actual_in != null
      ? `${prefill.piece.length_actual_in}″ × ${prefill.piece.width_actual_in}″`
      : null;
  const notesLine = [
    `Live Inventory layout handoff · ${isRemnant ? "Remnant" : "Slab"} ${item}`,
    color,
    prefill.piece.material_name || null,
    prefill.piece.thickness_nominal || null,
    stone ? `stone ${stone}` : null,
    prefill.usedSqft != null ? `layout used ~${prefill.usedSqft} ft²` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const room = normalizeGuidedShapeRoom({
    ...createEstimatorRoom(materialGroup),
    name: color,
    materialGroup,
    guidedPieces,
    guidedShapeGroups: [],
    notes: notesLine,
  });

  const banner = isRemnant
    ? `Prefill from Live Inventory remnant ${item}. Material group is Remnant ($/sf). Verify pieces, then Calculate & Save — this did not allocate stock.`
    : `Prefill from Live Inventory slab ${item}. Default group is Promo — change if needed. Verify pieces before saving — this did not allocate stock.`;

  return {
    room,
    banner,
    projectName: `${color} · ${item}`,
    notesLine,
    isRemnant,
  };
}
