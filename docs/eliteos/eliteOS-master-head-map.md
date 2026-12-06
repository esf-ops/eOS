# eliteOS Master Head Map

This document is the **roadmap-level map** of eliteOS “heads” (product surfaces). It exists so future work—human or Cursor—understands the **whole platform** and avoids shipping isolated one-offs that do not fit shared patterns.

**Scope of this file:** documentation only. It does not rename technical internals (`eos_*`, npm scripts, routes, env vars), change application code, or prescribe immediate implementation of every head listed below.

---

## 1. Purpose

**eliteOS** is a **multi-head operating system** for stone fabrication companies. Each head is a focused experience (launcher entry, UI, APIs) that should:

- Connect to the **shared Brain** (Supabase-backed and related backend services).
- Respect **roles**, **auditability**, and (over time) **tenant** boundaries.
- Eventually support **multi-tenant SaaS**: many fabricators, one platform, strict isolation where it matters.

Heads are **not** separate products; they are **coherent slices** of one operating system.

---

## 2. Guiding principle

**Build for Elite / Eric today, but design for 1,000 fabricators tomorrow.**

Near-term shipping can favor Elite workflows and seed data, but **architecture** (data model, org context, integrations, admin configuration) should assume many tenants, not a single hardcoded shop.

---

## 3. Core platform rules

These rules apply across heads unless a head is explicitly experimental and quarantined:

| Rule | Intent |
|------|--------|
| **Shared Brain / Supabase-backed data** | One system of record; heads read/write through governed APIs and schemas. |
| **Role-based access** | Every sensitive action is authorized; “launcher visibility” is not the same as “API permission.” |
| **Audit / action logs** | Material changes are traceable (who, when, what head, what entity). |
| **`organization_id` / tenant-aware data** | Prefer additive tenant columns and org-scoped queries; avoid silent cross-tenant reads. |
| **No hardcoded fabricator-specific assumptions** | Elite can be the **default tenant**, not magic strings scattered through business logic. |
| **Admin-configurable settings** | Behavior that will differ by customer belongs in data/config, not only in env vars long term. |
| **Integration abstraction** | Monday, Moraware, QuickBooks, SlabSmith, etc. are **connectors** with stable app-level contracts. |
| **SaaS-ready where possible** | Prefer patterns that survive RLS, org switchers, and per-tenant branding without rewrites. |

---

## 4. Head categories

Heads are grouped for **navigation and ownership**, not org-chart perfection. A single initiative may touch multiple categories.

| Category | Role in the OS |
|----------|----------------|
| **Platform / Admin** | Identity, governance, health, quality, org and integration settings, audit. |
| **Quote / Revenue** | Consumer, internal, and partner quoting; pipeline; pricing; territories; takeoff and visualization. |
| **Sales / Accounts** | Performance, mapping, accounts, CRM-adjacent flows, marketing analytics, forecast. |
| **Executive / Leadership** | Cross-functional visibility, bottlenecks, reports, branches, expansion. |
| **Production / Shop** | Flow, floor, machines, capacity, CAD/programming, fabrication, QC, rework, maintenance, safety. |
| **Install / Field** | Scheduling, crews, service/warranty, customer experience. |
| **Purchasing / Material** | Readiness, vendors, inventory/slab, SlabSmith, remnants, risk/reorder. |
| **Finance / Accounting** | GL alignment, finance KPIs, job costing, payroll prep, QuickBooks, invoicing/payments. |
| **HR / Workforce** | HR, time/labor, training, knowledge, SOPs, compliance. |
| **Partner / Customer Portals** | External-facing surfaces for dealers, builders, homeowners, kiosk, network. |
| **AI / Automation** | Assistant, notifications, tasks, meetings, follow-ups, automation engine, report builder. |
| **Brand / Resources** | Brand library, marketing assets, documents, communication templates. |
| **SaaS / Multi-Tenant** | Tenant admin, onboarding, marketplace/connectors, billing, support console, implementation wizards, tenant benchmarks. |

---

## 5. Heads list (identified so far)

