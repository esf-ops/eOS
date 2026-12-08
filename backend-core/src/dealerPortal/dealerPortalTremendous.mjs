/**
 * ESF Rewards payouts through Tremendous (https://developers.tremendous.com).
 *
 * How it works: ESF prefunds a Tremendous balance. Each payout is one Tremendous order paid from that balance and
 * emailed to the member's sign-in email; the member picks how to be paid (bank, PayPal, Venmo, gift card, ...) on
 * Tremendous's own pages. Bank and tax details never touch ESF. Members have nothing to set up in ESF Rewards.
 *
 * Safety:
 * - Every order carries external_id = our payout's idempotency key, so a retry or double click returns the SAME order
 *   (Tremendous answers 201) instead of paying twice.
 * - The API key decides the environment: TEST_... -> sandbox (testflight), PROD_... -> production. Anything else is refused.
 *
 * Env (Brain): DEALER_PORTAL_PAYOUTS_PROVIDER=tremendous, TREMENDOUS_API_KEY, TREMENDOUS_CAMPAIGN_ID.
 */

export const PAYOUTS_PROVIDER_ENV = "DEALER_PORTAL_PAYOUTS_PROVIDER";
const CAMPAIGN_RE = /^[A-Za-z0-9_-]{4,40}$/;

/** Base URL from the key prefix. Throws for a key that is neither a sandbox nor a production key. */
export function tremendousBaseUrl(apiKey) {
  const k = String(apiKey ?? "").trim();
  if (k.startsWith("TEST_")) return "https://testflight.tremendous.com/api/v2";
  if (k.startsWith("PROD_")) return "https://api.tremendous.com/api/v2";
  throw new Error("TREMENDOUS_API_KEY must start with TEST_ (sandbox) or PROD_ (production).");
}

class PayoutError extends Error {
  constructor(message, userMessage) {
    super(message);
    this.userMessage = userMessage;
  }
}

/**
 * @param {{ apiKey: string, campaignId: string, fetch?: typeof fetch, timeoutMs?: number, now?: () => number }} cfg
 * Returns the service's `payouts` dependency: { needsSetup: false, label, environment, send, balance }.
 */
export function createTremendousPayouts({ apiKey, campaignId, fetch: f = globalThis.fetch, timeoutMs = 20_000, now = () => Date.now() }) {
  const base = tremendousBaseUrl(apiKey);
  const campaign = String(campaignId ?? "").trim();
  if (!CAMPAIGN_RE.test(campaign)) throw new Error("TREMENDOUS_CAMPAIGN_ID must be the campaign's ID from Tremendous (letters and digits).");
  const environment = base.includes("testflight") ? "sandbox" : "production";

  async function call(method, path, body) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await f(`${base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${String(apiKey).trim()}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal
      });
      const data = await res.json().catch(() => null);
      return { status: res.status, data };
    } catch (e) {
      // Timeout or network: the order may or may not exist. A retry is safe (same external_id).
      throw new PayoutError(`tremendous ${method} ${path}: ${e?.name === "AbortError" ? "timeout" : e?.message ?? e}`, "Tremendous didn't answer. Try again; it can't be paid twice.");
    } finally {
      clearTimeout(t);
    }
  }

  const apiMessage = (data) => String(data?.errors?.message ?? data?.error?.message ?? data?.message ?? "").slice(0, 200);

  let balanceCache = null;

  return {
    /** Members don't set anything up: the reward is emailed and they choose how to be paid. */
    needsSetup: false,
    label: "Email from Tremendous (you choose bank, PayPal, Venmo or a gift card)",
    environment,

    /**
     * Sends one reward. Resolves { ref } (the Tremendous order id) only when Tremendous accepted the order.
     * @param {{ idempotencyKey: string, email: string, name: string, amountCents: number }} p
     */
    async send({ idempotencyKey, email, name, amountCents }) {
      const cents = Number(amountCents);
      if (!Number.isInteger(cents) || cents <= 0) throw new PayoutError(`bad amount ${amountCents}`, "This payout amount isn't valid.");
      if (!email) throw new PayoutError("no recipient email", "This member has no email to pay.");
      const { status, data } = await call("POST", "/orders", {
        external_id: String(idempotencyKey),
        payment: { funding_source_id: "BALANCE" },
        reward: {
          campaign_id: campaign,
          value: { denomination: cents / 100, currency_code: "USD" },
          recipient: { name: String(name ?? "").slice(0, 120) || email, email },
          delivery: { method: "EMAIL" }
        }
      });
      if (status === 402) throw new PayoutError("tremendous 402", "The Tremendous balance is too low. Add funds in Tremendous, then send again.");
      if (status === 401 || status === 403) throw new PayoutError(`tremendous ${status}`, "Tremendous refused ESF's API key. Check the key in the Brain settings.");
      if (status === 409) throw new PayoutError(`tremendous 409: ${apiMessage(data)}`, "Tremendous already has this payout with different details. Check it in Tremendous before sending again.");
      if (status === 429 || status >= 500) throw new PayoutError(`tremendous ${status}`, "Tremendous is busy. Try again in a minute; it can't be paid twice.");
      const order = data?.order;
      if ((status !== 200 && status !== 201 && status !== 202) || !order?.id) throw new PayoutError(`tremendous ${status}: ${apiMessage(data)}`, `Tremendous didn't accept this payout${apiMessage(data) ? `: ${apiMessage(data)}` : "."}`);
      const st = String(order.status ?? "").toUpperCase();
      if (st === "CANCELED" || st === "FAILED") throw new PayoutError(`tremendous order ${order.id} ${st}`, `Tremendous marked this payout ${st.toLowerCase()}. Check it in Tremendous.`);
      balanceCache = null;
      return { ref: String(order.id), status: st || null, pendingApproval: st.startsWith("PENDING") };
    },

    /** ESF's available Tremendous balance in cents (cached 60s), or null if it can't be read. Never throws. */
    async balance() {
      if (balanceCache && now() - balanceCache.at < 60_000) return balanceCache.cents;
      try {
        const { status, data } = await call("GET", "/funding_sources/BALANCE");
        const amt = Number(data?.funding_source?.meta?.available_amount);
        const cents = status === 200 && Number.isFinite(amt) ? Math.round(amt * 100) : null;
        balanceCache = { at: now(), cents };
        return cents;
      } catch {
        return null;
      }
    }
  };
}
