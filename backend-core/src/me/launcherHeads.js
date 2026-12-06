import { DEALER_SAFE_HEAD_SLUG_SET, EOS_HEAD_SLUGS, isKnownHeadSlug } from "../auth/eosGovernanceConstants.js";
import { isElite100EstimateStudioEnabled } from "../elite100EstimateStudio/elite100EstimateStudioConfig.mjs";
import { isElite100QuoteFlowEnabled } from "../elite100QuoteFlow/elite100QuoteFlowConfig.mjs";
import { inferHeadDeploymentStatus, resolveHeadDeploymentUrl } from "./headDeploymentUrls.js";

/**
 * Canonical launcher cards — slugs MUST align with `user_head_access.head_slug`
 * and `EOS_HEAD_SLUGS`. Href prefixes are SPA routing hints (not enforced here).
 */
export const HEAD_LAUNCHER_CATALOG = [
  {
    slug: "executive",
    label: "eliteOS Executive Head",
    description: "Analytics, trends, and operating summary — Titans Flowing widget for Today.",
    category: "Leadership",
    href: "/executive"
  },
  {
    slug: "brain_health",
    label: "eliteOS Brain Health Head",
    description: "Sync health, ingest signals, and operational cadence for the eliteOS Brain.",
    category: "Operations",
    href: "/brain-health"
  },
  {
    slug: "system_admin",
    label: "eliteOS System Admin Head",
    description: "User governance, head access assignments, and auditing.",
    category: "Administration",
    href: "/system-admin"
  },
  {
    slug: "org_directory",
    label: "eliteOS Org Directory",
    description: "Plan departments, roles, reporting lines, and recommended eliteOS access (planning only).",
    category: "People",
    href: "/org-directory",
    roleNote: "Does not change actual user permissions — use System Admin for head access."
  },
  {
    slug: "account_directory",
    label: "Account Directory",
    description: "Customer and prospect accounts, estimating contacts, locations, and QuickBooks links.",
    category: "Revenue",
    href: "/account-directory",
    roleNote:
      "Standalone account identity — not wired into Estimate Studio yet. Requires account_directory head access; edit/archive/QuickBooks link actions use role-mapped capabilities."
  },
  {
    slug: "pricing_admin",
    label: "eliteOS Pricing Admin Head",
    description: "Material tiers, add-ons, and quote pricing policy (authorized staff only).",
    category: "Administration",
    href: "/pricing-admin",
    roleNote: "eliteOS Brain APIs still require pricing_admin head access and route-level role checks."
  },
  {
    slug: "sales",
    label: "eliteOS Sales Head",
    description: "Sales dashboard preview: sync health, starter KPIs, and attribution-labeled revenue views.",
    category: "Revenue",
    href: "/sales",
    roleNote: "Preview only until approved account attribution mappings and dashboard parity are complete."
  },
  {
    slug: "sales_ops",
    label: "eliteOS Sales Ops Head",
    description: "Personalized sales plans, scorecards, and Monday-backed account operations for the assigned salesperson.",
    category: "Revenue",
    href: "/sales-ops",
    roleNote:
      "Requires sales_ops head access. Normal reps see only their own plan and currently assigned Monday accounts. Managers see only explicitly assigned direct reports. Distinct from the Sales dashboard head (`sales`)."
  },
  {
    slug: "quote",
    label: "eliteOS Internal Estimate Head",
    description: "Create and revise internal estimates (measurement + pricing workspace).",
    category: "Revenue",
    href: "/quote",
    roleNote:
      "Internal Estimate uses Brain head slug `quote` for access checks — distinct from Quote Library (`quote_library`), Public Quote (`public_quote`), and Partner Quote (`partner_quote`). APIs still enforce permissions per request."
  },
  {
    slug: "quote_library",
    label: "eliteOS Quote Library Head",
    description: "Search, filter, manage, and move quotes from estimate to sold job.",
    category: "Revenue",
    href: "/quote-library",
    roleNote: "Account-centered quote operations and handoff docs; distinct from Public Quote and Internal Estimate."
  },
  {
    slug: "custom_quote",
    label: "eliteOS Custom Quote Head",
    description: "Off-program / non-Elite-100 material quotes with backend markup/uplift pricing.",
    category: "Revenue",
    href: "/custom-quote",
    roleNote:
      "ESF internal only — not for dealers, partners, or public users. Saves to Quote Library with quote_source custom_quote."
  },
  {
    slug: "estimate_builder",
    label: "eliteOS Estimate Builder",
    description: "Beta: blank-canvas estimate built from smart line items, priced by the existing eliteOS engines.",
    category: "Revenue",
    href: "/estimate-builder",
    roleNote:
      "ESF internal only — beta. Grant per user in System Admin. Saves to Quote Library with quote_source estimate_builder."
  },
  {
    slug: "production",
    label: "eliteOS Production Head",
    description: "Production pacing and throughput views.",
    category: "Operations",
    href: "/production"
  },
  {
    slug: "shop_tv",
    label: "eliteOS Shop Floor TV Head",
    description: "Live floor-facing boards (operational tempo).",
    category: "Operations",
    href: "/shop-tv"
  },
  {
    slug: "install_dashboard",
    label: "Install Dashboard",
    description: "Daily install route, job details, notes, and field-ready information.",
    category: "Field",
    href: "/install-dashboard",
    roleNote: "Read-only Installer Day View — no schedule editing or Moraware writeback in v1."
  },
  {
    slug: "jobs_command_center",
    label: "Jobs Command Center",
    description: "One place for every QuickBooks job with Moraware production context beside the money.",
    category: "Sales / Accounts",
    href: "/jobs",
    roleNote: "Admin / super_admin only in v1. Read-only. Exact identity links only — no writeback."
  },
  {
    slug: "esf_rewards",
    label: "ESF Rewards",
    description: "Members who send ESF jobs: approve members and credit, reconcile paid invoices, send payouts.",
    category: "Sales / Accounts",
    href: "/esf-rewards",
    roleNote: "Admins have it automatically. Grant per user in System Admin. Approving credit and reconciling decide who gets paid."
  },
  {
    slug: "esf_rewards_member",
    label: "ESF Rewards (members)",
    description: "The member app: register jobs, track rewards, request payouts.",
    category: "Sales / Accounts",
    href: "/rewards",
    roleNote: "Given automatically to ESF Rewards members when staff approve them. Not for ESF staff."
  },
  {
    slug: "install",
    label: "eliteOS Install Head",
    description: "Install scheduling and install-day boards.",
    category: "Field",
    href: "/install"
  },
  {
    slug: "purchasing",
    label: "eliteOS Purchasing Head",
    description: "Procurement workflows (future).",
    category: "Finance & supply",
    href: "/purchasing"
  },
  {
    slug: "customer_service",
    label: "eliteOS Customer Service Head",
    description: "Service queue and CX workflows.",
    category: "Service",
    href: "/customer-service"
  },
  { slug: "hr", label: "eliteOS HR Head", description: "Workforce quality grading — supervisor-logged mistakes and weekly letter grades.", category: "People", href: "/hr" },
  {
    slug: "safety",
    label: "eliteOS Safety Head",
    description: "Compliance and safety programs.",
    category: "People",
    href: "/safety"
  },
  {
    slug: "marketing",
    label: "eliteOS Marketing Head",
    description: "Positioning and campaign assets.",
    category: "Commercial",
    href: "/marketing"
  },
  {
    slug: "finance",
    label: "eliteOS Finance Head",
    description:
      "Governed Accrual P&L, Balance Sheet, A/R, A/P, cash, and reconciliation from QuickBooks prepared facts (read-only).",
    category: "Finance & supply",
    href: "/finance",
    roleNote:
      "Requires finance head access. Roles: admin, super_admin, executive, finance, accounting. QuickBooks remains read-only. Distinct from QuickBooks Intelligence."
  },
  {
    slug: "quickbooks_intelligence",
    label: "eliteOS QuickBooks Intelligence",
    description:
      "AR risk, revenue concentration, payment behavior, estimate conversion, and deterministic finance insights from QuickBooks staging (read-only).",
    category: "Finance & supply",
    href: "/quickbooks-intelligence",
    roleNote:
      "Requires quickbooks_intelligence head access. Roles: admin, super_admin, executive, finance, accounting. System Admin assigns access — it does not host this page. No raw_payload or customer/vendor PII in the UI."
  },
  {
    slug: "elite100_estimate_studio",
    label: "Elite 100 Estimate Studio",
    description:
      "Elite 100 estimating workspace — AI Takeoff Review, Studio scope/pricing, and Digital Estimate publish.",
    category: "Revenue",
    href: "/elite100-estimate-studio",
    roleNote:
      "Requires elite100_estimate_studio head access (System Admin) and ELITE100_ESTIMATE_STUDIO_ENABLED=1 on Brain. Not granted by role defaults. Public Digital Estimate is a separate customer head and does not appear here."
  },
  {
    slug: "elite100_quote_flow",
    label: "Elite 100 Quote Flow",
    description:
      "Clean Elite 100 workflow — Inbox, Estimate Queue (Set Scope), and Estimates. Separate from Estimate Studio.",
    category: "Revenue",
    href: "/elite100-quote-flow",
    roleNote:
      "Requires elite100_quote_flow head access (System Admin) and ELITE100_QUOTE_FLOW_ENABLED=1 on Brain. Not granted by role defaults."
  },
  {
    slug: "reports",
    label: "eliteOS Reports Head",
    description: "Curated BI and exports.",
    category: "Insights",
    href: "/reports"
  },
  {
    slug: "partner_quote",
    label: "eliteOS Partner Quote Head",
    description: "Dealer quoting (Partner Quoting Platform).",
    category: "Partner",
    href: "/partner-quote"
  },
  {
    slug: "dealer_resources",
    label: "eliteOS Dealer Resources Head",
    description: "Partner- and dealer-facing resources.",
    category: "Partner",
    href: "/dealer-resources"
  },
  {
    slug: "ai_takeoff",
    label: "AI Takeoff Lab",
    description: "Upload plans, extract countertop measurement evidence, and review AI-generated takeoffs before quote import.",
    category: "Revenue",
    href: "/takeoff",
    roleNote: "Internal preview — AI-assisted plan takeoff for estimators. Import to Internal Estimate remains disabled until QA gates pass consistently."
  },
  {
    slug: "slab_inventory",
    label: "eliteOS Slab Inventory Head",
    description: "Browse the cached SlabCloud slab inventory — colors, materials, dimensions, racks, and photos (read-only).",
    category: "Inventory",
    href: "/slab-inventory",
    roleNote:
      "Read-only v1 — reads the normalized SlabCloud cache; no holds, allocation, or writeback. Price group shown is the imported source value, not slabOS pricing authority. Backend APIs still require slab_inventory head access per request."
  },
  {
    slug: "live_inventory",
    label: "Live Inventory",
    description: "Live slab and remnant stock browser with measure, paint match, inquire, and share tools.",
    category: "Inventory",
    href: "/live-inventory",
    roleNote:
      "Dedicated live inventory head — separate from Slab Inventory (Elite 100 / catalog / kiosk surfaces). Read-only stock from the governed cache; no holds or writeback in v1. Tools roll out behind this head without changing app-slab-inventory."
  },
  {
    slug: "visualizer",
    label: "slabOS Visualizer",
    description: "Upload a kitchen photo and preview countertop materials with AI concept rendering.",
    category: "Revenue",
    href: "/visualizer",
    roleNote:
      "Concept visualization only — not an estimate, measurement, layout, inventory reservation, or production drawing. Does not write to quotes or inventory."
  },
  {
    slug: "slab_ai",
    label: "slabOS AI Studio",
    description:
      "Catalog of specialized AI coworkers for remnant marketing, shop troubleshooting, scope drafting, and customer care.",
    category: "Operations",
    href: "/slab-ai",
    roleNote:
      "AI orchestration head — drafts and assists only. Does not own pricing, inventory quantities, or machine setpoints. Live model calls use server-side keys; mock mode is for local testing."
  }
];

