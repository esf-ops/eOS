/**
 * PHONE DEMO ONLY. Answers the portal's /api calls inside the browser, with made-up data kept in this
 * browser's localStorage. No server, no database, no network. Mirrors dealerPortalRoutes.mjs
 * (dealerPortal.test.mjs checks the two route lists match).
 */
import { DealerPortalError } from "../dealerPortalService.mjs";
import { DEMO_ORG, DEMO_STAFF, createDemoWorld, demoIdentity } from "./demoWorld.mjs";

export const DEMO_STORAGE_KEY = "esf-rewards-demo-v6";

const D = "/api/dealer-portal";
const A = "/api/dealer-rewards-admin";
const home = (s, req) => s.designerHome(req.ctx);
const overview = (s) => s.adminOverview(DEMO_STAFF);

/** [method, path, kind, handler]; kind: public | designer | staff */
export const DEMO_ROUTES = [
  ["GET", `${D}/public`, "public", (s) => s.publicHome(DEMO_ORG)],
  ["POST", `${D}/apply`, "public", async (s, r) => (await s.apply(DEMO_ORG, r.body), {})],
  ["GET", `${D}/me`, "designer", home],
  ["POST", `${D}/terms`, "designer", async (s, r) => (await s.acceptTerms(r.ctx, r.body), home(s, r))],
  ["POST", `${D}/payout-setup`, "designer", (s, r) => s.startPayoutSetup(r.ctx)],
  ["POST", `${D}/jobs`, "designer", async (s, r) => (await s.submitJob(r.ctx, r.body), home(s, r))],
  ["POST", `${D}/jobs/:id/quote`, "designer", async (s, r) => (await s.setQuoteRef(r.ctx, r.params.id, r.body), home(s, r))],
  ["POST", `${D}/jobs/:id/withdraw`, "designer", async (s, r) => (await s.withdrawJob(r.ctx, r.params.id), home(s, r))],
  ["POST", `${D}/payout-request`, "designer", async (s, r) => (await s.requestPayout(r.ctx), home(s, r))],
  ["GET", `${A}/overview`, "staff", overview],
  ["PUT", `${A}/settings`, "staff", async (s, r) => (await s.saveSettings(DEMO_STAFF, r.body), overview(s))],
  ["POST", `${A}/program/status`, "staff", async (s, r) => (await s.setProgramStatus(DEMO_STAFF, r.body), overview(s))],
  ["POST", `${A}/members`, "staff", async (s, r) => (await s.addMember(DEMO_STAFF, r.body), overview(s))],
  ["PATCH", `${A}/members/:id`, "staff", async (s, r) => (await s.updateMember(DEMO_STAFF, r.params.id, r.body), overview(s))],
  ["PATCH", `${A}/accounts/:id`, "staff", async (s, r) => (await s.updateAccount(DEMO_STAFF, r.params.id, r.body), overview(s))],
  ["PATCH", `${A}/applications/:id`, "staff", async (s, r) => (await s.editApplication(DEMO_STAFF, r.params.id, r.body), overview(s))],
  ["PATCH", `${A}/jobs/:id`, "staff", async (s, r) => (await s.editJob(DEMO_STAFF, r.params.id, r.body), overview(s))],
  ["POST", `${A}/applications/:id`, "staff", async (s, r) => (await s.declineApplication(DEMO_STAFF, r.params.id, r.body), overview(s))],
  ["POST", `${A}/jobs/:id/review`, "staff", async (s, r) => (await s.reviewJob(DEMO_STAFF, r.params.id, r.body), overview(s))],
  ["POST", `${A}/jobs/:id/invoice`, "staff", async (s, r) => (await s.sendInvoice(DEMO_STAFF, r.params.id, r.body), overview(s))],
  ["POST", `${A}/jobs/:id/reconcile`, "staff", async (s, r) => (await s.reconcileJob(DEMO_STAFF, r.params.id, r.body), overview(s))],
  ["POST", `${A}/payouts/:id/send`, "staff", async (s, r) => (await s.sendPayout(DEMO_STAFF, r.params.id, r.body), overview(s))]
];

function match(method, pathname) {
  for (const [m, pattern, kind, fn] of DEMO_ROUTES) {
    if (m !== method) continue;
    const names = [];
    const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, n) => (names.push(n), "([^/]+)"))}$`);
    const hit = pathname.match(re);
    if (hit) return { kind, fn, params: Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(hit[i + 1])])) };
  }
  return null;
}

/** @param {{ getItem: Function, setItem: Function }} storage */
export function createDemoApi(storage) {
  let queue = Promise.resolve();
  const load = () => {
    try {
      return JSON.parse(storage.getItem(DEMO_STORAGE_KEY) ?? "null");
    } catch {
      return null;
    }
  };
  const save = (snap) => {
    try {
      storage.setItem(DEMO_STORAGE_KEY, JSON.stringify(snap));
    } catch {
      /* private browsing: the demo still works, it just won't remember */
    }
  };
  /** @returns {Promise<{ status: number, body: object }>} */
  async function handle(method, url, headers, bodyText) {
    const u = new URL(url, "http://demo.local");
    const route = match(method, u.pathname);
    if (!route) return { status: 404, body: { ok: false, error: "Not found." } };
    const { store, service } = await createDemoWorld({ snapshot: load() });
    try {
      const token = String(headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
      const req = { params: route.params, query: u.searchParams, body: bodyText ? JSON.parse(bodyText) : {}, ctx: null };
      if (route.kind === "designer") req.ctx = await service.resolveMember(demoIdentity(token));
      if (route.kind === "staff" && token !== "demo:staff") throw new DealerPortalError(403, "forbidden", "Forbidden");
      const out = await route.fn(service, req);
      save(store.snapshot());
      return { status: 200, body: { ok: true, ...(out ?? {}) } };
    } catch (e) {
      if (e instanceof DealerPortalError) return { status: e.status, body: { ok: false, error: e.message, code: e.code } };
      console.error("[demo]", e);
      return { status: 500, body: { ok: false, error: "Something went wrong. Please try again.", code: "internal" } };
    }
  }
  return {
    handle: (...a) => (queue = queue.then(() => handle(...a), () => handle(...a))),
    reset: () => {
      try {
        storage.removeItem(DEMO_STORAGE_KEY);
      } catch {
        /* ignore */
      }
    }
  };
}

/** Route this page's /api/dealer-* fetches to the in-browser demo. Everything else goes to the network. */
export function installDemoFetch(win = globalThis) {
  const api = createDemoApi(win.localStorage);
  const real = win.fetch.bind(win);
  win.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input.url;
    const path = new URL(url, win.location.href).pathname;
    if (!path.startsWith(D) && !path.startsWith(A)) return real(input, init);
    const { status, body } = await api.handle(String(init.method ?? "GET").toUpperCase(), url, new Headers(init.headers), init.body ?? null);
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  };
  return api;
}
