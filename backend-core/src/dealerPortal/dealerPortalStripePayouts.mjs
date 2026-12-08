/**
 * ESF Rewards payouts through Stripe Global Payouts (v2 API, https://docs.stripe.com/global-payouts).
 *
 * How it works:
 * - Each member becomes a Stripe "recipient" (a v2 Account with the recipient configuration, ACH requested).
 * - The member adds their own bank account on Stripe's hosted page (an Account Link). Bank and tax details never touch ESF.
 * - ESF prefunds a Stripe financial account by bank transfer; Send = one OutboundPayment from it to the member's bank (next-day ACH).
 *
 * Safety:
 * - Every payout carries Idempotency-Key = our payout's key, so a retry or double click within Stripe's 30-day window
 *   returns the same OutboundPayment instead of paying twice. Recipient creation is idempotent per member too.
 * - The key decides the environment: sk_test_/rk_test_ -> sandbox, sk_live_/rk_live_ -> live. Anything else is refused.
 *
 * Env (Brain): DEALER_PORTAL_PAYOUTS_PROVIDER=stripe, STRIPE_PAYOUTS_SECRET_KEY, STRIPE_FINANCIAL_ACCOUNT_ID (fa_...),
 * optional STRIPE_API_VERSION. The member app URL (HEAD_URL_ESF_REWARDS_MEMBER) is where Stripe sends members back.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

export const STRIPE_API_VERSION = "2026-11-18.endive";
const BASE = "https://api.stripe.com";

/** "sandbox" | "production" from the key prefix. Throws for anything that isn't a Stripe secret or restricted key. */
export function stripeEnvironment(apiKey) {
  const k = String(apiKey ?? "").trim();
  if (/^(sk|rk)_test_\w+$/.test(k)) return "sandbox";
  if (/^(sk|rk)_live_\w+$/.test(k)) return "production";
  throw new Error("STRIPE_PAYOUTS_SECRET_KEY must be a Stripe secret or restricted key (sk_test_/rk_test_ or sk_live_/rk_live_).");
}

/**
 * Checks Stripe's webhook signature (header "Stripe-Signature: t=<unix>,v1=<hex>[,v1=...]") over the RAW body,
 * HMAC-SHA256 with the endpoint's signing secret (whsec_...). Rejects anything older than 5 minutes (replays).
 * @returns {boolean}
 */
