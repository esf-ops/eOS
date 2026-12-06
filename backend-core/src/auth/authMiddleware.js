import { createClient } from "@supabase/supabase-js";

import { APPLICATION_ROLES } from "./eosGovernanceConstants.js";
import { withSupabaseCallTiming } from "../lib/requestStageTimer.mjs";

export const ALLOWED_ROLES = APPLICATION_ROLES;

function requiredEnv(name) {
  const v = String(process.env[name] ?? "").trim();
  if (!v) throw new Error(`Missing required env var: ${name}`);
  return v;
}

let _authAdminClientInstance = null;
function supabaseAdminClient() {
  if (!_authAdminClientInstance) {
    const url = requiredEnv("SUPABASE_URL");
    const key = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
    _authAdminClientInstance = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: withSupabaseCallTiming() }
    });
  }
  return _authAdminClientInstance;
}

export function getBearerToken(req) {
  const h = String(req.header("authorization") ?? "").trim();
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : "";
}

async function loadUserProfileOrNull(supabase, userId) {
  const { data, error } = await supabase
    .from("user_profiles")
    .select("id,email,full_name,role,department,is_active,user_kind,last_login_at,organization_id,job_title")
    .eq("id", userId)
    .limit(1);
  if (error) {
    const msg = String(error.message ?? "");
    // Degrade gracefully if newer columns are absent
    if (msg.toLowerCase().includes("job_title")) {
      const { data: r2, error: e2 } = await supabase
        .from("user_profiles")
        .select("id,email,full_name,role,department,is_active,user_kind,last_login_at,organization_id")
        .eq("id", userId)
        .limit(1);
      if (e2) {
        if (String(e2.message ?? "").includes("organization_id")) {
          const { data: r3, error: e3 } = await supabase
            .from("user_profiles")
            .select("id,email,full_name,role,department,is_active,user_kind,last_login_at")
            .eq("id", userId)
            .limit(1);
          if (e3) throw new Error(e3.message);
          return r3?.[0] ?? null;
        }
        throw new Error(e2.message);
      }
      return r2?.[0] ?? null;
    }
    if (msg.includes("organization_id")) {
      const { data: retry, error: e2 } = await supabase
        .from("user_profiles")
        .select("id,email,full_name,role,department,is_active,user_kind,last_login_at")
        .eq("id", userId)
        .limit(1);
      if (e2) throw new Error(e2.message);
      return retry?.[0] ?? null;
    }
    throw new Error(error.message);
  }
  return data?.[0] ?? null;
}

/**
 * Sign-ins with no user_profiles row are refused, never auto-created.
 *
 * eliteOS accounts are created by System Admin (invite → profile upsert) or, for ESF Rewards members, by
 * staff approval (profile with user_kind "dealer_partner"). Supabase Auth public sign-up is on for the
 * project, so an unknown auth user can be anyone; giving them an internal viewer profile used to let them
 * through every route that only checks requireAuth(). They now get 403 until an admin sets them up.
 */
export const NO_PROFILE_CODE = "account_not_set_up";

/**
 * Outside users (user_kind "dealer_partner": partner-quote users and ESF Rewards members) may only use
 * these Brain routes through requireAuth(). Everything else is internal and refuses them, so a route
 * that forgets a head or role check is still closed to outsiders. ESF Rewards member routes
 * (/api/dealer-portal/*) do not use requireAuth() and verify the member themselves.
 * Add a route here only when it is built for outside users and enforces its own scope.
 */
export const OUTSIDE_USER_ROUTES = Object.freeze({
  exact: ["/api/me", "/api/me/heads", "/api/me/preferences", "/api/auth/log-login", "/api/auth/log-event"],
  prefixes: ["/api/partner-quote/"]
});
export const OUTSIDE_USER_CODE = "outside_user_internal_route";

function requestPath(req) {
  const raw = String(req?.originalUrl ?? req?.url ?? "");
  const path = raw.split("?")[0].split("#")[0].replace(/\/+$/, "") || "/";
  return path;
}

/** True when an outside (dealer_partner) user may reach this request's route. Unknown path = no. */
export function outsideUserMayUse(req) {
  const path = requestPath(req);
  if (!path.startsWith("/api/")) return false;
  if (/(^|\/)\.\.?(\/|$)|%2e|%2f|%5c/i.test(path)) return false; // no dot segments or encoded separators
  if (OUTSIDE_USER_ROUTES.exact.includes(path)) return true;
  return OUTSIDE_USER_ROUTES.prefixes.some((p) => path.startsWith(p));
}

