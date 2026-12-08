/**
 * Dealer Portal HTTP routes. Registers NOTHING unless DEALER_PORTAL_API_ENABLED=1.
 *
 *   /api/dealer-portal/*          ESF Rewards members (user_kind = dealer_partner, email-code sign-in, 30-day sessions)
 *   /api/dealer-rewards-admin/*   internal eliteOS users with the esf_rewards head (admins automatically)
 *
 * Designer auth deliberately does not use requireAuth(): that middleware creates an *internal* viewer
 * profile for any unknown token, which must never happen for an outside designer.
 */
import express from "express";

import { authLoadedProfileFor, getBearerToken } from "../auth/authMiddleware.js";
import { createShareRateLimiter } from "../liveInventory/liveInventoryShares.js";
import { isDealerPortalApiEnabled } from "./dealerPortalConfig.mjs";
import { createDealerPortalService, DealerPortalError } from "./dealerPortalService.mjs";
import { createSupabaseStore } from "./dealerPortalStores.mjs";
import { STAFF_ALERTS_FLAG, STAFF_ALERT_EMAILS_ENV, WELCOME_EMAIL_FLAG, createStaffAlertNotifier, createWelcomeEmailNotifier, parseAlertRecipients } from "./dealerPortalEmails.mjs";
import { createSupabaseMemberLogins, isMemberSessionExpired } from "./dealerPortalLogins.mjs";
import { createStripePayouts, paymentProblem, verifyStripeSignature } from "./dealerPortalStripePayouts.mjs";

/** Verified token -> identity. Read-only: never creates or edits a profile. */
export function createSupabaseDesignerIdentity(getSupabase) {
  return async function designerIdentity(req) {
    const token = getBearerToken(req);
    if (!token) return null;
    const db = getSupabase();
    const { data, error } = await db.auth.getUser(token);
    if (error || !data?.user) return null;
    const { data: rows, error: pErr } = await db.from("user_profiles").select("user_kind,is_active,organization_id").eq("id", data.user.id).limit(1);
    if (pErr) throw new Error(pErr.message);
    const p = rows?.[0];
    if (!p || p.is_active === false || !p.organization_id) return { userId: data.user.id, userKind: null };
    return { userId: data.user.id, email: data.user.email, emailConfirmed: Boolean(data.user.email_confirmed_at), userKind: p.user_kind, organizationId: String(p.organization_id), sessionExpired: isMemberSessionExpired(token) };
  };
}

export const ESF_REWARDS_HEAD_SLUG = "esf_rewards";

/**
 * Staff = any internal eliteOS user granted the ESF Rewards head (System Admin → head access).
 * Admin / super_admin pass through requireHeadAccess automatically. Members (dealer_partner) never pass.
 */
export function createStaffGuards({ requireAuth, requireHeadAccess }) {
  return [
    requireAuth(),
    requireHeadAccess(ESF_REWARDS_HEAD_SLUG),
    (req, res, next) => {
      const profile = authLoadedProfileFor(req);
      if (!profile || profile.userKind !== "internal" || !profile.organizationId) return res.status(403).json({ ok: false, error: "Forbidden" });
      req.dealerStaff = { organizationId: profile.organizationId, actor: { kind: "staff", userId: profile.userId } };
      next();
    }
  ];
}

