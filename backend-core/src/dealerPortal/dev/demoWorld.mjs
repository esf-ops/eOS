/**
 * FICTIONAL demo world: the rules engine on an in-memory store, seeded with jobs at every stage,
 * and a FAKE payouts provider that moves no money. Used by the local demo server and the phone demo.
 */
import { createDealerPortalService } from "../dealerPortalService.mjs";
import { createMemoryStore } from "../dealerPortalStores.mjs";
import { COMPANIES, DESIGNERS, ORG, PROGRAM, STAFF_ID, createDemoPayouts, identityFor } from "./dealerPortalFixtures.mjs";

export const DEMO_ORG = ORG;
export const DEMO_STAFF = { organizationId: ORG, actor: { kind: "staff", userId: STAFF_ID } };
export const demoIdentity = (token) => (String(token).startsWith("demo:") && DESIGNERS[String(token).slice(5)] ? identityFor(String(token).slice(5)) : null);

/** @param {{ snapshot?: object|null }} [opts] restore a saved store instead of seeding */
export async function createDemoWorld({ snapshot = null } = {}) {
  let clock = null;
  const now = () => clock ?? new Date();
  const store = createMemoryStore(snapshot);
  const service = createDealerPortalService({ store, payouts: createDemoPayouts(), now });
  const staff = DEMO_STAFF;

  async function seed() {
    const real = Date.now();
    const at = (daysAgo, hours = 0) => { clock = new Date(real - daysAgo * 86_400_000 - hours * 3_600_000); };
    at(150);
    await service.saveSettings(staff, PROGRAM);
    await service.setProgramStatus(staff, { status: "active" });
    for (const [key, company, role] of [["dana", 0, "Designer"], ["casey", 1, "Designer"], ["robin", 2, "Designer"], ["jordan", 1, "Designer"], ["sam", 3, "Homebuilder"]]) {
      await service.addMember(staff, { company: COMPANIES[company], email: DESIGNERS[key].email, full_name: DESIGNERS[key].full_name, role });
    }
    for (const key of ["dana", "jordan", "sam"]) {
      const ctx = await service.resolveMember(identityFor(key));
      await service.acceptTerms(ctx, { accepted: true, terms_version: PROGRAM.terms_version });
      if (key !== "sam") await service.startPayoutSetup(await service.resolveMember(identityFor(key)));
    }
    const me = (key) => service.resolveMember(identityFor(key));
    const rv = async (id) => (await store.list("jobs", { id }))[0].row_version;
    const job = async (key, daysAgo, f) => {
      at(daysAgo);
      return service.submitJob(await me(key), { path: "referral", location: "ESF Iowa City", ...f });
    };
    const approve = async (r, daysAgo, body = {}) => {
      at(daysAgo);
      await service.reviewJob(staff, r.id, { row_version: await rv(r.id), decision: "approved", ...body });
    };
    const reconcile = async (r, daysAgo, inv, total) => {
      at(daysAgo);
      return service.reconcileJob(staff, r.id, { row_version: await rv(r.id), invoice_number: inv, invoice_total: total, verified_paid: true });
    };
    const send = async (p, daysAgo) => {
      at(daysAgo);
      const [row] = await store.list("payouts", { id: p.id });
      await service.sendPayout(staff, p.id, { row_version: row.row_version });
    };
    // Paid out earlier in the year
    for (const [d, jobName, customer, loc, inv, total] of [[140, "Rivera kitchen and bath", "Sam Rivera (demo)", "ESF Dyersville", "50113", "6000.00"], [95, "Park island", "Avery Park (demo)", "ESF Lisbon", "50110", "8000.00"]]) {
      const r = await job("dana", d, { job_name: jobName, customer_name: customer, location: loc, path: d === 95 ? "sale" : "referral", quote_ref: inv });
      await approve(r, d - 1);
      const p = await reconcile(r, d - 40, inv, total);
      at(d - 41);
      await service.requestPayout(await me("dana"));
      await send(p, d - 41);
    }
    // Reconciled, payout requested yesterday: finance has 48 hours
    const r1 = await job("dana", 60, { job_name: "Brooks bath", customer_name: "Riley Brooks (demo)", location: "ESF Dyersville", path: "sale", quote_ref: "50112" });
    await approve(r1, 59);
    await reconcile(r1, 2, "50112", "4500.00");
    at(1);
    await service.requestPayout(await me("dana"));
    // Reconciled, ready for Dana to request
    const r2 = await job("dana", 70, { job_name: "Chen kitchen", customer_name: "Jamie Chen (demo)", location: "ESF Dyersville", quote_ref: "Q-50111" });
    await approve(r2, 69);
    await reconcile(r2, 1, "50111", "12000.00");
    // Approved, waiting on install and payment (one has no quote # yet)
    const r3 = await job("dana", 75, { job_name: "Diaz kitchen remodel", customer_name: "Parker Diaz (demo)", location: "ESF Iowa City", path: "sale", quote_ref: "50102" });
    await approve(r3, 74);
    const r4 = await job("dana", 35, { job_name: "Lane kitchen", customer_name: "Harper Lane (demo)", location: "ESF Lisbon" });
    await approve(r4, 34);
    // New in the queue
    await job("dana", 0.2, { job_name: "Nguyen kitchen", customer_name: "Taylor Nguyen (demo)", location: "ESF Iowa City", quote_ref: "50114" });
    await job("dana", 0.1, { job_name: "Ellis primary bath", customer_name: "Morgan Ellis (demo)", location: "ESF Iowa City", path: "sale" });
    // Declined, with a note Dana sees
    const r5 = await job("dana", 50, { job_name: "Patel laundry", customer_name: "Drew Patel (demo)", location: "ESF Lisbon", quote_ref: "50107" });
    at(48);
    await service.reviewJob(staff, r5.id, { row_version: await rv(r5.id), decision: "declined", note: "This customer was already working with ESF directly before this job." });
    // Same customer from two members: Jordan submitted first, Dana's is in the queue and flagged
    const rj = await job("jordan", 40, { job_name: "Hart kitchen", customer_name: "Casey-Jo Hart (demo)", location: "ESF Lisbon" });
    await approve(rj, 39);
    await job("dana", 1, { job_name: "Hart kitchen remodel", customer_name: "Casey-Jo Hart (demo)", location: "ESF Lisbon", quote_ref: "50101" });
    // Builder: paid in full and reconciled, but hasn't set up Stripe yet
    const r6 = await job("sam", 80, { job_name: "Lot 14 spec home", customer_name: "Lot 14, Ridgeline (demo)", location: "ESF Iowa City", path: "sale", quote_ref: "50106" });
    await approve(r6, 79);
    await reconcile(r6, 3, "50106", "8640.00");
    // Sign-ups waiting for ESF: one new company, one at a company already in the program
    at(0, 3);
    await service.apply(ORG, { full_name: "Alex Applicant (demo)", company: "Demo Contracting", role: "Contractor", email: "alex@example.test", phone: "319-555-0100", accept_terms: true, terms_version: PROGRAM.terms_version });
    at(0, 1);
    await service.apply(ORG, { full_name: "Jesse Newhire (demo)", company: "prairie kitchen studio", role: "Designer", email: "jesse@example.test", accept_terms: true, terms_version: PROGRAM.terms_version });
    clock = null;
  }

  if (!snapshot) await seed();
  return { store, service };
}