/** Convenience launcher row — not an `EOS_HEAD_SLUGS` head (no `user_head_access` / `requireHeadAccess`). */
export const PUBLIC_QUOTE_LAUNCHER_ROW = Object.freeze({
  slug: "public_quote",
  label: "eliteOS Public Quote Head",
  description: "Customer-facing quote experience (no login required at destination).",
  category: "Revenue",
  href: "/quote/public",
  roleNote: "Public eliteOS head — link only; destination does not use this session."
});

const ALL_KNOWN = new Set(EOS_HEAD_SLUGS);

/** @deprecated Use `DEALER_SAFE_HEAD_SLUG_SET` from `eosGovernanceConstants.js` — kept for launcher callers. */
export const DEALER_VISIBLE_SLUGS = DEALER_SAFE_HEAD_SLUG_SET;

function sanitizeSlugSet(slugs) {
  const out = new Set();
  for (const s of slugs) {
    const v = String(s ?? "").trim();
    if (isKnownHeadSlug(v)) out.add(v);
  }
  return out;
}

function intersectDealerSlugs(slugSet) {
  const out = new Set();
  for (const slug of slugSet) {
    if (DEALER_VISIBLE_SLUGS.has(slug)) out.add(slug);
  }
  return out;
}

/**
 * Fallback when no `user_head_access` rows — once rows exist they fully replace defaults.
 */