export function attachDealerPortalRoutes(app, { service, designerIdentity, staffGuards, publicOrgId = null, payoutWebhook = null }) {
  const json = express.json({ limit: "64kb" });
  const wrap = (fn) => async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      res.json({ ok: true, ...((await fn(req)) ?? {}) });
    } catch (e) {
      if (e instanceof DealerPortalError) return res.status(e.status).json({ ok: false, error: e.message, code: e.code });
      console.error("[dealer-portal]", e);
      res.status(500).json({ ok: false, error: "Something went wrong. Please try again.", code: "internal" });
    }
  };
  const designer = (fn) => wrap(async (req) => {
    const ctx = await service.resolveMember(await designerIdentity(req));
    await fn(ctx, req);
    return service.designerHome(await service.resolveMember(await designerIdentity(req)));
  });
  const D = "/api/dealer-portal";
  // Public: signed-out home and sign-ups (rate limited, honeypot, no member data).
  const limiter = createShareRateLimiter(20, 60_000);
  const publicOrg = (req) => {
    const r = limiter(String(req.headers["x-forwarded-for"] ?? req.ip ?? "").split(",")[0].trim());
    if (!r.allowed) throw new DealerPortalError(429, "rate_limited", "Too many requests. Please wait a minute.");
    if (!publicOrgId) throw new DealerPortalError(404, "not_found", "Not found.");
    return publicOrgId;
  };
  app.get(`${D}/public`, wrap(async (req) => service.publicHome(publicOrg(req))));
  app.post(`${D}/apply`, json, wrap(async (req) => (await service.apply(publicOrg(req), req.body), {})));
  app.get(`${D}/me`, designer(async () => {}));
  app.post(`${D}/terms`, json, designer((c, r) => service.acceptTerms(c, r.body)));
  app.post(`${D}/payout-setup`, json, wrap(async (req) => service.startPayoutSetup(await service.resolveMember(await designerIdentity(req)), req.body)));
  app.post(`${D}/jobs`, json, designer((c, r) => service.submitJob(c, r.body)));
  app.post(`${D}/jobs/:id/quote`, json, designer((c, r) => service.setQuoteRef(c, r.params.id, r.body)));
  app.post(`${D}/jobs/:id/withdraw`, designer((c, r) => service.withdrawJob(c, r.params.id)));
  app.post(`${D}/payout-request`, designer((c) => service.requestPayout(c)));

  // Stripe tells us when a sent payment posts, fails, is returned or canceled. Only registered when a signing secret
  // and a provider that can re-read payments are both set. The body is only trusted for "which payment"; its status
  // is re-read from Stripe with our own key.
  if (payoutWebhook?.secret && typeof payoutWebhook.payouts?.getPayment === "function") {
    const { secret, payouts, verify, problemOf } = payoutWebhook;
    app.post(`${D}/stripe-webhook`, express.raw({ type: "*/*", limit: "256kb" }), async (req, res) => {
      res.set("Cache-Control", "no-store");
      if (!verify(req.body, req.headers["stripe-signature"], secret)) return res.status(400).json({ ok: false, error: "bad signature" });
      let event;
      try {
        event = JSON.parse(Buffer.isBuffer(req.body) ? req.body.toString("utf8") : String(req.body ?? ""));
      } catch {
        return res.status(400).json({ ok: false, error: "bad json" });
      }
      const type = String(event?.type ?? "");
      const paymentId = String(event?.related_object?.id ?? "");
      if (!type.startsWith("v2.money_management.outbound_payment.") || !paymentId.startsWith("obp_")) return res.json({ ok: true, ignored: true });
      try {
        const out = await service.paymentUpdate({
          paymentId,
          read: async () => {
            const payment = await payouts.getPayment(paymentId);
            return { status: String(payment.status ?? ""), problem: problemOf(payment) };
          }
        });
        res.json({ ok: true, ...out });
      } catch (e) {
        console.error("[dealer-portal] stripe webhook", e?.message ?? e);
        res.status(500).json({ ok: false }); // Stripe retries later
      }
    });
  }

  const A = "/api/dealer-rewards-admin";
  const staff = (fn) => [...staffGuards, json, wrap(async (req) => {
    const out = await fn(req.dealerStaff, req);
    const overview = await service.adminOverview(req.dealerStaff);
    return out?.welcome_email ? { ...overview, welcome_email: out.welcome_email } : overview;
  })];
  app.get(`${A}/overview`, ...staff(async () => {}));
  app.put(`${A}/settings`, ...staff((c, r) => service.saveSettings(c, r.body)));
  app.post(`${A}/program/status`, ...staff((c, r) => service.setProgramStatus(c, r.body)));
  app.post(`${A}/members`, ...staff((c, r) => service.addMember(c, r.body)));
  app.patch(`${A}/members/:id`, ...staff((c, r) => service.updateMember(c, r.params.id, r.body)));
  app.patch(`${A}/accounts/:id`, ...staff((c, r) => service.updateAccount(c, r.params.id, r.body)));
  app.patch(`${A}/applications/:id`, ...staff((c, r) => service.editApplication(c, r.params.id, r.body)));
  app.patch(`${A}/jobs/:id`, ...staff((c, r) => service.editJob(c, r.params.id, r.body)));
  app.post(`${A}/applications/:id`, ...staff((c, r) => service.declineApplication(c, r.params.id, r.body)));
  app.post(`${A}/jobs/:id/review`, ...staff((c, r) => service.reviewJob(c, r.params.id, r.body)));
  app.post(`${A}/jobs/:id/invoice`, ...staff((c, r) => service.sendInvoice(c, r.params.id, r.body)));
  app.post(`${A}/jobs/:id/reconcile`, ...staff((c, r) => service.reconcileJob(c, r.params.id, r.body)));
  app.post(`${A}/payouts/:id/send`, ...staff((c, r) => service.sendPayout(c, r.params.id, r.body)));
}

