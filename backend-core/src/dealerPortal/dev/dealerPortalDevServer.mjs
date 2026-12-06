/**
 * LOCAL DEMO ONLY. In-memory fictional data, loopback only, no .env, no Supabase, no network calls.
 *   node backend-core/src/dealerPortal/dev/dealerPortalDevServer.mjs
 * Restarting resets everything.
 */
import express from "express";
import { attachDealerPortalRoutes } from "../dealerPortalRoutes.mjs";
import { DEMO_ORG, DEMO_STAFF, createDemoWorld, demoIdentity } from "./demoWorld.mjs";

if (process.env.VERCEL || process.env.NODE_ENV === "production" || process.env.SUPABASE_URL) {
  console.error("Dealer portal demo server refuses to run with production settings present.");
  process.exit(1);
}

const { service } = await createDemoWorld();


const app = express();
app.use((req, res, next) => {
  const host = String(req.headers.host ?? "").split(":")[0];
  if (!["localhost", "127.0.0.1"].includes(host)) return res.status(403).end();
  next();
});
const token = (req) => String(req.header("authorization") ?? "").replace(/^Bearer /, "");
attachDealerPortalRoutes(app, {
  service,
  publicOrgId: DEMO_ORG,
  designerIdentity: async (req) => demoIdentity(token(req)),
  staffGuards: [(req, res, next) => {
    if (token(req) !== "demo:staff") return res.status(403).json({ ok: false, error: "Forbidden" });
    req.dealerStaff = DEMO_STAFF;
    next();
  }]
});
const port = Number(process.env.DEALER_DEMO_PORT || 5290);
app.listen(port, "127.0.0.1", () => console.log(`Dealer portal demo API on http://127.0.0.1:${port} (fictional data, in memory)`));
