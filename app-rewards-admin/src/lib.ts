import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { buildEliteosSupabaseAuthOptions } from "../../shared/eliteos-supabase/eliteosSupabaseAuthOptions";

const url = String(import.meta.env.VITE_SUPABASE_URL ?? "").trim();
const key = String(import.meta.env.VITE_SUPABASE_ANON_KEY ?? "").trim();
export const supabase: SupabaseClient | null = url && key ? createClient(url, key, { auth: buildEliteosSupabaseAuthOptions(url) }) : null;
/** Dev-only demo staff session against the in-memory server. Removed from production builds. */
const LOCAL = (import.meta.env.DEV || import.meta.env.VITE_DEMO_STANDALONE === "1");
export const DEMO_TOKEN = LOCAL && !supabase ? "demo:staff" : null;
const BASE = LOCAL ? "" : String(import.meta.env.VITE_BACKEND_URL ?? "").trim().replace(/\/+$/, "");

export interface Row { id: string; row_version: number; [k: string]: any }
export interface Overview {
  today: string;
  now: string;
  program: Row | null;
  rate_bps: number;
  accounts: Row[];
  members: Row[];
  jobs: Row[];
  applications: Row[];
  payouts: Row[];
  payouts_connected: boolean;
  settings: { locations: string[]; payout_sla_hours: number; banners: { headline: string; body: string; sponsor: string | null; active?: boolean }[] };
}

export async function api<T = Overview>(token: string, path: string, method = "GET", body?: unknown): Promise<T> {
  if (!LOCAL && !BASE) throw new Error("Not configured.");
  const res = await fetch(`${BASE}/api/dealer-rewards-admin${path}`, {
    method,
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => { throw new Error("Can't reach the server."); });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw Object.assign(new Error(data?.error ?? "Something went wrong."), { code: data?.code });
  return data as T;
}
export const usd = (c: number) => (Number(c) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
export const day = (iso?: string | null) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "–");