function defaultSlugSet(role, userKind) {
  const r = String(role ?? "viewer").trim();
  const kind = String(userKind ?? "internal").trim();

  if (kind === "dealer_partner") {
    // "quote" (Internal Estimate) intentionally excluded — dealer_partner users must not see or reach
    // internal estimate routes. DEALER_SAFE_HEAD_SLUGS also no longer includes "quote" for the same reason.
    return sanitizeSlugSet(["partner_quote", "dealer_resources"]);
  }
  if (r === "admin") {
    // The member app head is for outside ESF Rewards members only; staff use "esf_rewards".
    return new Set(EOS_HEAD_SLUGS.filter((s) => s !== "esf_rewards_member"));
  }
  if (r === "executive") {
    // Jobs Command Center stays admin/super_admin-only until explicitly opened (FEATURE_DECISIONS).
    const ex = EOS_HEAD_SLUGS.filter((s) => s !== "system_admin" && s !== "jobs_command_center" && s !== "esf_rewards" && s !== "esf_rewards_member");
    return new Set(ex);
  }

  const base = new Set(["brain_health"]);
  const roleHints = {
    sales: ["sales", "sales_ops", "quote", "quote_library", "custom_quote", "visualizer", "reports", "account_directory"],
    estimator: ["quote", "quote_library", "custom_quote", "visualizer", "reports", "account_directory"],
    accounting: ["finance", "reports", "pricing_admin", "quickbooks_intelligence"],
    production: ["production", "shop_tv", "reports"],
    shop_tv: ["shop_tv"],
    installer: ["install_dashboard", "install"],
    purchasing: ["purchasing"],
    finance: ["finance", "reports", "pricing_admin", "quickbooks_intelligence"],
    dealer_admin: ["partner_quote", "dealer_resources", "quote"],
    dealer_user: ["partner_quote", "dealer_resources", "quote"],
    viewer: [],
    hr: ["hr"],
    safety: ["safety"],
    marketing: ["marketing"],
    customer_service: ["customer_service"]
  };
  const extra = roleHints[r] ?? [];
  for (const x of extra) {
    if (ALL_KNOWN.has(x)) base.add(x);
  }
  return sanitizeSlugSet([...base]);
}

