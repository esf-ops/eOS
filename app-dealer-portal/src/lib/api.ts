export type Stage = "submitted" | "approved" | "invoiced" | "ready" | "on_the_way" | "paid" | "declined" | "withdrawn";
export interface Job {
  id: string;
  job_name: string;
  customer_name: string;
  path: "referral" | "sale";
  location: string;
  submitted_at: string;
  quote_ref: string | null;
  stage: Stage;
  message: string | null;
  invoice_total_cents: number | null;
  reward_cents: number | null;
  estimated_reward_cents?: number | null;
  payout_due_by: string | null;
  paid_at: string | null;
  payout_note?: string | null;
  row_version: number;
}
export interface Banner { headline: string; body: string; sponsor: string | null }
export interface PortalHome {
  member: { full_name: string; email: string; status: string; terms_accepted: boolean; payout_status: "not_started" | "pending" | "ready"; payout_method: string | null };
  account: { display_name: string };
  program: { name: string; status: string; rate_bps: number; terms_version: string; terms_text: string; locations: string[]; payout_sla_hours: number } | null;
  banners: Banner[];
  can_submit: boolean;
  today: string;
  totals: { ready_cents: number; on_the_way_cents: number; paid_year_cents: number; paid_cents: number };
  jobs: Job[];
}
export interface PublicHome { program: { name: string; rate_bps: number; terms_version: string; terms_text: string } | null; banners: Banner[] }

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// Dev uses the local proxy; a production build without VITE_BACKEND_URL cannot reach any API.
const LOCAL = (import.meta.env.DEV || import.meta.env.VITE_DEMO_STANDALONE === "1");
const BASE = LOCAL ? "" : String(import.meta.env.VITE_BACKEND_URL ?? "").trim().replace(/\/+$/, "");

export const portalApi = (token: string, path: string, method = "GET", body?: unknown) => request<PortalHome>(token, path, method, body);
/** Signed-out calls (home banner, sign-up). */
export const publicApi = <T,>(path: string, method = "GET", body?: unknown) => request<T>(null, path, method, body);
export const ROLES = ["Designer", "Homebuilder", "Contractor", "Other"] as const;
/** "2%" from basis points; 2% if the program isn't loaded yet. */
export const rateText = (bps: number | undefined | null) => pct(bps ?? 200);

async function request<T>(token: string | null, path: string, method: string, body?: unknown): Promise<T> {
  if (!LOCAL && !BASE) throw new ApiError(503, "The portal isn't open yet.");
  const res = await fetch(`${BASE}/api/dealer-portal${path}`, {
    method,
    cache: "no-store",
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => {
    throw new ApiError(0, "Can't reach the portal. Check your connection and try again.");
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) throw new ApiError(res.status, data?.error ?? "Something went wrong. Please try again.");
  return data as T;
}

export const usd = (cents: number, whole = false) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 });
export const pct = (bps: number) => `${bps / 100}%`;
export const day = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
export const when = (iso: string) => new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