Status is **conceptual** unless a separate tracker says otherwise. Use the labels in [§7 Status labels](#7-status-labels).

### Platform / Admin

- **Home / Launcher Head** — **`app-home/`**; production **`https://www.eliteosfab.com`**; Supabase sign-in + **`GET /api/me`** / **`GET /api/me/heads`** to render allowed head cards (Brain is source of truth for assignments; admin / executive / `super_admin` see full catalog in the launcher response).
- **System Admin Head** — **`app-system-admin/`**; **`https://system.eliteosfab.com`**; identity and access governance (users, roles, `user_head_access`, invites, lifecycle actions, diagnostics). **Quote Library** owns primary quote search/workflow (separate head below); **Pricing Admin** owns pricing configuration (`FEATURE_DECISIONS.md` §13).  
- **Org Directory Head** — **`app-org-directory/`**; **`https://org.eliteosfab.com`** (env `HEAD_URL_ORG_DIRECTORY`); planning org chart JSON (`org_directory` slug). Does not grant real head access — see `FEATURE_DECISIONS.md` §25.  
- User Management Head  
- Role / Permissions / Head Access Head  
- Brain Health / Sync Admin Head  
- Data Quality Head  
- Identity Resolution Head  
- Admin Dashboard Configuration Head  
- Audit Log / Action History Head  
- Organization / Tenant Settings Head  
- Integration Settings Head  
- Moraware Admin / Integration Mapping Head  

### Quote / Revenue

- Public Consumer Quote Tool (**`app-quote`** — deployed public hostname above)  
- Internal Quoting / **Internal Estimate** Tool (**`app-internal-estimate`** — separate staff head; auth required)  
- **Pricing Admin** Tool (**`app-pricing-admin`** — separate head; `pricing_admin` head access + admin/finance/executive role gate on `/api/pricing-admin/*`; distinct from legacy System Admin quote structure APIs)
- **Quote Library Head** (**`app-quote-library/`** — **`https://quotes.eliteosfab.com`**; plural hostname; `quote_library` head slug; Brain routes `/api/quote-library/*`; account grouping, status workflow, Moraware/QB **entry doc** generation — **no** Moraware/QB writeback automation in v1)  
- **Custom Quote Head** (**`app-custom-quote/`** — **`HEAD_URL_CUSTOM_QUOTE`**; slug `custom_quote`; ESF-only off-program material quotes; `quote_source: custom_quote`; see `docs/quote-platform/custom-quote-tool-plan.md`)  
- Partner Quoting Tool  
- Quote Pipeline / Quote Leads Head  
- Quote Catalog Admin (normalized catalog programs — future; see `quote-catalog-admin-architecture.md`)  
- Quote Source Configuration Head  
- Sales Territory Admin Head  
- Partner Pricing Assignment Head  
- **AI Takeoff Lab** (**`app-ai-takeoff`** — **`https://takeoff.eliteosfab.com`**; slug `ai_takeoff`; live internal head — run inbox, correction audit, approve workflow, validation fix panel; AI review-only; **no quote mutation**; Internal Estimate import **disabled**; approved takeoff = future handoff only)  
- **Elite 100 Quote Flow** (**`app-elite100-quote-flow/`** — slug `elite100_quote_flow`; Brain `/api/elite100-quote-flow/*`; flag `ELITE100_QUOTE_FLOW_ENABLED`; clean Inbox → Estimate Queue (Set Scope) → Estimates staff head; **not** Estimate Studio / Studio V2; Inbox polish: grouped requests, bulk start takeoff, progress stages)
- **Estimate Builder** (**`app-estimate-builder/`** — slug `estimate_builder`; dev port **5181**; launcher env `HEAD_URL_ESTIMATE_BUILDER`; Brain `/api/estimate-builder/*`; blank-canvas line-item estimates — "a quote is a collection of smart estimate items, optionally organized into rooms"; prices only through production `calculateQuote` / `calculateCustomQuote`; saves to Quote Library as `quote_source = estimate_builder`; **controlled beta** (System Admin grants only; does not replace Internal Estimate); AI Takeoff / Digital Estimate / QuickBooks hand-offs are future — `FEATURE_DECISIONS.md` §398)

- Visualize / Layout Quote Head  
- Quote Forecasting / Bid-Close Analytics Head  

### Sales / Accounts

- **Account Directory Head** (`app-account-directory/`, slug **`account_directory`**) — identity spine for customers/accounts (canonical name, contacts, locations, aliases, exact QuickBooks links) plus **Account 360**, the staff-safe customer operating workspace (near-full-screen overlay: maintainable contacts/locations, internal staff notes and follow-ups on the Account Directory UUID, customer A/R, customer quotes/sales orders/invoices/payments, relationship timeline, UUID-linked estimates, deterministic Insights with evidence). Directory audit history is ADMIN/`canViewAudit` only. Lifecycle `status` PATCH is ADMIN-only; ordinary EDIT cannot bypass Status Review. Not a CRM replacement and **not** company Finance (P&L / Balance Sheet / cash / A/P / GL / profitability). Exact identity only — never fuzzy name joins. Status semantics: QuickBooks is authority for established customer vs inactive; Account Directory remains lifecycle authority. Phase 4 classifier is the status-reconciliation authority; Phase 4B is an ADMIN-only one-account Status Review queue for exceptions. Exact Moraware Account IDs attach to the same UUID via governed external links (Option B: many Moraware IDs per AD UUID; each Moraware ID at most one AD UUID) in an admin Moraware Links queue (`FEATURE_DECISIONS.md` §318–§329).
- Sales Performance Head
- **Sales Ops Head** (`app-sales-ops/`, slug **`sales_ops`**, **`https://sales-ops.eliteosfab.com`**, Brain `/api/sales-ops/*`) — versioned sales-plan lifecycle (Plan Admin for authorized users), scorecards with historical target snapshots, and a read-only Monday Account Master List full-fidelity mirror (Account Directory remains canonical identity) with lazy Account 360 (detail, updates, subitems, file metadata, Docs). Distinct from the Sales dashboard (`sales` / `https://sales.eliteosfab.com`). Normal reps see only their own published/effective plan and currently assigned accounts. See `FEATURE_DECISIONS.md` §334–§339.
- Sales Account Mapping Admin Head  
- Account Performance Head  
- Dealer / Builder / Partner Account Head  
- Dealer Success Head  
- CRM / Lead Management Head  
- Marketing / Lead Source Analytics Head  
- Sales Forecast Head  

### Executive / Leadership

- Executive Head  
- Are the Titans Flowing Widget / Head  
- Company Flow / Bottleneck Head  
- Reports Head  
- Branch / Location Performance Head  
- Expansion / Launch Head  

### Production / Shop

- Production Flow Head  
- Shop Floor TV Head  
- Titans / Machines Head  
- Machine Capacity / Resource Mapping Head  
- Programming / CAD Readiness Head  
- Template Head  
- Fabrication Head  
- Quality Control Head  
- Rework / Remake Head  
- Equipment / Maintenance Head  
- Safety Head  

### Install / Field

- **Install Dashboard Head** (**`app-install-dashboard/`** — env **`HEAD_URL_INSTALL_DASHBOARD`**; slug **`install_dashboard`**; Brain routes **`GET /api/install-dashboard/*`**; **read-only v1**) — mobile-first **Installer Day View** for daily route, job details, notes, and field-ready information. Reads Moraware install-day signals from Brain cache (`brain_job_activities`, `brain_job_addresses`, related tables) with optional fixture fallback in non-production. **No** schedule editing, route optimization, or Moraware writeback. Distinct from future **Install Schedule Head** / scheduling optimizer work.
- **Jobs Command Center** (**`app-jobs-command-center/`** — env **`HEAD_URL_JOBS_COMMAND_CENTER`**; slug **`jobs_command_center`**; Brain **`GET /api/jobs-command-center/*`**; **admin / super_admin only in v1**) — one place for every QuickBooks Customer:Job with estimates / sales orders / invoices / open A/R beside Moraware account-linked production jobs. Exact Account Directory links only. No sold-job handoff yet (Moraware is account-level, not 1:1 job link). No QuickBooks or Moraware writeback. See `FEATURE_DECISIONS.md` §399 and `CONNECTED_WORKSPACE_DESIGN.md`.  
- Install Head *(future — scheduling boards; slug `install`)*  
- Install Schedule Head *(future — optimization / dispatch)*  
- Field Crew Head *(future)*  
- Service / Warranty Head  
- Customer Service / Exception Head  
- Customer Experience Head  

### Purchasing / Material

- Purchasing / Material Readiness Head  
- Supplier / Vendor Head  
- **Slab Inventory Head** (**`app-slab-inventory/`** — env `HEAD_URL_SLAB_INVENTORY`; slug `slab_inventory`; Brain routes `/api/slab-inventory/*`; **read-only v1**) — legacy multi-surface head (Elite 100 / Non-Stock / catalog / visualizer + inventory). Remains intact; new live-stock UX lives on **Live Inventory**. SlabCloud/Slabsmith stays the source of truth; no holds, allocation, overrides, or writeback. `price_group` is shown as **imported source price group**, not slabOS pricing authority.
- **Live Inventory** (**`app-live-inventory/`** — env `HEAD_URL_LIVE_INVENTORY`; slug `live_inventory`; reuses `/api/slab-inventory/*` reads via `requireAnyHeadAccess(["slab_inventory","live_inventory"])`; **read-only stock browser**) — dedicated live slab/remnant browser with measure, job layout on the real slab, customer share links, “More like this,” remnant size overlays, sync freshness, and **layout → Internal Estimate remnant-only quote handoff** (staff session draft; full slabs not quoted here; does **not** allocate stock or write Moraware). Paint match / inquire / wishlist / 3D tools still planned. Does **not** host Elite 100 carousels, product catalog, or kiosk surfaces.
- **slabOS AI Studio** (**`app-slab-ai/`** — env `HEAD_URL_SLAB_AI`; slug `slab_ai`; Next.js App Router) — catalog of specialized AI tools (remnant marketing, bridge saw/CNC troubleshooter, quote scope drafting, stone care, account brief). Orchestration only; mock mode without keys; does not own pricing, inventory qty, or machine setpoints. Knowledge Hub with hybrid lexical+semantic retrieval + OCR; Phase 5 read-only operational context via Brain adapters (§367–§371).
- SlabSmith Integration Head
- Remnant Head  
- Material Risk / Reorder Recommendation Head  

### Finance / Accounting

- Accounting Head  
- **Finance Head** (`app-finance/`, slug **`finance`**, env **`HEAD_URL_FINANCE`**) — eliteOS owner command center for governed Accrual P&L, Balance Sheet, A/R, A/P, cash, reconciliation, monthly statement exploration, and bounded account/transaction detail via `GET /api/finance/*`. Roles: admin, super_admin, executive, finance, accounting + head access. QuickBooks read-only; browser never queries `qb_finance_*` or receives QuickBooks/internal IDs. Historical views require stored snapshots and equivalent-period coverage. Distinct from QuickBooks Intelligence and from **Account Directory Account 360** (customer-specific facts only).
- Job Costing Head  
- Payroll Prep / Workforce Cost Head  
- **QuickBooks Intelligence Head** (`app-quickbooks-intelligence/`, slug **`quickbooks_intelligence`**, env **`HEAD_URL_QUICKBOOKS_INTELLIGENCE`**) — Phase 4D read-only AR/revenue/payment/estimate-flow insights via `GET /api/admin/quickbooks/intelligence/executive`. Roles: admin, super_admin, executive, finance, accounting + head access. **System Admin** assigns access only — it does **not** host this page. No AI, no `raw_payload`, no writeback.  
- QuickBooks / Accounting Integration Head — connector/import/sync-health surfaces (future; distinct from Intelligence Head).  
- Invoice / Payment Status Head  

### HR / Workforce

- HR / Onboarding Head  
- Workforce / Time & Labor Head  
- Training Head  
- Knowledge Base Head  
- SOP Builder / Admin Process Head  
- Compliance / Policy Head  

### Partner / Customer Portals

- Partner Portal Head  
- **Dealer Portal** (**`app-dealer-portal/`**, staff side **`app-rewards-admin/`**) — kiosk clone with member sign-in (email code) and ESF Rewards (submit a job, request payout; staff Queue / Reconcile / Payouts / Members + CSV / Settings); head slugs `esf_rewards` (staff, grant in System Admin) and `esf_rewards_member` (outside members only); **built locally, not deployed, API flag off**; see `dealer-portal-rewards.md`  
- Dealer Resource Library Head  
- Builder Portal Head  
- Customer Portal Head  
- Homeowner Quote / Status Portal Head  
- Digital Kiosk Head  
- ESFN / Partner Network Head  

### AI / Automation

- AI Assistant Head  
- Notifications / Alerts Head  
- Tasks / Action Items Head  
- Meeting Head  
- Automated Follow-Up Head  
- Firehose / Automation Engine Head  
- Report Builder Head  

### Brand / Resources

- Brand & Resource Library Head  
- Marketing Asset Library Head  
- Document / File Library Head  
- Customer Communication Templates Head  

### SaaS / Multi-Tenant

- Tenant / Organization Admin Head  
- SaaS Onboarding Head  
- Integration Marketplace / Connector Head  
- Tenant Billing / Subscription Head  
- Multi-Tenant Support Console Head  
- Implementation / Setup Wizard Head  
- Moraware Mapping Setup Wizard  
- Tenant Public Quote Branding Head  
- Tenant Pricing Template Library  
- Tenant Analytics Benchmarking Head  

---

## 6. Current priority order (near term)

This is **execution priority**, not a claim that lower items are unimportant. It keeps vertical slices shippable for Elite while laying groundwork for scale.

1. **Public Quote Tool MVP** — homeowner-safe path end-to-end.  
2. **Quote Pipeline / Sales follow-up** — operational handling of leads and statuses.  
3. **Pricing + Territory Admin** — governed rules and routing, not spreadsheet chaos.  
4. **Monday integration hardening** — reliable sync, clear failure modes, env + future tenant config.  
5. **Private hosted preview** — controlled environment for Eric/stakeholders.  
6. **Moraware Admin foundation** — mapping and health without destabilizing Brain sync.  
7. **Sales Head trust / account mapping** — confidence in “who owns what account.”  
8. **Production / Titans visibility** — leadership and shop alignment on reality.  
9. **Internal Quote Tool** — staff-grade quoting on shared pricing.  
10. **Partner Quote Tool** — partner-grade economics with correct redaction and roles.  

Revisit this order as customer risk and revenue impact shift.

---

## 7. Status labels

Use consistent labels in roadmaps, ADRs, and issues:

| Label | Meaning |
|-------|---------|
| **Planned** | Intent documented; no meaningful implementation yet. |
| **Scaffolded** | Shell UI/API/route exists; not safe for real workflows. |
| **In progress** | Active development; may work in dev only. |
| **Working locally** | Demo-ready on developer machines; may lack auth, data, or ops hardening. |
| **Deployed preview** | Hosted for a limited audience; still iterating. |
| **Production-ready** | Meets agreed SLOs for security, data integrity, and support for a defined scope. |

A head can combine surfaces at different statuses (e.g. “Pipeline **Working locally**, Monday **In progress**”).

---

## 8. Do not overbuild

This master map is a **shared mental model and roadmap**, not a directive to implement every head immediately.

- Prefer **production-ready vertical slices** (quote → pipeline → follow-up → integration) over breadth without depth.  
- New work should **name which head(s)** it serves and which **platform rules** it obeys (especially org, audit, and integration boundaries).  
- When in doubt, **narrow the slice**, ship, measure, then expand—still aligned to this map so the platform stays one coherent **eliteOS**.

---

## Deliverable

**Created:** `docs/eliteos/eliteOS-master-head-map.md`  

**Contents:** Purpose, guiding principle, core platform rules, thirteen head categories, full enumerated head list (as specified), near-term priority order (1–10), recommended status labels, and an explicit “do not overbuild” note.

**Not changed:** Application code, backend routes, SQL, deployments, or technical internal naming.

**Tests:** None run (documentation-only; no markdown lint task in scope).