function isAdminRole(role) {
  return String(role ?? "").trim() === "admin";
}

/** Admin / executive / super_admin: launcher shows the full head catalog (URLs still env-driven). */
function hasLauncherFullCatalogRole(role) {
  const r = String(role ?? "").trim().toLowerCase();
  return r === "admin" || r === "executive" || r === "super_admin";
}

/**
 * @param {typeof HEAD_LAUNCHER_CATALOG[number]} row
 * @param {boolean} enabled
 * @param {'assigned' | 'role_default' | 'admin_roadmap' | 'full_catalog'} visibilityReason
 */
function enrichLauncherHead(row, enabled, visibilityReason) {
  const urlRaw = resolveHeadDeploymentUrl(row.slug);
  const url = urlRaw || null;
  const status = inferHeadDeploymentStatus(urlRaw);
  const is_available = Boolean(enabled && url);
  return {
    slug: row.slug,
    title: row.label,
    label: row.label,
    description: row.description,
    href: row.href,
    category: row.category,
    enabled,
    visibilityReason,
    url,
    status,
    is_available,
    role_note: row.roleNote ? String(row.roleNote) : null
  };
}

function enrichPublicQuoteHead() {
  const row = PUBLIC_QUOTE_LAUNCHER_ROW;
  const urlRaw = resolveHeadDeploymentUrl(row.slug);
  const url = urlRaw || null;
  const status = inferHeadDeploymentStatus(urlRaw);
  return {
    slug: row.slug,
    title: row.label,
    label: row.label,
    description: row.description,
    href: row.href,
    category: row.category,
    enabled: true,
    visibilityReason: /** @type {const} */ ("role_default"),
    url,
    status,
    is_available: Boolean(url),
    role_note: row.roleNote ? String(row.roleNote) : null
  };
}

