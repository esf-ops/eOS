/**
 * ESF Rewards rules (simplified with Chris, 2026-12-04). Stupid simple:
 *
 *   SIGN UP     name, email, company, role, phone + accept the terms -> ESF approves -> email-code sign-in
 *   SUBMIT      one form: job name, customer, ESF location, sale or referral, quote/invoice # (optional, add later)
 *   QUEUE       ESF approves or declines each job (the first to submit a customer gets credit)
 *   RECONCILE   once the job is installed and the invoice is paid in full, ESF enters the final invoice
 *               number and paid total -> 2% of it is the member's reward, ready to pay out
 *   PAYOUT      the member taps Request payout any time -> finance sends it through the payout provider
 *
 * Every step is stored and logged (dealer_rewards_events) for reporting.
 * Internal names (dealer_partner, rewards_account) are legacy identifiers; members never see "partner".
 * No HTTP, no email. Money only moves through an injected payouts provider (Stripe Global Payouts, see dealerPortalStripePayouts.mjs).
 */
import { UniqueViolation } from "./dealerPortalStores.mjs";
import { centralDate, looksLikeTaxId, normalizeInvoiceNumber, parseDollarsToCents, rewardCents } from "./rewardsMath.mjs";

export class DealerPortalError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const bad = (message, code = "invalid") => new DealerPortalError(400, code, message);
const denied = (message, code = "forbidden") => new DealerPortalError(403, code, message);
const missing = (what) => new DealerPortalError(404, "not_found", `${what} not found.`);
const conflict = (message, code = "conflict") => new DealerPortalError(409, code, message);