const isOutsideUser = (profile) => String(profile?.user_kind ?? "").trim() === "dealer_partner";

/** Profile facts read from user_profiles by requireAuth/optionalAuth, keyed by the request they were read for. */
const authLoadedProfiles = new WeakMap();

/**
 * user_kind / organization_id that this module's auth middleware loaded from user_profiles for
 * this exact request, or null when the request was authenticated some other way (callers must then query).
 * @param {import("express").Request} req
 * @returns {{ userId: string, userKind: string, organizationId: string | null } | null}
 */
export function authLoadedProfileFor(req) {
  const loaded = req ? authLoadedProfiles.get(req) : null;
  if (!loaded || String(req.user?.id || "") !== loaded.userId) return null;
  return loaded;
}

function attachUser(req, authUser, profile) {
  const fullName = profile?.full_name || "";
  const organizationId = profile?.organization_id != null ? String(profile.organization_id).trim() : "";
  const userKind = String(profile?.user_kind ?? "internal").trim() || "internal";
  req.user = {
    id: authUser.id,
    email: profile?.email || authUser.email || "",
    role: profile?.role || "viewer",
    fullName,
    full_name: fullName,
    department: profile?.department || null,
    organization_id: organizationId || null,
    user_kind: userKind,
    isActive: profile?.is_active !== false,
    // Display-only fields — do not use for access checks
    job_title: profile?.job_title ?? null
  };
  if (profile) {
    authLoadedProfiles.set(req, {
      userId: String(authUser.id),
      userKind: String(profile.user_kind ?? ""),
      organizationId: profile.organization_id != null ? String(profile.organization_id) : null
    });
  }
}

export function requireAuth() {
  return async function requireAuthMiddleware(req, res, next) {
    try {
      const token = getBearerToken(req);
      if (!token) return res.status(401).json({ ok: false, error: "Missing bearer token" });

      const supabase = supabaseAdminClient();
      const { data, error } = await supabase.auth.getUser(token);
      if (error || !data?.user) return res.status(401).json({ ok: false, error: "Invalid token" });

      let profile;
      try {
        profile = await loadUserProfileOrNull(supabase, data.user.id);
      } catch {
        return res.status(500).json({ ok: false, error: "Failed to load user profile" });
      }
      if (!profile) {
        return res.status(403).json({ ok: false, code: NO_PROFILE_CODE, error: "This sign-in isn't set up for eliteOS. Ask an admin to invite you." });
      }
      attachUser(req, data.user, profile);

      if (!req.user.isActive) return res.status(403).json({ ok: false, error: "User inactive" });
      if (isOutsideUser(profile) && !outsideUserMayUse(req)) {
        return res.status(403).json({ ok: false, code: OUTSIDE_USER_CODE, error: "Forbidden" });
      }
      next();
    } catch (e) {
      res.status(500).json({ ok: false, error: String(e?.message || e) });
    }
  };
}

export function optionalAuth() {
  return async function optionalAuthMiddleware(req, _res, next) {
    try {
      const token = getBearerToken(req);
      if (!token) return next();

      const supabase = supabaseAdminClient();
      const { data, error } = await supabase.auth.getUser(token);
      if (error || !data?.user) return next();

      const profile = await loadUserProfileOrNull(supabase, data.user.id);
      // Unknown sign-ins, inactive users and outside users off their routes are treated as anonymous.
      if (!profile || profile.is_active === false || (isOutsideUser(profile) && !outsideUserMayUse(req))) return next();
      attachUser(req, data.user, profile);
      next();
    } catch {
      next();
    }
  };
}

export function requireRole(allowedRoles) {
  const allow = Array.isArray(allowedRoles) ? allowedRoles : [];
  return function requireRoleMiddleware(req, res, next) {
    const role = String(req.user?.role ?? "");
    if (!role) return res.status(401).json({ ok: false, error: "Missing auth user" });
    if (role === "admin" || role === "super_admin") return next();
    if (allow.includes(role)) return next();
    return res.status(403).json({ ok: false, error: "Forbidden" });
  };
}