/**
 * Shared resolver for `/api/me/heads` and `requireHeadAccess` — same grants as launcher actionable set.
 *
 * @param {ReturnType<import("@supabase/supabase-js").createClient>} supabase
 * @param {{ id: string, email?: string, role?: string, isActive?: boolean }} reqUser
 * @returns {Promise<{
 *   ok: false,
 *   error: string
 * } | {
 *   ok: true,
 *   active: false,
 *   id: string,
 *   email: string,
 *   role: string,
 *   userKind: string,
 *   dealer: boolean,
 *   isAdminRole: boolean,
 *   launcherFullCatalog: boolean,
 *   actionableGrantSet: Set<string>,
 *   explicitDbGrantSet: Set<string>,
 *   usedExplicitAssigns: boolean,
 *   explicitDealerSubset: Set<string>
 * } | {
 *   ok: true,
 *   active: true,
 *   id: string,
 *   email: string,
 *   role: string,
 *   userKind: string,
 *   dealer: boolean,
 *   isAdminRole: boolean,
 *   launcherFullCatalog: boolean,
 *   actionableGrantSet: Set<string>,
 *   explicitDbGrantSet: Set<string>,
 *   usedExplicitAssigns: boolean,
 *   explicitDealerSubset: Set<string>
 * }>}
 */