const text = (v, max) => String(v ?? "").trim().slice(0, max);
function requiredText(v, max, label) {
  const s = text(v, max);
  if (!s) throw bad(`${label} is required.`);
  if (looksLikeTaxId(s) && !/invoice|quote|phone/i.test(label)) throw bad(`${label} looks like it contains a tax ID. Please remove it.`, "tax_id_refused");
  return s;
}
function optionalText(v, max, label) {
  const s = text(v, max);
  if (!s) return null;
  if (looksLikeTaxId(s)) throw bad(`${label} looks like it contains a tax ID. Please remove it.`, "tax_id_refused");
  return s;
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const sum = (rows, f) => rows.reduce((a, r) => a + Number(f(r) ?? 0), 0);

export const PATHS = Object.freeze(["referral", "sale"]);
export const ROLES = Object.freeze(["Designer", "Homebuilder", "Contractor", "Other"]);
/** The reward rate is fixed for now: 2% of the final paid invoice. */
export const DEFAULT_RATE_BPS = 200;
/** A job still holding its customer for credit. */
const LIVE = ["submitted", "approved", "payable"];

export const normPhone = (v) => String(v ?? "").replace(/\D/g, "").slice(-10);
/** "The Hart Family " -> "thehartfamily": for spotting the same customer or company typed two ways. */
export const normName = (v) => String(v ?? "").toLowerCase().replace(/\(demo\)/g, "").replace(/[^a-z0-9]/g, "");
const normRef = (v) => {
  const n = normalizeInvoiceNumber(v);
  return n && /\d/.test(n) ? n : null;
};

/** Program settings with safe defaults (stored in programs.settings). */
export function programSettings(program) {
  const s = program?.settings ?? {};
  return {
    locations: Array.isArray(s.locations) ? s.locations : [],
    payout_sla_hours: Number.isInteger(program?.payout_sla_hours) ? program.payout_sla_hours : 48,
    banners: Array.isArray(s.banners) ? s.banners : []
  };
}

/**
 * @param {{ store: any, payouts?: { onboardingLink: Function, send: Function } | null, logins?: { provision: Function, setActive: Function } | null, now?: () => Date }} deps
 * payouts: the payout provider (Stripe Global Payouts when its env is set; a fake one in the demo).
 * logins:  Supabase in production, so approving a member creates their email-code sign-in; the demo has none.
 * notify:  the "You're approved" email (dealerPortalEmails.mjs), only when DEALER_PORTAL_WELCOME_EMAIL_ENABLED=1.
 * alerts:  staff alert emails for new sign-ups and jobs (dealerPortalEmails.mjs), only when DEALER_PORTAL_STAFF_ALERTS_ENABLED=1.
 */
export function createDealerPortalService({ store, payouts = null, logins = null, notify = null, alerts = null, now = () => new Date() }) {
  const today = () => centralDate(now());

  async function one(table, where, label) {
    if (where.id !== undefined && !UUID_RE.test(String(where.id))) throw missing(label);
    const [row] = await store.list(table, where);
    if (!row) throw missing(label);
    return row;
  }
  async function cas(table, where, patch) {
    const [row] = await store.update(table, where, patch);
    if (!row) throw conflict("This changed while you were working. Refresh and try again.", "stale");
    return row;
  }
  const log = (orgId, actor, action, entityType, entityId, detail = {}) =>
    store.insert("events", { organization_id: orgId, actor_user_id: actor.userId ?? null, actor_kind: actor.kind, action, entity_type: entityType, entity_id: entityId, detail });

  async function openProgram(orgId) {
    const rows = await store.list("programs", { organization_id: orgId });
    return rows.find((p) => p.status !== "ended") ?? null;
  }
  const rateOf = (program) => (Number.isInteger(program?.rate_bps) ? program.rate_bps : DEFAULT_RATE_BPS);

  // ── Public (signed out) ───────────────────────────────────────────────────

  async function publicHome(orgId) {
    const p = await openProgram(orgId);
    if (!p || p.status !== "active") return { program: null, banners: [] };
    const s = programSettings(p);
    return {
      program: { name: p.name, rate_bps: rateOf(p), terms_version: p.terms_version, terms_text: p.terms_text },
      banners: s.banners.filter((b) => b && b.active !== false).map((b) => ({ headline: String(b.headline ?? ""), body: String(b.body ?? ""), sponsor: b.sponsor ? String(b.sponsor) : null }))
    };
  }

  /** Sign up. ESF approves it before the email can get a sign-in code. */
  async function apply(orgId, body) {
    const p = await openProgram(orgId);
    if (!p || p.status !== "active") throw conflict("Sign-ups aren't open yet.", "program_closed");
    if (body?.website) return; // honeypot: bots fill hidden fields
    const email = text(body?.email, 254).toLowerCase();
    if (!EMAIL_RE.test(email)) throw bad("Enter a valid email.");
    const phone = text(body?.phone, 30);
    if (phone && normPhone(phone).length !== 10) throw bad("Enter a 10-digit phone number.");
    const role = text(body?.role, 40);
    if (!ROLES.includes(role)) throw bad("Choose what you do.");
    if (body?.accept_terms !== true || body?.terms_version !== p.terms_version) throw bad("Please accept the program terms.", "terms_required");
    const row = await store.insert("applications", {
      organization_id: orgId,
      full_name: requiredText(body?.full_name, 120, "Name"),
      company: requiredText(body?.company, 120, "Company"),
      role,
      email,
      phone: phone || null,
      terms_version: p.terms_version,
      terms_accepted_at: now().toISOString(),
      status: "new"
    });
    await log(orgId, { kind: "public", userId: null }, "application.received", "application", row.id);
    if (alerts) await alertLogged(orgId, { kind: "public", userId: null }, "application", row.id, alerts.signUp({ fullName: row.full_name, company: row.company, role: row.role, email: row.email, phone: row.phone }));
  }

  /** Staff alert emails are best-effort: a failure is logged, never thrown, so the sign-up or job always stands. */
  async function alertLogged(orgId, actor, entityType, entityId, pending) {
    const r = await pending;
    await log(orgId, actor, "staff_alert", entityType, entityId, r?.sent ? { sent: true, message_id: r.messageId ?? null } : { sent: false, error: String(r?.error ?? "").slice(0, 200) });
  }

  // ── Member side ───────────────────────────────────────────────────────────

  async function resolveMember(identity) {
    if (!identity?.userId) throw new DealerPortalError(401, "auth_required", "Please sign in.");
    if (identity.sessionExpired) throw new DealerPortalError(401, "session_expired", "Please sign in again.");
    if (identity.userKind !== "dealer_partner") throw denied("This sign-in is not an ESF Rewards account.", "not_dealer");
    const no = () => denied("This sign-in isn't set up for ESF Rewards yet.", "not_enrolled");
    const firstStatus = (m) => (m.terms_accepted_at ? "active" : "enrolling");
    let [member] = await store.list("members", { auth_user_id: identity.userId });
    if (!member) {
      // Demo / pre-linked: an approved member whose sign-in isn't linked yet, matched on the verified email.
      if (!identity.emailConfirmed || !identity.email || !identity.organizationId) throw no();
      const [invite] = await store.list("members", { organization_id: identity.organizationId, email: String(identity.email).trim().toLowerCase(), status: "invited", auth_user_id: null });
      if (!invite) throw no();
      [member] = await store.update("members", { id: invite.id, status: "invited", auth_user_id: null }, { auth_user_id: identity.userId, status: firstStatus(invite) });
      if (!member) throw no();
      await log(member.organization_id, { kind: "designer", userId: identity.userId }, "member.first_sign_in", "member", member.id);
    } else if (member.status === "invited") {
      [member] = await store.update("members", { id: member.id, status: "invited" }, { status: firstStatus(member) });
      if (!member) throw no();
      await log(member.organization_id, { kind: "designer", userId: identity.userId }, "member.first_sign_in", "member", member.id);
    }
    if (identity.organizationId && member.organization_id !== identity.organizationId) throw no();
    if (member.status === "suspended" || member.status === "closed") throw denied("Your rewards access is paused. Please contact ESF.", "suspended");
    const account = await one("accounts", { id: member.rewards_account_id, organization_id: member.organization_id }, "Company");
    return { member, account, program: await openProgram(member.organization_id), actor: { kind: "designer", userId: identity.userId } };
  }

  const canSubmit = (ctx) => ctx.member.status === "active" && ctx.program?.status === "active";

  /** What a member sees about one job. Never another member's data, never internal notes. */
  function jobForMember(r, payout, rate) {
    const invoiced = r.status === "approved" && r.invoice_total_cents != null;
    const stage = payout?.status === "sent" ? "paid" : payout?.status === "available" ? "ready" : payout ? "on_the_way" : invoiced ? "invoiced" : r.status;
    return {
      id: r.id,
      job_name: r.job_name,
      customer_name: r.customer_name,
      path: r.path,
      location: r.location,
      submitted_at: r.submitted_at,
      quote_ref: r.quote_ref ?? null,
      stage,
      message: r.status === "declined" ? r.decline_note ?? null : null,
      invoice_total_cents: r.invoice_total_cents ?? null,
      reward_cents: payout ? Number(payout.amount_cents) : null,
      estimated_reward_cents: invoiced ? rewardCents(Number(r.invoice_total_cents), rate) : null,
      payout_due_by: payout && payout.status !== "sent" ? payout.due_by : null,
      paid_at: payout?.status === "sent" ? payout.sent_at : null,
      // A payout the bank sent back is "on the way" again; tell the member why it's taking longer.
      payout_note: payout && payout.status !== "sent" && Number(payout.return_count ?? 0) > 0 ? "Your bank sent this payout back. Check your bank account below (Change bank account); ESF will send it again." : null,
      row_version: r.row_version
    };
  }

  /** A member back from the provider's setup page: ask once whether their bank is ready now. Never blocks the page. */
  async function refreshPayoutSetup(member) {
    if (!payouts?.checkReady || member.payout_status !== "pending" || !member.payout_account_ref) return member;
    try {
      const r = await payouts.checkReady(member.payout_account_ref);
      if (!r.ready) return member;
      const patch = { payout_status: "ready", payout_method_label: r.label ?? member.payout_method_label ?? null };
      await store.update("members", { id: member.id, payout_status: "pending" }, patch);
      await log(member.organization_id, { kind: "designer", userId: member.auth_user_id ?? null }, "member.payout_ready", "member", member.id);
      return { ...member, ...patch };
    } catch {
      return member;
    }
  }

  async function designerHome(ctx) {
    const { account, program } = ctx;
    const member = await refreshPayoutSetup(ctx.member);
    const [regs, pays] = await Promise.all([store.list("jobs", { member_id: member.id }), store.list("payouts", { member_id: member.id })]);
    const s = programSettings(program);
    const payByReg = new Map(pays.map((p) => [p.job_id, p]));
    const jobs = regs.sort((a, b) => String(b.submitted_at).localeCompare(String(a.submitted_at))).map((r) => jobForMember(r, payByReg.get(r.id), rateOf(program)));
    const year = today().slice(0, 4);
    const sent = pays.filter((p) => p.status === "sent");
    return {
      member: { full_name: member.full_name, email: member.email, status: member.status, terms_accepted: Boolean(member.terms_accepted_at), payout_status: member.payout_status ?? "not_started", payout_method: member.payout_method_label ?? null },
      account: { display_name: account.display_name },
      program: program ? { name: program.name, status: program.status, rate_bps: rateOf(program), terms_version: program.terms_version, terms_text: program.terms_text, locations: s.locations, payout_sla_hours: s.payout_sla_hours } : null,
      banners: (await publicHome(member.organization_id)).banners,
      can_submit: canSubmit(ctx),
      today: today(),
      totals: {
        ready_cents: sum(pays.filter((p) => p.status === "available"), (p) => p.amount_cents),
        on_the_way_cents: sum(pays.filter((p) => p.status === "queued" || p.status === "sending"), (p) => p.amount_cents),
        paid_year_cents: sum(sent.filter((p) => String(p.sent_at).startsWith(year)), (p) => p.amount_cents),
        paid_cents: sum(sent, (p) => p.amount_cents)
      },
      jobs
    };
  }

  /** Only for members ESF added directly (sign-ups accept the terms when they sign up). */
  async function acceptTerms(ctx, body) {
    if (!ctx.program) throw conflict("The rewards program isn't open yet.", "program_closed");
    if (body?.accepted !== true || body?.terms_version !== ctx.program.terms_version) throw bad("Please accept the current program terms.");
    if (ctx.member.terms_accepted_at && ctx.member.terms_version === ctx.program.terms_version) return;
    await store.update("members", { id: ctx.member.id }, { terms_version: ctx.program.terms_version, terms_accepted_at: now().toISOString(), status: ctx.member.status === "enrolling" ? "active" : ctx.member.status });
    await log(ctx.member.organization_id, ctx.actor, "member.terms_accepted", "member", ctx.member.id, { terms_version: ctx.program.terms_version });
  }

  /** Payout setup happens on the payout provider's own pages (bank + tax details never touch ESF). */
  async function startPayoutSetup(ctx, body) {
    if (!payouts) throw new DealerPortalError(503, "payouts_not_connected", "Payout setup isn't available yet.");
    // "Change bank account": only for a member who already finished setup with a provider that supports it.
    const update = body?.update === true && Boolean(ctx.member.payout_account_ref) && typeof payouts.checkReady === "function";
    let link;
    try {
      link = await payouts.onboardingLink({ memberId: ctx.member.id, email: ctx.member.email, name: ctx.member.full_name, existingRef: ctx.member.payout_account_ref ?? null, update });
    } catch (e) {
      console.error(`[dealer-portal] payout setup: ${e?.message ?? e}`);
      throw new DealerPortalError(502, "payout_setup_failed", "Payout setup isn't available right now. Try again in a few minutes.");
    }
    await store.update("members", { id: ctx.member.id }, { payout_status: link.ready ? "ready" : "pending", payout_account_ref: link.accountRef ?? ctx.member.payout_account_ref ?? null, payout_method_label: link.label ?? ctx.member.payout_method_label ?? null });
    await log(ctx.member.organization_id, ctx.actor, update ? "member.payout_update" : "member.payout_setup", "member", ctx.member.id, { ready: Boolean(link.ready) });
    return { url: link.url ?? null };
  }

  /** Other live jobs with the same customer name or quote/invoice #. Shown to ESF in the queue. */
  async function findMatches(orgId, r) {
    const all = await store.list("jobs", { organization_id: orgId, status: LIVE });
    const out = [];
    for (const o of all) {
      if (o.id === r.id) continue;
      const on = [];
      if (r.customer_name_norm && o.customer_name_norm === r.customer_name_norm) on.push("customer name");
      if (r.quote_ref_norm && o.quote_ref_norm === r.quote_ref_norm) on.push("quote #");
      if (on.length) out.push({ job_id: o.id, member_id: o.member_id, submitted_at: o.submitted_at, earlier: String(o.submitted_at) < String(r.submitted_at), on });
    }
    return out;
  }

  /** The one member form. The server's clock decides who submitted a customer first. */
  async function submitJob(ctx, body) {
    if (!canSubmit(ctx)) throw denied("Finish setting up before submitting jobs.", "not_active");
    const s = programSettings(ctx.program);
    const path = body?.path;
    if (!PATHS.includes(path)) throw bad("Choose sale or referral.");
    const location = text(body?.location, 80);
    if (!s.locations.includes(location)) throw bad("Choose an ESF location.");
    const customer = requiredText(body?.customer_name, 120, "Customer name");
    const quote = optionalText(body?.quote_ref, 40, "Quote or invoice number");
    if (quote && !normRef(quote)) throw bad("Check the ESF quote or invoice number.");
    const row = await store.insert("jobs", {
      organization_id: ctx.member.organization_id,
      program_id: ctx.program.id,
      rewards_account_id: ctx.account.id,
      member_id: ctx.member.id,
      path,
      location,
      job_name: requiredText(body?.job_name, 80, "Job name"),
      customer_name: customer,
      customer_name_norm: normName(customer),
      quote_ref: quote,
      quote_ref_norm: quote ? normRef(quote) : null,
      status: "submitted",
      submitted_at: now().toISOString()
    });
    await log(row.organization_id, ctx.actor, "job.submitted", "job", row.id, { path, location, quote_ref: quote });
    if (alerts) {
      const duplicate = (await findMatches(row.organization_id, row)).length > 0;
      await alertLogged(row.organization_id, ctx.actor, "job", row.id, alerts.jobSubmitted({ memberName: ctx.member.full_name, company: ctx.account?.display_name ?? null, jobName: row.job_name, customerName: row.customer_name, location, path, quoteRef: quote, duplicate }));
    }
    return row;
  }

  /** Members can add or fix the ESF quote/invoice # until the job is reconciled. */
  async function setQuoteRef(ctx, id, body) {
    const r = await one("jobs", { id, member_id: ctx.member.id }, "Job");
    if (r.status !== "submitted" && r.status !== "approved") throw conflict("This job can't be changed now.");
    const quote = requiredText(body?.quote_ref, 40, "Quote or invoice number");
    const norm = normRef(quote);
    if (!norm) throw bad("Check the ESF quote or invoice number.");
    await cas("jobs", { id: r.id, status: r.status, row_version: Number(body?.row_version) }, { quote_ref: quote, quote_ref_norm: norm });
    await log(ctx.member.organization_id, ctx.actor, "job.quote_added", "job", r.id, { quote_ref: quote });
  }

  async function withdrawJob(ctx, id) {
    const r = await one("jobs", { id, member_id: ctx.member.id }, "Job");
    await cas("jobs", { id: r.id, status: "submitted" }, { status: "withdrawn" });
    await log(ctx.member.organization_id, ctx.actor, "job.withdrawn", "job", r.id);
  }

  /** The member asks for every ready reward at once. This starts ESF's 48-hour clock. */
  async function requestPayout(ctx) {
    if (ctx.member.status !== "active") throw denied("Your account isn't active.", "not_active");
    if (ctx.member.payout_status !== "ready") throw conflict("Set up payouts first, so ESF can pay you.", "payout_setup_required");
    const ready = await store.list("payouts", { member_id: ctx.member.id, status: "available" });
    if (!ready.length) throw conflict("Nothing is ready to pay out yet.", "nothing_ready");
    const at = now();
    const due = new Date(at.getTime() + programSettings(ctx.program).payout_sla_hours * 3_600_000).toISOString();
    let total = 0;
    for (const p of ready) {
      const [ok] = await store.update("payouts", { id: p.id, status: "available" }, { status: "queued", requested_at: at.toISOString(), due_by: due });
      if (ok) total += Number(p.amount_cents);
    }
    await log(ctx.member.organization_id, ctx.actor, "payout.requested", "member", ctx.member.id, { count: ready.length, amount_cents: total });
    return { requested_cents: total, due_by: due };
  }

  // ── Staff side (eliteOS users with the ESF Rewards head) ──────────────────

  async function adminOverview(ctx) {
    const w = { organization_id: ctx.organizationId };
    const [program, accounts, members, regs, pays, applications] = await Promise.all([
      openProgram(ctx.organizationId),
      store.list("accounts", w),
      store.list("members", w),
      store.list("jobs", w),
      store.list("payouts", w),
      store.list("applications", w)
    ]);
    const accountById = new Map(accounts.map((a) => [a.id, a]));
    const memberById = new Map(members.map((m) => [m.id, m]));
    const regById = new Map(regs.map((r) => [r.id, r]));
    const jobs = [];
    for (const r of regs.sort((a, b) => String(b.submitted_at).localeCompare(String(a.submitted_at)))) {
      const matches = r.status === "submitted" ? await findMatches(ctx.organizationId, r) : [];
      jobs.push({
        ...r,
        member_name: memberById.get(r.member_id)?.full_name ?? null,
        account_name: accountById.get(r.rewards_account_id)?.display_name ?? null,
        matches: matches.map((m) => ({ ...m, member_name: memberById.get(m.member_id)?.full_name ?? null }))
      });
    }
    return {
      today: today(),
      now: now().toISOString(),
      program,
      rate_bps: rateOf(program),
      settings: programSettings(program),
      payouts_connected: Boolean(payouts),
      // Real provider only: its name, "sandbox" or "production", and ESF's available payout balance (null if it can't be read).
      payouts_provider: payouts?.name ?? null,
      payouts_environment: payouts?.environment ?? null,
      payouts_balance_cents: payouts?.balance ? await payouts.balance() : null,
      // A company with no one in it (emptied by a merge) drops out of the lists.
      accounts: accounts.filter((a) => members.some((m) => m.rewards_account_id === a.id) || regs.some((r) => r.rewards_account_id === a.id)).sort((a, b) => String(a.display_name).localeCompare(String(b.display_name))),
      members: members.map((m) => ({ ...m, account_name: accountById.get(m.rewards_account_id)?.display_name ?? null })),
      jobs,
      payouts: pays
        .sort((a, b) => String(a.due_by ?? "9").localeCompare(String(b.due_by ?? "9")))
        .map((p) => {
          const m = memberById.get(p.member_id);
          const r = regById.get(p.job_id);
          return { ...p, member_name: m?.full_name ?? null, rewards_account_id: m?.rewards_account_id ?? null, account_name: accountById.get(m?.rewards_account_id)?.display_name ?? null, payout_ready: m?.payout_status === "ready", job_name: r?.job_name ?? null, customer_name: r?.customer_name ?? null, invoice_number: r?.invoice_number ?? null };
        }),
      applications: applications.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
    };
  }

  /** Creates the program the first time (2% fixed), then saves locations, banners, payout target and terms. */
  async function saveSettings(ctx, body) {
    const current = await openProgram(ctx.organizationId);
    const locations = [...new Set((Array.isArray(body?.locations) ? body.locations : String(body?.locations ?? "").split("\n")).map((l) => text(l, 80)).filter(Boolean))];
    if (!locations.length || locations.length > 30) throw bad("List 1 to 30 ESF locations.");
    const banners = (Array.isArray(body?.banners) ? body.banners : []).slice(0, 8).map((b) => ({
      headline: requiredText(b?.headline, 80, "Banner headline"),
      body: optionalText(b?.body, 160, "Banner text") ?? "",
      sponsor: optionalText(b?.sponsor, 80, "Sponsor"),
      active: b?.active !== false
    }));
    const sla = Number(body?.payout_sla_hours ?? 48);
    if (!Number.isInteger(sla) || sla < 1 || sla > 720) throw bad("The payout target must be 1 to 720 hours.");
    const patch = {
      name: requiredText(body?.name ?? current?.name ?? "ESF Rewards", 80, "Program name"),
      payout_sla_hours: sla,
      settings: { locations, banners },
      terms_version: requiredText(body?.terms_version, 40, "Terms version"),
      terms_text: requiredText(body?.terms_text, 20000, "Terms")
    };
    if (current && current.terms_text !== patch.terms_text && current.terms_version === patch.terms_version) throw bad("Changed terms need a new terms version.");
    const row = current
      ? await cas("programs", { id: current.id, row_version: Number(body?.row_version) }, patch)
      : await store.insert("programs", { ...patch, organization_id: ctx.organizationId, rate_bps: DEFAULT_RATE_BPS, status: "draft" });
    await log(ctx.organizationId, ctx.actor, "program.saved", "program", row.id, { locations: locations.length, banners: banners.length, sla_hours: sla, terms_version: patch.terms_version });
    return row;
  }

  async function setProgramStatus(ctx, body) {
    const p = await openProgram(ctx.organizationId);
    if (!p) throw missing("Program");
    const status = body?.status;
    const allowed = { draft: ["active"], active: ["paused"], paused: ["active"] }[p.status] ?? [];
    if (!allowed.includes(status)) throw bad(`A ${p.status} program can't become ${status}.`);
    const row = await cas("programs", { id: p.id, status: p.status }, { status });
    await log(ctx.organizationId, ctx.actor, `program.${status}`, "program", p.id);
    return row;
  }

  /** A company is just a name members are grouped under. Typed two ways ("Hart Design" / "hart design") = one company. */
  async function findOrCreateAccount(ctx, name) {
    const display = requiredText(name, 120, "Company");
    const norm = normName(display);
    if (!norm) throw bad("Enter the company name.");
    const [found] = await store.list("accounts", { organization_id: ctx.organizationId, name_norm: norm });
    if (found) return found;
    try {
      const row = await store.insert("accounts", { organization_id: ctx.organizationId, display_name: display, name_norm: norm });
      await log(ctx.organizationId, ctx.actor, "account.added", "account", row.id, { name: display });
      return row;
    } catch (e) {
      if (!(e instanceof UniqueViolation)) throw e;
      return (await store.list("accounts", { organization_id: ctx.organizationId, name_norm: norm }))[0];
    }
  }

  /**
   * Approve a sign-up (application_id) or add someone directly. Company: an existing rewards_account_id,
   * or a company name (reused if it already exists). Creates their email-code sign-in, then sends the
   * "You're approved" email when notify is wired. A failed email never undoes the approval.
   * Returns the member row plus welcome_email: "sent" | "failed" | "off".
   */
  async function addMember(ctx, body) {
    const app = UUID_RE.test(String(body?.application_id ?? "")) ? await one("applications", { id: body.application_id, organization_id: ctx.organizationId }, "Sign-up") : null;
    if (app && app.status !== "new") throw conflict("This sign-up was already handled.");
    const account = UUID_RE.test(String(body?.rewards_account_id ?? ""))
      ? await one("accounts", { id: body.rewards_account_id, organization_id: ctx.organizationId }, "Company")
      : await findOrCreateAccount(ctx, body?.company ?? app?.company);
    const email = text(app?.email ?? body?.email, 254).toLowerCase();
    if (!EMAIL_RE.test(email)) throw bad("Enter a valid email.");
    const fullName = requiredText(app?.full_name ?? body?.full_name, 120, "Name");
    const role = app?.role ?? body?.role;
    const [existing] = await store.list("members", { organization_id: ctx.organizationId, email });
    if (existing) throw conflict("A member with that email already exists.");
    // Create the member's email-code sign-in (no password). Refused for any email that is an eliteOS staff login.
    const loginUserId = logins ? await logins.provision({ organizationId: ctx.organizationId, email, fullName }) : null;
    let row;
    try {
      row = await store.insert("members", {
        organization_id: ctx.organizationId,
        rewards_account_id: account.id,
        auth_user_id: loginUserId,
        full_name: fullName,
        email,
        phone: app?.phone ?? optionalText(body?.phone, 30, "Phone"),
        role: ROLES.includes(role) ? role : null,
        status: "invited",
        terms_version: app?.terms_version ?? null,
        terms_accepted_at: app?.terms_accepted_at ?? null,
        payout_status: "not_started"
      });
    } catch (e) {
      if (loginUserId) await logins.setActive(loginUserId, false);
      if (e instanceof UniqueViolation) throw conflict("A member with that email already exists.");
      throw e;
    }
    if (app) await cas("applications", { id: app.id, status: "new" }, { status: "approved" });
    await log(ctx.organizationId, ctx.actor, "member.approved", "member", row.id, { application_id: app?.id ?? null, company: account.display_name });
    let welcome_email = "off";
    if (notify && loginUserId) {
      const program = await openProgram(ctx.organizationId);
      const r = await notify.memberApproved({ fullName, email, company: account.display_name, programName: program?.name ?? null, locations: Array.isArray(program?.locations) ? program.locations : null });
      welcome_email = r?.sent ? "sent" : "failed";
      await log(ctx.organizationId, ctx.actor, "member.welcome_email", "member", row.id, r?.sent ? { sent: true, message_id: r.messageId ?? null } : { sent: false, error: String(r?.error ?? "").slice(0, 200) });
    }
    return { ...row, welcome_email };
  }

  async function declineApplication(ctx, id, body) {
    const a = await one("applications", { id, organization_id: ctx.organizationId }, "Sign-up");
    if (body?.status !== "declined") throw bad("Approve a sign-up by adding the member.");
    await cas("applications", { id: a.id, status: "new" }, { status: "declined" });
    await log(ctx.organizationId, ctx.actor, "application.declined", "application", a.id);
  }

  /** Changed fields only, as { field: [before, after] }, for the event log. */
  const changes = (row, patch) => Object.fromEntries(Object.entries(patch).filter(([k, v]) => (row[k] ?? null) !== (v ?? null)).map(([k, v]) => [k, [row[k] ?? null, v ?? null]]));
  const has = (body, k) => body != null && Object.prototype.hasOwnProperty.call(body, k);

  /**
   * Staff fix a company's name. If the fixed name is a company that already exists ("Hart Desing" -> "Hart Design"),
   * everyone in this company and their jobs move into that one (body.merge === true required). The emptied
   * company stays in the table (nothing is deleted) and drops out of the dashboard.
   */
  async function updateAccount(ctx, id, body) {
    const a = await one("accounts", { id, organization_id: ctx.organizationId }, "Company");
    const display = requiredText(body?.display_name, 120, "Company");
    const norm = normName(display);
    if (!norm) throw bad("Enter the company name.");
    const [into] = (await store.list("accounts", { organization_id: ctx.organizationId, name_norm: norm })).filter((x) => x.id !== a.id);
    if (!into) {
      if (display === a.display_name) return;
      try {
        await cas("accounts", { id: a.id, row_version: Number(body?.row_version) }, { display_name: display, name_norm: norm });
      } catch (e) {
        if (e instanceof UniqueViolation) throw conflict("Another company just took that name. Refresh and try again.");
        throw e;
      }
      await log(ctx.organizationId, ctx.actor, "account.renamed", "account", a.id, { before: a.display_name, after: display });
      return;
    }
    if (body?.merge !== true) throw conflict(`${into.display_name} is already a company. Move everyone into it?`, "company_exists");
    const moved = await moveToAccount(ctx, { rewards_account_id: a.id }, into.id);
    await log(ctx.organizationId, ctx.actor, "account.merged", "account", a.id, { from: a.display_name, into: into.display_name, into_id: into.id, ...moved });
  }

  /** Point every member and job matching `where` at another company. */
  async function moveToAccount(ctx, where, accountId) {
    const w = { organization_id: ctx.organizationId, ...where };
    const members = await store.list("members", w);
    for (const m of members) await store.update("members", { id: m.id, organization_id: ctx.organizationId }, { rewards_account_id: accountId });
    const jobs = await store.list("jobs", w);
    for (const r of jobs) await store.update("jobs", { id: r.id, organization_id: ctx.organizationId }, { rewards_account_id: accountId });
    return { members: members.length, jobs: jobs.length };
  }

  /** Staff fix what a member typed: name, phone, role, company. Email is the sign-in and isn't changed here. */
  async function editMember(ctx, m, body) {
    const patch = {};
    if (has(body, "full_name")) patch.full_name = requiredText(body.full_name, 120, "Name");
    if (has(body, "phone")) patch.phone = optionalText(body.phone, 30, "Phone");
    if (has(body, "role")) patch.role = ROLES.includes(body.role) ? body.role : null;
    let account = null;
    if (UUID_RE.test(String(body?.rewards_account_id ?? ""))) account = await one("accounts", { id: body.rewards_account_id, organization_id: ctx.organizationId }, "Company");
    else if (has(body, "company")) account = await findOrCreateAccount(ctx, body.company);
    const diff = changes(m, patch);
    const moving = account && account.id !== m.rewards_account_id;
    if (!Object.keys(diff).length && !moving) return;
    await cas("members", { id: m.id, row_version: Number(body?.row_version) }, { ...patch, ...(moving ? { rewards_account_id: account.id } : {}) });
    if (moving) {
      const jobs = await store.list("jobs", { organization_id: ctx.organizationId, member_id: m.id });
      for (const r of jobs) await store.update("jobs", { id: r.id, organization_id: ctx.organizationId }, { rewards_account_id: account.id });
      const [from] = await store.list("accounts", { id: m.rewards_account_id });
      diff.company = [from?.display_name ?? null, account.display_name];
    }
    if (diff.full_name && logins?.setName && m.auth_user_id) await logins.setName(m.auth_user_id, patch.full_name);
    await log(ctx.organizationId, ctx.actor, "member.edited", "member", m.id, { changes: diff });
  }

  /** Staff fix a sign-up before approving it (wrong email, misspelled company, ...). */
  async function editApplication(ctx, id, body) {
    const a = await one("applications", { id, organization_id: ctx.organizationId }, "Sign-up");
    if (a.status !== "new") throw conflict("This sign-up was already handled.");
    const patch = {};
    if (has(body, "full_name")) patch.full_name = requiredText(body.full_name, 120, "Name");
    if (has(body, "company")) {
      patch.company = requiredText(body.company, 120, "Company");
      if (!normName(patch.company)) throw bad("Enter the company name.");
    }
    if (has(body, "role")) patch.role = ROLES.includes(body.role) ? body.role : null;
    if (has(body, "phone")) patch.phone = optionalText(body.phone, 30, "Phone");
    if (has(body, "email")) {
      patch.email = text(body.email, 254).toLowerCase();
      if (!EMAIL_RE.test(patch.email)) throw bad("Enter a valid email.");
    }
    const diff = changes(a, patch);
    if (!Object.keys(diff).length) return;
    await cas("applications", { id: a.id, status: "new", row_version: Number(body?.row_version) }, patch);
    await log(ctx.organizationId, ctx.actor, "application.edited", "application", a.id, { changes: diff });
  }

  /** Staff fix a job's details: job name, customer, location, quote #. Money and status aren't touched. */
  async function editJob(ctx, id, body) {
    const r = await one("jobs", { id, organization_id: ctx.organizationId }, "Job");
    const patch = {};
    if (has(body, "job_name")) patch.job_name = requiredText(body.job_name, 80, "Job name");
    if (has(body, "customer_name")) {
      patch.customer_name = requiredText(body.customer_name, 120, "Customer name");
      patch.customer_name_norm = normName(patch.customer_name);
    }
    if (has(body, "location")) {
      patch.location = text(body.location, 80);
      const program = await openProgram(ctx.organizationId);
      if (patch.location !== r.location && !programSettings(program).locations.includes(patch.location)) throw bad("Choose an ESF location.");
    }
    if (has(body, "quote_ref")) {
      const quote = optionalText(body.quote_ref, 40, "Quote or invoice number");
      if (quote && !normRef(quote)) throw bad("Check the ESF quote or invoice number.");
      patch.quote_ref = quote;
      patch.quote_ref_norm = quote ? normRef(quote) : null;
    }
    const diff = changes(r, patch);
    delete diff.customer_name_norm;
    delete diff.quote_ref_norm;
    if (!Object.keys(diff).length) return;
    await cas("jobs", { id: r.id, row_version: Number(body?.row_version) }, patch);
    await log(ctx.organizationId, ctx.actor, "job.edited", "job", r.id, { changes: diff });
  }

  /** Staff change a member's status (body.status) or fix their details (anything else). */
  async function updateMember(ctx, id, body) {
    const m = await one("members", { id, organization_id: ctx.organizationId }, "Member");
    if (!has(body, "status")) return editMember(ctx, m, body);
    let status;
    if (body?.status === "suspended" || body?.status === "closed") status = body.status;
    else if (body?.status === "restore" && m.status === "suspended") status = !m.auth_user_id ? "invited" : m.terms_accepted_at ? "active" : "enrolling";
    else throw bad("That status is set automatically.");
    await cas("members", { id: m.id, row_version: Number(body?.row_version) }, { status });
    // Suspend/close also turns off the sign-in itself, so it can't be used anywhere in eliteOS.
    if (logins && m.auth_user_id) await logins.setActive(m.auth_user_id, status !== "suspended" && status !== "closed");
    await log(ctx.organizationId, ctx.actor, "member.updated", "member", m.id, { before: m.status, after: status });
  }

  /** Queue: approve credit for a job, or decline it with a note the member sees. No money yet. */
  async function reviewJob(ctx, id, body) {
    const r = await one("jobs", { id, organization_id: ctx.organizationId }, "Job");
    if (r.status !== "submitted") throw conflict("Only a new job can be approved or declined.");
    const at = { id: r.id, status: "submitted", row_version: Number(body?.row_version) };
    if (body?.decision === "declined") {
      const note = requiredText(body?.note, 300, "A note to the member");
      await cas("jobs", at, { status: "declined", decline_note: note, reviewed_by: ctx.actor.userId, reviewed_at: now().toISOString() });
      await log(ctx.organizationId, ctx.actor, "job.declined", "job", r.id, { note });
      return;
    }
    if (body?.decision !== "approved") throw bad("Choose approve or decline.");
    const earlier = (await findMatches(ctx.organizationId, r)).filter((m) => m.earlier);
    const reason = optionalText(body?.credit_note, 500, "Reason");
    if (earlier.length && !reason) throw bad("Someone submitted this customer first. Say why this member gets credit.", "reason_required");
    await cas("jobs", at, { status: "approved", credit_note: reason, reviewed_by: ctx.actor.userId, reviewed_at: now().toISOString() });
    await log(ctx.organizationId, ctx.actor, "job.approved", "job", r.id, { credit_note: reason, earlier_matches: earlier.length });
    await emailMember(ctx, r, "jobApproved", {});
  }

  /** Member emails about one job ("approved", "reward ready"). Best-effort: logged, never thrown, never undoes the step. */
  async function emailMember(ctx, r, kind, extra) {
    if (!notify?.[kind]) return;
    const [m] = await store.list("members", { id: r.member_id, organization_id: ctx.organizationId });
    if (!m || m.status === "suspended" || m.status === "closed" || !m.auth_user_id) return;
    const program = await openProgram(ctx.organizationId);
    const res = await notify[kind]({ fullName: m.full_name, email: m.email, jobName: r.job_name, customerName: r.customer_name, location: r.location, programName: program?.name ?? null, locations: programSettings(program).locations, ...extra });
    await log(ctx.organizationId, ctx.actor, `member.email.${kind}`, "job", r.id, res?.sent ? { sent: true, message_id: res.messageId ?? null } : { sent: false, error: String(res?.error ?? "").slice(0, 200) });
  }

  /**
   * Final invoice sent: ESF has invoiced the customer. Staff enter the final invoice # and total; the member sees
   * "Final invoice sent" with an estimated reward (2% of that total). Can be re-entered to fix a typo until reconciled.
   */
  async function sendInvoice(ctx, id, body) {
    const r = await one("jobs", { id, organization_id: ctx.organizationId }, "Job");
    if (r.status !== "approved") throw conflict("Approve the job first.");
    const invoice = requiredText(body?.invoice_number, 40, "Invoice number");
    const norm = normRef(invoice);
    if (!norm) throw bad("Enter the final ESF invoice number.");
    const total = parseDollarsToCents(body?.invoice_total);
    if (!total) throw bad("Enter the invoice total, like 6,420.00.");
    try {
      await cas("jobs", { id: r.id, status: "approved", row_version: Number(body?.row_version) }, { invoice_number: invoice, invoice_number_norm: norm, invoice_total_cents: total });
    } catch (e) {
      if (e instanceof UniqueViolation) throw conflict("That invoice is already on another job.", "duplicate_invoice");
      throw e;
    }
    const rate = rateOf(await openProgram(ctx.organizationId));
    await log(ctx.organizationId, ctx.actor, r.invoice_total_cents == null ? "job.invoice_sent" : "job.invoice_fixed", "job", r.id, { invoice, total_cents: total, estimated_reward_cents: rewardCents(total, rate) });
  }

  /**
   * Reconcile: the job is installed and the invoice is paid in full. ESF enters the FINAL invoice number and
   * paid total (change orders included); 2% of it is locked as the reward, ready for the member to request.
   */
  async function reconcileJob(ctx, id, body) {
    const r = await one("jobs", { id, organization_id: ctx.organizationId }, "Job");
    if (r.status !== "approved") throw conflict("Approve the job first.");
    const program = await openProgram(ctx.organizationId);
    if (!program || program.status === "draft") throw conflict("The program isn't active.", "program_closed");
    const invoice = requiredText(body?.invoice_number, 40, "Invoice number");
    const norm = normRef(invoice);
    if (!norm) throw bad("Enter the final ESF invoice number.");
    const total = parseDollarsToCents(body?.invoice_total);
    if (!total) throw bad("Enter the final invoice total, like 6,420.00.");
    if (body?.verified_paid !== true) throw bad("Confirm the invoice is paid in full.");
    const rate = rateOf(program);
    const amount = rewardCents(total, rate);
    const note = optionalText(body?.note, 500, "Note");
    try {
      await cas("jobs", { id: r.id, status: "approved", row_version: Number(body?.row_version) }, {
        status: "payable",
        invoice_number: invoice,
        invoice_number_norm: norm,
        invoice_total_cents: total,
        verified_paid: true,
        reconcile_note: note,
        reconciled_by: ctx.actor.userId,
        reconciled_at: now().toISOString()
      });
    } catch (e) {
      if (e instanceof UniqueViolation) throw conflict("That invoice is already on another job.", "duplicate_invoice");
      throw e;
    }
    let payout;
    try {
      payout = await store.insert("payouts", { organization_id: ctx.organizationId, member_id: r.member_id, job_id: r.id, amount_cents: amount, base_cents: total, rate_bps: rate, status: "available", approved_by: ctx.actor.userId, approved_at: now().toISOString(), due_by: null });
    } catch (e) {
      if (!(e instanceof UniqueViolation)) throw e;
    }
    await log(ctx.organizationId, ctx.actor, "job.reconciled", "job", r.id, { invoice, total_cents: total, rate_bps: rate, amount_cents: amount, note });
    if (payout) await emailMember(ctx, r, "rewardReady", { rewardCents: amount, invoiceTotalCents: total });
    return payout;
  }

  /** One provider idempotency key per send attempt: the same key on retries, a NEW one after the bank sent it back. */
  const payoutKey = (p) => (Number(p.return_count ?? 0) > 0 ? `esf-payout-${p.id}-r${Number(p.return_count)}` : `esf-payout-${p.id}`);

  /**
   * The provider says a payment changed after ESF sent it (Stripe webhook, already verified and re-read from Stripe).
   * posted = money left (logged once). failed / returned / canceled = it didn't arrive: the payout goes back to
   * "Requested" with the reason and a fresh 48-hour clock, staff are alerted, and the member sees why.
   * Unknown payments and repeats are ignored, so Stripe can safely deliver an event more than once.
   * @param {{ paymentId: string, read: () => Promise<{ status: string, problem?: string|null }> }} u
   *   read: fetches the payment's CURRENT state from the provider (only called for ESF Rewards payments).
   */
  async function paymentUpdate({ paymentId, read }) {
    const [p] = await store.list("payouts", { provider_ref: String(paymentId) });
    if (!p) return { handled: false, reason: "unknown_payment" }; // not an ESF Rewards payout: ignore
    const { status, problem = null } = await read();
    if (status === "posted") {
      const seen = await store.list("events", { entity_id: p.id, action: "payout.posted" });
      if (!seen.some((e) => e.detail?.provider_ref === paymentId)) await log(p.organization_id, { kind: "public", userId: null }, "payout.posted", "payout", p.id, { provider_ref: paymentId });
      return { handled: true };
    }
    if (!["failed", "returned", "canceled"].includes(status)) return { handled: false, reason: "ignored_status" };
    if (p.status !== "sent") return { handled: false, reason: "not_sent" }; // already reopened (repeat delivery)
    const reason = String(problem || `Stripe marked this payout ${status}. Send it again when ready.`).slice(0, 300);
    const program = await openProgram(p.organization_id);
    const due = new Date(now().getTime() + programSettings(program).payout_sla_hours * 3_600_000).toISOString();
    const [back] = await store.update("payouts", { id: p.id, status: "sent", provider_ref: String(paymentId) }, {
      status: "queued", sent_at: null, sent_by: null, due_by: due, last_error: reason, return_count: Number(p.return_count ?? 0) + 1
    });
    if (!back) return { handled: false, reason: "changed" };
    await log(p.organization_id, { kind: "public", userId: null }, "payout.returned", "payout", p.id, { provider_ref: paymentId, status, amount_cents: Number(p.amount_cents) });
    if (alerts?.payoutReturned) {
      const [m] = await store.list("members", { id: p.member_id });
      const [job] = await store.list("jobs", { id: p.job_id });
      await alertLogged(p.organization_id, { kind: "public", userId: null }, "payout", p.id, alerts.payoutReturned({ memberName: m?.full_name ?? "A member", jobName: job?.job_name ?? "", amountCents: Number(p.amount_cents), reason }));
    }
    return { handled: true, reopened: true };
  }

  /** Finance sends one requested reward through the payout provider (Stripe: next-day ACH to the member's bank). */
  async function sendPayout(ctx, id, body) {
    const p = await one("payouts", { id, organization_id: ctx.organizationId }, "Payout");
    if (p.status !== "queued") throw conflict("This payout isn't waiting to be sent.");
    if (!payouts) throw new DealerPortalError(503, "payouts_not_connected", "Payouts aren't connected yet.");
    const m = await one("members", { id: p.member_id, organization_id: ctx.organizationId }, "Member");
    if (m.payout_status !== "ready" || !m.payout_account_ref) throw conflict("This member hasn't finished payout setup yet.", "payout_setup_required");
    if (m.status === "suspended") throw conflict("This member is suspended.", "suspended");
    // Claim first so a double click can't send twice; the provider call uses the payout id as its idempotency key.
    await cas("payouts", { id: p.id, status: "queued", row_version: Number(body?.row_version) }, { status: "sending" });
    let result;
    try {
      result = await payouts.send({ idempotencyKey: payoutKey(p), accountRef: m.payout_account_ref, amountCents: Number(p.amount_cents), description: "ESF Rewards" });
    } catch (e) {
      await store.update("payouts", { id: p.id, status: "sending" }, { status: "queued", last_error: String(e?.userMessage ?? e?.message ?? e).slice(0, 300) });
      throw new DealerPortalError(502, "payout_failed", e?.userMessage ?? "The payout service didn't confirm this payout. Try again. It can't be paid twice.");
    }
    await store.update("payouts", { id: p.id, status: "sending" }, { status: "sent", sent_at: now().toISOString(), provider_ref: String(result.ref), sent_by: ctx.actor.userId, last_error: null });
    await log(ctx.organizationId, ctx.actor, "payout.sent", "payout", p.id, { amount_cents: Number(p.amount_cents), provider_ref: String(result.ref), provider_status: result.status ?? null });
  }

  return {
    publicHome, apply,
    resolveMember, designerHome, acceptTerms, startPayoutSetup, submitJob, setQuoteRef, withdrawJob, requestPayout,
    paymentUpdate,
    adminOverview, saveSettings, setProgramStatus, addMember, declineApplication, editApplication, updateMember, updateAccount, editJob, reviewJob, sendInvoice, reconcileJob, sendPayout
  };
}
