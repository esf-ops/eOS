import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * The portal keeps its own session, separate from staff eliteOS heads (which share a cookie across
 * *.eliteosfab.com), so a staff sign-in never leaks into the portal or the other way around.
 */
const url = String(import.meta.env.VITE_SUPABASE_URL ?? "").trim();
const key = String(import.meta.env.VITE_SUPABASE_ANON_KEY ?? "").trim();

export const supabase: SupabaseClient | null =
  url && key
    ? createClient(url, key, { auth: { storageKey: "esf-dealer-portal", persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } })
    : null;

/** Demo sign-in exists only in `vite dev` and the phone demo build; production builds drop it entirely. */
export const DEMO_USERS = (import.meta.env.DEV || import.meta.env.VITE_DEMO_STANDALONE === "1")
  ? [
      { token: "demo:dana", email: "dana@example.test", label: "Dana Demo", hint: "Designer with jobs at every stage" },
      { token: "demo:casey", email: "casey@example.test", label: "Casey Demo", hint: "New member: accept terms, set up payouts" },
      { token: "demo:jordan", email: "jordan@example.test", label: "Jordan Demo", hint: "Submitted a customer before Dana did" },
      { token: "demo:sam", email: "sam@example.test", label: "Sam Demo", hint: "Homebuilder, approved but hasn't set up payouts" },
    ]
  : [];

/** Demo only: the code every demo email accepts. */
export const DEMO_CODE = (import.meta.env.DEV || import.meta.env.VITE_DEMO_STANDALONE === "1") ? "123456" : "";

/** Members stay signed in on a device for this long, then sign in again (the Brain enforces it too). */
export const SESSION_DAYS = 30;