export async function resolveHeadAccessContext(supabase, reqUser) {
  const id = pickStr(reqUser?.id);
  const email = pickStr(reqUser?.email);
  const role = pickStr(reqUser?.role ?? "viewer");
  const active = reqUser?.isActive !== false;

  if (!id) {
    return { ok: false, error: "missing_user" };
  }

  if (!active) {
    return {
      ok: true,
      active: false,
      id,
      email,
      role,
      userKind: "internal",
      dealer: false,
      isAdminRole: false,
      launcherFullCatalog: false,
      actionableGrantSet: new Set(),
      explicitDbGrantSet: new Set(),
      usedExplicitAssigns: false,
      explicitDealerSubset: new Set()
    };
  }

  // Prefer user_kind already loaded by requireAuth (req.user.user_kind) to avoid a redundant
  // user_profiles SELECT on every guarded route. Fall back to a DB lookup when not supplied
  // (e.g., direct calls from /api/me/heads that do not go through requireAuth).
  let userKind = pickStr(reqUser?.user_kind || "");
  if (!userKind) {
    const { data: prof, error: pe } = await supabase.from("user_profiles").select("user_kind").eq("id", id).maybeSingle();
    userKind = pe ? "internal" : pickStr(prof?.user_kind || "internal") || "internal";
  }
  const dealer = userKind === "dealer_partner";

  /** @type {Set<string>} */
  let explicitDbGrantSet = new Set();
  try {
    const { data: rows } = await supabase.from("user_head_access").select("head_slug").eq("user_id", id);
    explicitDbGrantSet = sanitizeSlugSet((rows ?? []).map((r) => r.head_slug));
  } catch {
    explicitDbGrantSet = new Set();
  }

  const explicitDealerSubset = intersectDealerSlugs(explicitDbGrantSet);

  const usedExplicitAssigns = explicitDbGrantSet.size > 0;

  /** @type {Set<string>} */
  let actionableGrantSet;
  if (!dealer) {
    actionableGrantSet = usedExplicitAssigns ? new Set(explicitDbGrantSet) : defaultSlugSet(role, userKind);
  } else if (usedExplicitAssigns) {
    actionableGrantSet = new Set(explicitDealerSubset);
  } else {
    actionableGrantSet = intersectDealerSlugs(defaultSlugSet(role, userKind));
  }

  return {
    ok: true,
    active: true,
    id,
    email,
    role,
    userKind,
    dealer,
    isAdminRole: isAdminRole(role),
    launcherFullCatalog: hasLauncherFullCatalogRole(role),
    actionableGrantSet,
    explicitDbGrantSet,
    usedExplicitAssigns,
    explicitDealerSubset
  };
}

/** @typedef {{ slug: string, title: string, label: string, description: string, href: string, category: string, enabled: boolean, visibilityReason: 'assigned' | 'role_default' | 'admin_roadmap' | 'full_catalog', url: string | null, status: 'live' | 'testing' | 'planned', is_available: boolean, role_note: string | null }} LauncherHeadRowApi */

/** @returns {LauncherHeadRowApi[]} */
function headsForLauncherFullCatalog() {
  return HEAD_LAUNCHER_CATALOG.map((row) => enrichLauncherHead(row, true, "full_catalog"));
}

/** @returns {LauncherHeadRowApi[]} */
function headsForInternalNonRoadmap(openGrantSet, usedExplicitAssigns) {
  return HEAD_LAUNCHER_CATALOG.filter((row) => openGrantSet.has(row.slug)).map((row) =>
    enrichLauncherHead(
      row,
      true,
      /** when rows exist everything shown is attributable to assignments */
      usedExplicitAssigns ? "assigned" : "role_default"
    )
  );
}

/** Dealer / partner portfolio — curated slugs only, no internals, no roadmap. */
/** @returns {LauncherHeadRowApi[]} */
function headsForDealerPortfolio(openGrantSet, usedExplicitAssigns, explicitDealerSubsetForVisibility) {
  const slugOrder = HEAD_LAUNCHER_CATALOG.map((r) => r.slug).filter((s) => DEALER_VISIBLE_SLUGS.has(s));
  const visible =
    usedExplicitAssigns ?
      slugOrder.filter((s) => explicitDealerSubsetForVisibility.has(s))
    : [...slugOrder];

  return visible.map((slug) => {
    const row = HEAD_LAUNCHER_CATALOG.find((c) => c.slug === slug);
    if (!row) throw new Error(`launcher catalog missing dealer slug "${slug}"`);
    return enrichLauncherHead(row, openGrantSet.has(slug), usedExplicitAssigns ? "assigned" : "role_default");
  });
}

function appendPublicQuoteIfMissing(heads) {
  const out = [...heads];
  if (out.some((h) => h.slug === PUBLIC_QUOTE_LAUNCHER_ROW.slug)) return out;
  out.push(enrichPublicQuoteHead());
  return out;
}

/**
 * @param {ReturnType<import("@supabase/supabase-js").createClient>} supabase
 * @param {{ id: string, email?: string, role?: string, isActive?: boolean }} reqUser — from attachUser (`req.user`)
 */