export function verifyStripeSignature(rawBody, header, secret, { nowSec = Math.floor(Date.now() / 1000), toleranceSec = 300 } = {}) {
  if (!secret || !header || rawBody == null) return false;
  const parts = String(header).split(",").map((p) => p.trim().split("="));
  const t = Number(parts.find(([k]) => k === "t")?.[1]);
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => String(v ?? ""));
  if (!Number.isFinite(t) || !sigs.length || Math.abs(nowSec - t) > toleranceSec) return false;
  const body = Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody);
  const expected = Buffer.from(createHmac("sha256", String(secret)).update(`${t}.${body}`).digest("hex"));
  return sigs.some((v) => {
    const got = Buffer.from(v);
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}

/** Plain-English reason for a payment Stripe failed, returned or canceled after ESF sent it. */
export function paymentProblem(payment) {
  const st = String(payment?.status ?? "");
  const why = String(payment?.status_details?.[st]?.reason ?? "").replace(/_/g, " ").trim();
  if (st === "returned") return `The member's bank sent this payout back${why ? ` (${why})` : ""}. Check their bank details with them, then send again.`;
  if (st === "failed") return `Stripe couldn't send this payout${why ? ` (${why})` : ""}. Check it in Stripe, then send again.`;
  if (st === "canceled") return "This payout was canceled in Stripe before it was paid. Send it again when ready.";
  return null;
}

class PayoutError extends Error {
  constructor(message, userMessage) {
    super(message);
    this.userMessage = userMessage;
  }
}

/** Plain-English reasons for the Stripe error codes staff could actually hit. */
const SEND_ERRORS = {
  insufficient_funds: "The Stripe payout balance is too low. Add funds in Stripe, then send again.",
  recipient_capability_not_active: "Stripe hasn't finished checking this member's bank account yet. Try again later, or ask them to finish payout setup.",
  account_not_configured_as_recipient: "This member's Stripe payout account isn't set up. Ask them to finish payout setup.",
  default_payout_method_config_not_found: "This member hasn't added a bank account in Stripe yet. Ask them to finish payout setup.",
  payout_method_disabled: "This member's bank account was turned off in Stripe. Ask them to update it in payout setup.",
  payout_method_unusable: "Stripe can't pay this member's bank account. Ask them to update it in payout setup.",
  blocked_payout_method: "Stripe blocked this member's bank account. Ask them to add a different one.",
  outbound_payment_amount_limit_exceeded: "This payout is over Stripe's limit for ESF's account. Contact Stripe.",
  recipient_amount_limit_exceeded: "This payout is over Stripe's limit for this member. Contact Stripe.",
  outbound_payment_cannot_be_processed: "Stripe declined this payout after a risk review. Check it in Stripe.",
  pending_financial_account: "ESF's Stripe payout account is still being set up. Try again once Stripe finishes.",
  from_financial_account_not_found: "Stripe can't find ESF's payout account. Check STRIPE_FINANCIAL_ACCOUNT_ID in the Brain settings.",
  approval_required: "Stripe needs someone at ESF to approve payouts in the Stripe dashboard first.",
  idempotency_error: "Stripe already has this payout with different details. Check it in Stripe before sending again."
};

/**
 * @param {{ apiKey: string, financialAccountId: string, appUrl: string, apiVersion?: string, fetch?: typeof fetch, timeoutMs?: number, now?: () => number }} cfg
 * Returns the service's `payouts` dependency: { name, environment, label, onboardingLink, checkReady, send, balance }.
 */
export function createStripePayouts({ apiKey, financialAccountId, appUrl, apiVersion = STRIPE_API_VERSION, fetch: f = globalThis.fetch, timeoutMs = 20_000, now = () => Date.now() }) {
  const environment = stripeEnvironment(apiKey);
  const key = String(apiKey).trim();
  const fa = String(financialAccountId ?? "").trim();
  if (!/^fa_\w+$/.test(fa)) throw new Error("STRIPE_FINANCIAL_ACCOUNT_ID must be ESF's Stripe financial account ID (starts with fa_).");
  const app = String(appUrl ?? "").trim().replace(/\/+$/, "");
  if (!/^https:\/\//.test(app)) throw new Error("The member app URL (HEAD_URL_ESF_REWARDS_MEMBER) must be https so Stripe can send members back.");
  const version = String(apiVersion || STRIPE_API_VERSION).trim();

  async function call(method, path, { body, idempotencyKey, context } = {}) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const headers = { Authorization: `Bearer ${key}`, "Stripe-Version": version, Accept: "application/json" };
      if (body) headers["Content-Type"] = "application/json";
      if (idempotencyKey) headers["Idempotency-Key"] = String(idempotencyKey);
      if (context) headers["Stripe-Context"] = String(context);
      const res = await f(`${BASE}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: ctrl.signal });
      const data = await res.json().catch(() => null);
      return { status: res.status, data };
    } catch (e) {
      // Timeout or network: the payment may or may not exist. A retry is safe (same Idempotency-Key).
      throw new PayoutError(`stripe ${method} ${path}: ${e?.name === "AbortError" ? "timeout" : e?.message ?? e}`, "Stripe didn't answer. Try again; it can't be paid twice.");
    } finally {
      clearTimeout(t);
    }
  }
  const errCode = (data) => String(data?.error?.code ?? data?.error?.type ?? data?.code ?? "");
  const errMsg = (data) => String(data?.error?.message ?? data?.message ?? "").slice(0, 200);

  function fail(what, { status, data }) {
    const code = errCode(data);
    if (status === 401) return new PayoutError(`stripe ${what} 401`, "Stripe refused ESF's API key. Check the key in the Brain settings.");
    if (status === 403 && code !== "approval_required") return new PayoutError(`stripe ${what} 403 ${code}`, "ESF's Stripe key isn't allowed to do this. Check the key's permissions in Stripe.");
    if (SEND_ERRORS[code]) return new PayoutError(`stripe ${what} ${status} ${code}`, SEND_ERRORS[code]);
    if (status === 429 || status >= 500) return new PayoutError(`stripe ${what} ${status}`, "Stripe is busy. Try again in a minute; it can't be paid twice.");
    return new PayoutError(`stripe ${what} ${status} ${code}: ${errMsg(data)}`, `Stripe didn't accept this${errMsg(data) ? `: ${errMsg(data)}` : "."}`);
  }

  const INCLUDE = "include[0]=configuration.recipient&include[1]=requirements";
  const achStatus = (acct) => String(acct?.configuration?.recipient?.capabilities?.bank_accounts?.ach?.status ?? "");

  /** The member's recipient account. Throws a PayoutError if Stripe can't be read. */
  async function getAccount(ref) {
    const r = await call("GET", `/v2/core/accounts/${encodeURIComponent(ref)}?${INCLUDE}`);
    if (r.status !== 200) throw fail("get account", r);
    return r.data;
  }

  /** "Bank account ending 1234" when Stripe shares it, else a plain label. Never throws. */
  async function bankLabel(ref) {
    try {
      const r = await call("GET", "/v2/money_management/payout_methods", { context: ref });
      const pm = (r.data?.data ?? []).find((m) => m?.type === "bank_account") ?? r.data?.data?.[0];
      const last4 = pm?.bank_account?.last4;
      return last4 ? `Bank account ending ${last4} (through Stripe)` : "Bank account (through Stripe)";
    } catch {
      return "Bank account (through Stripe)";
    }
  }

  let balanceCache = null;

  return {
    name: "Stripe",
    environment,
    label: "Bank account (through Stripe)",

    /**
     * Creates the member's Stripe recipient (once) and returns where to send them:
     * { ready: true, accountRef, label } once their bank is active, else { ready: false, accountRef, url } (Stripe's page).
     */
    async onboardingLink({ memberId, email, name, existingRef, update = false }) {
      let ref = existingRef && /^acct_\w+$/.test(existingRef) ? existingRef : null;
      if (!ref) {
        const r = await call("POST", "/v2/core/accounts", {
          idempotencyKey: `esf-recipient-${memberId}`,
          body: {
            contact_email: email,
            display_name: String(name ?? "").slice(0, 100) || email,
            identity: { country: "us", entity_type: "individual" },
            configuration: { recipient: { capabilities: { bank_accounts: { ach: { requested: true } } } } },
            metadata: { esf_member_id: String(memberId) },
            include: ["configuration.recipient", "requirements"]
          }
        });
        if (r.status !== 200 || !r.data?.id) throw fail("create recipient", r);
        ref = String(r.data.id);
        if (achStatus(r.data) === "active") return { ready: true, accountRef: ref, label: await bankLabel(ref), url: null };
      } else if (!update) {
        const acct = await getAccount(ref);
        if (achStatus(acct) === "active") return { ready: true, accountRef: ref, label: await bankLabel(ref), url: null };
      }
      const back = `${app}/partners`;
      // "account_update" lets a member who is already set up change their bank account on Stripe's page.
      const type = update && existingRef ? "account_update" : "account_onboarding";
      const link = await call("POST", "/v2/core/account_links", {
        body: { account: ref, use_case: { type, [type]: { return_url: `${back}?payouts=done`, refresh_url: `${back}?payouts=again` } } }
      });
      if (link.status !== 200 || !link.data?.url) throw fail("account link", link);
      return { ready: false, accountRef: ref, url: String(link.data.url) };
    },

    /** Whether a member who started setup can be paid now: { ready, label }. Throws if Stripe can't be read. */
    async checkReady(ref) {
      const acct = await getAccount(ref);
      const ready = achStatus(acct) === "active";
      return { ready, label: ready ? await bankLabel(ref) : null };
    },

    /**
     * Sends one reward by next-day ACH from ESF's financial account. Resolves { ref } (the OutboundPayment id) only when
     * Stripe accepted it. @param {{ idempotencyKey: string, accountRef: string, amountCents: number, description?: string }} p
     */
    async send({ idempotencyKey, accountRef, amountCents, description = "ESF Rewards" }) {
      const cents = Number(amountCents);
      if (!Number.isInteger(cents) || cents <= 0) throw new PayoutError(`bad amount ${amountCents}`, "This payout amount isn't valid.");
      if (!/^acct_\w+$/.test(String(accountRef ?? ""))) throw new PayoutError("no recipient", "This member hasn't finished payout setup.");
      const r = await call("POST", "/v2/money_management/outbound_payments", {
        idempotencyKey,
        body: {
          from: { financial_account: fa, currency: "usd" },
          to: { recipient: accountRef, currency: "usd", payout_method_options: { bank_account: { preferred_networks: ["ach"] } } },
          amount: { value: cents, currency: "usd" },
          description: String(description).slice(0, 200),
          statement_descriptor: "ESF REWARDS",
          metadata: { esf_payout_key: String(idempotencyKey) }
        }
      });
      if (r.status !== 200 || !r.data?.id) throw fail("send", r);
      const st = String(r.data.status ?? "");
      if (st === "failed" || st === "canceled" || st === "returned") throw new PayoutError(`stripe payment ${r.data.id} ${st}`, `Stripe marked this payout ${st}. Check it in Stripe.`);
      balanceCache = null;
      return { ref: String(r.data.id), status: st || null };
    },

    /** Stripe's current copy of one payment (webhooks only say "something changed"; this is the truth). */
    async getPayment(id) {
      if (!/^obp_\w+$/.test(String(id ?? ""))) throw new PayoutError(`bad payment id ${id}`, "Unknown payment.");
      const r = await call("GET", `/v2/money_management/outbound_payments/${encodeURIComponent(id)}`);
      if (r.status !== 200 || !r.data?.id) throw fail("get payment", r);
      return r.data;
    },

    /** ESF's available Stripe payout balance in cents (cached 60s), or null if it can't be read. Never throws. */
    async balance() {
      if (balanceCache && now() - balanceCache.at < 60_000) return balanceCache.cents;
      try {
        const r = await call("GET", `/v2/money_management/financial_accounts/${encodeURIComponent(fa)}`);
        const v = Number(r.data?.balance?.available?.usd?.value);
        const cents = r.status === 200 && Number.isFinite(v) ? v : null;
        balanceCache = { at: now(), cents };
        return cents;
      } catch {
        return null;
      }
    }
  };
}