export const PAYOUTS_PROVIDER_ENV = "DEALER_PORTAL_PAYOUTS_PROVIDER";

/**
 * The payout provider from env, or null (Send and payout setup stay off). Only Stripe Global Payouts exists:
 * DEALER_PORTAL_PAYOUTS_PROVIDER=stripe + STRIPE_PAYOUTS_SECRET_KEY (sk_/rk_ test or live) + STRIPE_FINANCIAL_ACCOUNT_ID (fa_...),
 * optional STRIPE_API_VERSION. A half-set or bad config logs and stays off rather than crashing the Brain.
 */
export function payoutsFromEnv(env, { appUrl, fetch: f = globalThis.fetch, log = console } = {}) {
  const provider = String(env[PAYOUTS_PROVIDER_ENV] ?? "").trim().toLowerCase();
  if (provider !== "stripe") return null;
  try {
    const payouts = createStripePayouts({ apiKey: env.STRIPE_PAYOUTS_SECRET_KEY, financialAccountId: env.STRIPE_FINANCIAL_ACCOUNT_ID, apiVersion: env.STRIPE_API_VERSION, appUrl, fetch: f });
    log.info?.(`[dealer-portal] payouts: Stripe (${payouts.environment})`);
    return payouts;
  } catch (e) {
    log.error?.(`[dealer-portal] payouts off: ${e?.message ?? e}`);
    return null;
  }
}

/** @returns {boolean} whether anything was registered */
export function maybeAttachDealerPortalRoutes(app, { env = process.env, requireAuth, requireHeadAccess, getSupabase }) {
  if (!isDealerPortalApiEnabled(env)) return false;
  const memberAppUrl = String(env.HEAD_URL_ESF_REWARDS_MEMBER ?? "").trim();
  const staffAppUrl = String(env.HEAD_URL_ESF_REWARDS ?? "").trim();
  const alertTo = parseAlertRecipients(env[STAFF_ALERT_EMAILS_ENV]);
  const payouts = payoutsFromEnv(env, { appUrl: memberAppUrl });
  const service = createDealerPortalService({
    store: createSupabaseStore(getSupabase),
    payouts,
    logins: createSupabaseMemberLogins(getSupabase),
    // Member emails ("You're approved", "Job approved", "Reward ready"): off unless the flag is on and the member app URL is known (the email links to it).
    notify: String(env[WELCOME_EMAIL_FLAG] ?? "").trim() === "1" && /^https:\/\//.test(memberAppUrl) ? createWelcomeEmailNotifier({ appUrl: memberAppUrl }) : null,
    // Staff alerts for new sign-ups and jobs: off unless the flag is on, the staff app URL is https and someone is on the list.
    alerts: String(env[STAFF_ALERTS_FLAG] ?? "").trim() === "1" && /^https:\/\//.test(staffAppUrl) && alertTo.length ? createStaffAlertNotifier({ adminUrl: staffAppUrl, to: alertTo }) : null
  });
  attachDealerPortalRoutes(app, {
    service,
    designerIdentity: createSupabaseDesignerIdentity(getSupabase),
    staffGuards: createStaffGuards({ requireAuth, requireHeadAccess: (slug) => requireHeadAccess(slug, { getSupabase }) }),
    // Signed-out pages only work once an org is named explicitly; unset = public routes 404.
    publicOrgId: String(env.DEALER_PORTAL_PUBLIC_ORGANIZATION_ID ?? "").trim() || null,
    // Stripe payment updates: off until STRIPE_WEBHOOK_SECRET (the endpoint's whsec_... signing secret) is set.
    payoutWebhook: { secret: String(env.STRIPE_WEBHOOK_SECRET ?? "").trim() || null, payouts, verify: verifyStripeSignature, problemOf: paymentProblem }
  });
  return true;
}