export async function buildMeHeadsPayload(supabase, reqUser) {
  const ctx = await resolveHeadAccessContext(supabase, reqUser);

  if (!ctx.ok) {
    return {
      ok: false,
      error: ctx.error,
      heads: [],
      user: null
    };
  }

  if (!ctx.active) {
    return {
      ok: true,
      inactive: true,
      user: {
        id: ctx.id,
        email: ctx.email,
        role: ctx.role,
        userKind: "internal",
        full_name: pickStr(reqUser?.full_name || reqUser?.fullName),
        department: pickStr(reqUser?.department),
        organization_id: reqUser?.organization_id ?? null
      },
      heads: []
    };
  }

  const {
    id,
    email,
    role,
    userKind,
    dealer,
    launcherFullCatalog,
    actionableGrantSet,
    explicitDbGrantSet,
    usedExplicitAssigns,
    explicitDealerSubset
  } = ctx;

  const profileUser = {
    id,
    email,
    role,
    userKind,
    full_name: pickStr(reqUser?.full_name || reqUser?.fullName),
    department: pickStr(reqUser?.department),
    organization_id: reqUser?.organization_id ?? null
  };

  /** Dealer attempted internal-only assigns — no dealer-visible slug survived clamping → secure empty catalog (public quote may still attach). */
  if (usedExplicitAssigns && dealer && explicitDbGrantSet.size > 0 && explicitDealerSubset.size === 0) {
    return {
      ok: true,
      user: profileUser,
      heads: appendPublicQuoteIfMissing([])
    };
  }

  /** @type {LauncherHeadRowApi[]} */
  let heads;

  if (launcherFullCatalog && !dealer) {
    heads = headsForLauncherFullCatalog();
  } else if (dealer) {
    heads = headsForDealerPortfolio(actionableGrantSet, usedExplicitAssigns, explicitDealerSubset);
  } else {
    heads = headsForInternalNonRoadmap(actionableGrantSet, usedExplicitAssigns);
  }

  heads = appendPublicQuoteIfMissing(heads);

  // Elite 100 Estimate Studio: feature-flag + head-access gate (same source as System Admin).
  // Hide when Studio is off, or when the user lacks the head grant / full-catalog role.
  heads = await filterElite100EstimateStudioLauncherHeads(heads, ctx, reqUser);
  heads = await filterElite100QuoteFlowLauncherHeads(heads, ctx, reqUser);

  return {
    ok: true,
    user: profileUser,
    heads
  };
}

/**
 * Show Studio tile when Studio is enabled and the user has Elite 100 access.
 * Access source matches System Admin head grants / full-catalog roles — not a
 * separate hard-coded pilot email/id env list (that list remains advisory only).
 * @param {LauncherHeadDtoApi[]} heads
 * @param {object} ctx
 * @param {object} reqUser
 */
async function filterElite100EstimateStudioLauncherHeads(heads, ctx, _reqUser) {
  const studioOn = isElite100EstimateStudioEnabled(process.env);
  return heads.filter((h) => {
    if (h.slug !== "elite100_estimate_studio") return true;
    if (!studioOn) return false;
    if (ctx.launcherFullCatalog) return true;
    return ctx.actionableGrantSet.has("elite100_estimate_studio");
  });
}

/**
 * Show Quote Flow tile when enabled and the user has elite100_quote_flow access.
 * Not granted by role defaults — explicit head grant (or full-catalog role) required.
 * @param {LauncherHeadDtoApi[]} heads
 * @param {object} ctx
 * @param {object} _reqUser
 */
async function filterElite100QuoteFlowLauncherHeads(heads, ctx, _reqUser) {
  const quoteFlowOn = isElite100QuoteFlowEnabled(process.env);
  return heads.filter((h) => {
    if (h.slug !== "elite100_quote_flow") return true;
    if (!quoteFlowOn) return false;
    if (ctx.launcherFullCatalog) return true;
    return ctx.actionableGrantSet.has("elite100_quote_flow");
  });
}

function pickStr(v) {
  return v != null ? String(v).trim() : "";
}
