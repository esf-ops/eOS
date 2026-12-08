/** Run: node backend-core/src/dealerPortal/dealerPortal.test.mjs */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import express from "express";

import { isDealerPortalApiEnabled } from "./dealerPortalConfig.mjs";
import { attachDealerPortalRoutes, createStaffGuards, createSupabaseDesignerIdentity, maybeAttachDealerPortalRoutes } from "./dealerPortalRoutes.mjs";
import { createDealerPortalService } from "./dealerPortalService.mjs";
import { createClient } from "@supabase/supabase-js";
import { createMemoryStore, createSupabaseStore, TABLES } from "./dealerPortalStores.mjs";
import { buildStaffAlertEmail, buildJobUpdateEmail, buildWelcomeEmail, createStaffAlertNotifier, createWelcomeEmailNotifier, parseAlertRecipients, STAFF_ALERTS_PER_HOUR } from "./dealerPortalEmails.mjs";
import { createSupabaseMemberLogins, isMemberSessionExpired, ESF_REWARDS_MEMBER_HEAD_SLUG } from "./dealerPortalLogins.mjs";
import { createStripePayouts, paymentProblem, stripeEnvironment, verifyStripeSignature } from "./dealerPortalStripePayouts.mjs";
import { createHmac } from "node:crypto";
import { payoutsFromEnv } from "./dealerPortalRoutes.mjs";
import { normalizeInvoiceNumber, parseDollarsToCents, rewardCents, centralDate, looksLikeTaxId } from "./rewardsMath.mjs";
import { COMPANIES, DESIGNERS, ORG, PROGRAM, STAFF_ID, createDemoPayouts, identityFor } from "./dev/dealerPortalFixtures.mjs";

const ok = (m) => console.log(`ok: ${m}`);
const rejects = (p, code) => assert.rejects(p, (e) => (assert.equal(e.code, code, `${e.code}: ${e.message}`), true));
const staff = { organizationId: ORG, actor: { kind: "staff", userId: STAFF_ID } };

/**
 * Real-database mode: DEALER_REWARDS_TEST_SUPABASE_URL + DEALER_REWARDS_TEST_SERVICE_KEY point at a LOCAL
 * Supabase (loopback only) that has eliteos_dealer_rewards_v1.sql applied. Each world starts from empty tables.
 * Without them every world uses the in-memory store.
 */
const TEST_DB_URL = String(process.env.DEALER_REWARDS_TEST_SUPABASE_URL || "");
let testDb = null;
if (TEST_DB_URL) {
  if (!["127.0.0.1", "localhost", "::1"].includes(new URL(TEST_DB_URL).hostname)) throw new Error("REFUSED: real-database tests only run against a loopback Supabase.");
  testDb = createClient(TEST_DB_URL, String(process.env.DEALER_REWARDS_TEST_SERVICE_KEY || ""), { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await testDb.from("organizations").upsert({ id: ORG, organization_key: "rewards-test", display_name: "Rewards test org (local)" }, { onConflict: "id" });
  if (error) throw new Error(`test org: ${error.message}`);
  // member rows link to real sign-ins (auth.users): create a local login for every fictional ID the tests use
  const ids = new Set([...Object.values(DESIGNERS).map((d) => d.userId), ...readFileSync(new URL(import.meta.url), "utf8").match(/[0-9a-f]{8}-0000-4000-8000-[0-9a-f]{12}/g)]);
  for (const id of ids) {
    const { error: e } = await testDb.auth.admin.createUser({ id, email: `${id}@rewards-test.local`, email_confirm: true });
    if (e && !/already|exists|registered/i.test(e.message)) throw new Error(`test login ${id}: ${e.message}`);
  }
  console.log(`real database: ${TEST_DB_URL}`);
}
const newStoreKeep = async () => (testDb ? createSupabaseStore(() => testDb) : null);
async function newStore() {
  if (!testDb) return createMemoryStore();
  // The event log and payouts refuse deletes (append-only triggers), so start each world with TRUNCATE on the local DB.
  const container = String(process.env.DEALER_REWARDS_TEST_DB_CONTAINER || "supabase_db_eliteos-nonprod");
  execFileSync("docker", ["exec", container, "psql", "-U", "postgres", "-d", "postgres", "-qc", `truncate ${Object.values(TABLES).map((t) => `public.${t}`).join(", ")}`]);
  return createSupabaseStore(() => testDb);
}

async function world({ clock = "2026-11-20T18:00:00Z" } = {}) {
  const store = await newStore();
  const t = { now: new Date(clock) };
  const s = createDealerPortalService({ store, payouts: createDemoPayouts(), now: () => t.now });
  await s.saveSettings(staff, PROGRAM);
  await s.setProgramStatus(staff, { status: "active" });
  return { store, s, t };
}
/** Adds a member the way ESF would, accepts the terms, and (optionally) sets up payouts. */
async function enroll(w, key, company = COMPANIES[0], { payouts = true } = {}) {
  const id = identityFor(key);
  await w.s.addMember(staff, { company, email: id.email, full_name: id.full_name, role: "Designer" });
  await w.s.acceptTerms(await w.s.resolveMember(id), { accepted: true, terms_version: PROGRAM.terms_version });
  if (payouts) await w.s.startPayoutSetup(await w.s.resolveMember(id));
  return () => w.s.resolveMember(id);
}
let seq = 0;
const jobBody = (over = {}) => ({ job_name: "Test kitchen", path: "referral", location: "ESF Lisbon", customer_name: `Pat Customer ${++seq}`, ...over });
const rvOf = async (w, id) => (await w.store.list("jobs", { id }))[0].row_version;
const review = async (w, id, body) => w.s.reviewJob(staff, id, { row_version: await rvOf(w, id), ...body });
const reconcile = async (w, id, inv, total, over = {}) => w.s.reconcileJob(staff, id, { row_version: await rvOf(w, id), invoice_number: inv, invoice_total: total, verified_paid: true, ...over });
const approveAndReconcile = async (w, id, inv, total) => (await review(w, id, { decision: "approved" }), reconcile(w, id, inv, total));

// ── math
assert.equal(rewardCents(481250, 200), 9625);
assert.equal(rewardCents(25, 200), 1);
assert.equal(rewardCents(24, 200), 0);
assert.equal(parseDollarsToCents("$4,812.5"), 481250);
for (const x of ["", "-5", "1e3", "4.555", "abc", "NaN"]) assert.equal(parseDollarsToCents(x), null);
for (const x of ["INV-01042", "inv 1042", "#1042", "Invoice 1042", "INV1042", "1042"]) assert.equal(normalizeInvoiceNumber(x), "1042");
assert.equal(centralDate(new Date("2026-12-01T04:30:00Z")), "2026-11-30");
for (const x of ["123-45-6789", "ssn 123456789", "12-3456789"]) assert.equal(looksLikeTaxId(x), true);
assert.equal(looksLikeTaxId("call 563-555-0100"), false);
ok("2% rounding, dollar parsing, invoice normalization, Central-time dates, tax-ID guard");

// ── off by default
{
  const calls = [];
  const app = new Proxy({}, { get: (_t, k) => (...a) => calls.push([k, a[0]]) });
  const explode = () => { throw new Error("must not be touched"); };
  for (const env of [{}, { DEALER_PORTAL_API_ENABLED: "" }, { DEALER_PORTAL_API_ENABLED: "0" }, { DEALER_PORTAL_API_ENABLED: "true" }]) {
    assert.equal(isDealerPortalApiEnabled(env), false);
    assert.equal(maybeAttachDealerPortalRoutes(app, { env, requireAuth: explode, requireHeadAccess: explode, getSupabase: explode }), false);
  }
  assert.equal(calls.length, 0);
  ok("flag off: no routes registered, no dependency touched");
}

// ── nothing can send
{
  const dir = new URL(".", import.meta.url);
  for (const f of readdirSync(dir).filter((x) => /\.mjs$/.test(x) && !x.includes(".test."))) {
    const src = readFileSync(new URL(f, dir), "utf8");
    // The one exception: dealerPortalLogins creates a member's sign-in on approval. createUser with
    // email_confirm sends nothing; invites, magic links and codes are never sent from the server.
    // dealerPortalEmails is the single email the Brain sends (the gated "You're approved" note) through the shared Resend client.
    if (f === "dealerPortalEmails.mjs") {
      assert.equal((src.match(/emailClient/g) ?? []).length, 1, "emails module imports the shared client once");
      assert.doesNotMatch(src, /nodemailer|sendgrid|twilio|\bfetch\(|inviteUserByEmail|createUser|generateLink|signInWithOtp|integrations\//i, f);
      continue;
    }
    const allowed = f === "dealerPortalLogins.mjs" ? src.replace(/auth\.admin\.createUser\(/g, "") : src;
    assert.doesNotMatch(allowed, /emailClient|nodemailer|resend|sendgrid|twilio|\bfetch\(|inviteUserByEmail|createUser|generateLink|signInWithOtp|integrations\//i, f);
  }
  const sql = readFileSync(new URL("../../supabase/eliteos_dealer_rewards_v1.sql", import.meta.url), "utf8");
  assert.doesNotMatch(sql.replace(/^--.*$/gm, ""), /\balter table public\.(?!dealer_rewards)|\bdrop table|\btruncate|\bupdate public/i);
  for (const t of ["programs", "accounts", "applications", "members", "jobs", "payouts", "events"]) assert.match(sql, new RegExp(`create table if not exists public\\.dealer_rewards_${t} `), t);
  const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  assert.equal((server.match(/maybeAttachDealerPortalRoutes|attachDealerPortalRoutes/g) ?? []).length, 2, "server.js only imports + calls the gated mount");
  const routes = readFileSync(new URL("./dealerPortalRoutes.mjs", import.meta.url), "utf8");
  assert.match(routes, /\[WELCOME_EMAIL_FLAG\] \?\? ""\)\.trim\(\) === "1"/, "approval email only when its flag is exactly 1");
  assert.match(routes, /\[STAFF_ALERTS_FLAG\] \?\? ""\)\.trim\(\) === "1" && \/\^https:/, "staff alerts only when their flag is exactly 1");
  ok("only the gated approval email can send; the migration only creates its own 7 tables");
}

// ── sign up -> ESF approves (company tracked) -> first sign-in
{
  const w = await world();
  const signup = (over = {}) => ({ full_name: "Alex Applicant", company: "Hart Design Co.", role: "Designer", email: "Alex@Example.test", phone: "319-555-0100", accept_terms: true, terms_version: PROGRAM.terms_version, ...over });
  for (const [over, code] of [[{ email: "bad" }, "invalid"], [{ role: "Astronaut" }, "invalid"], [{ company: "" }, "invalid"], [{ phone: "555" }, "invalid"], [{ accept_terms: false }, "terms_required"], [{ terms_version: "old" }, "terms_required"]]) {
    await rejects(w.s.apply(ORG, signup(over)), code);
  }
  await w.s.apply(ORG, signup({ website: "spam" }));
  assert.equal((await w.store.list("applications")).length, 0, "honeypot drops bots");
  await w.s.apply(ORG, signup());
  await w.s.apply(ORG, signup({ full_name: "Bo Coworker", email: "bo@example.test", company: "  hart design co " }));
  await w.s.apply(ORG, signup({ full_name: "Spam Person", email: "spam@example.test" }));
  const [alex, bo, spam] = await w.store.list("applications");
  assert.deepEqual([alex.email, alex.status, Boolean(alex.terms_accepted_at)], ["alex@example.test", "new", true]);

  const id = identityFor("dana", { email: "alex@example.test", userId: "d0000000-0000-4000-8000-0000000000a1" });
  await rejects(w.s.resolveMember(id), "not_enrolled", "no sign-in until ESF approves");
  await w.s.addMember(staff, { application_id: alex.id });
  await w.s.addMember(staff, { application_id: bo.id });
  await rejects(w.s.addMember(staff, { application_id: alex.id }), "conflict");
  await w.s.declineApplication(staff, spam.id, { status: "declined" });
  const accounts = await w.store.list("accounts");
  assert.deepEqual(accounts.map((a) => a.display_name), ["Hart Design Co."], "the same company typed two ways is one company");
  const members = await w.store.list("members");
  assert.ok(members.every((m) => m.rewards_account_id === accounts[0].id && m.status === "invited"));

  await rejects(w.s.resolveMember(null), "auth_required");
  await rejects(w.s.resolveMember({ ...id, userKind: "internal" }), "not_dealer");
  await rejects(w.s.resolveMember({ ...id, emailConfirmed: false }), "not_enrolled");
  await rejects(w.s.resolveMember({ ...id, organizationId: "22222222-2222-4222-8222-222222222222" }), "not_enrolled");
  let ctx = await w.s.resolveMember(id);
  assert.deepEqual([ctx.member.status, ctx.account.display_name], ["active", "Hart Design Co."], "terms were accepted at sign-up, so the first sign-in is active");
  assert.equal((await w.s.designerHome(ctx)).can_submit, true, "can submit right away, before payout setup");

  // Added directly by ESF: accepts the terms on first sign-in.
  await w.s.addMember(staff, { company: COMPANIES[1], email: "casey@example.test", full_name: "Casey Demo" });
  ctx = await w.s.resolveMember(identityFor("casey"));
  assert.equal(ctx.member.status, "enrolling");
  await rejects(w.s.submitJob(ctx, jobBody()), "not_active");
  await rejects(w.s.acceptTerms(ctx, { accepted: true, terms_version: "old" }), "invalid");
  await w.s.acceptTerms(ctx, { accepted: true, terms_version: PROGRAM.terms_version });
  assert.equal((await w.s.resolveMember(identityFor("casey"))).member.status, "active");

  const [m] = await w.store.list("members", { email: "alex@example.test" });
  await w.s.updateMember(staff, m.id, { row_version: m.row_version, status: "suspended" });
  await rejects(w.s.resolveMember(id), "suspended");
  const [m2] = await w.store.list("members", { email: "alex@example.test" });
  await w.s.updateMember(staff, m2.id, { row_version: m2.row_version, status: "restore" });
  const noProvider = createDealerPortalService({ store: w.store, now: () => w.t.now });
  await rejects(noProvider.startPayoutSetup(await noProvider.resolveMember(id)), "payouts_not_connected");
  ok("sign-up needs the terms; ESF approves; company matched by name; first sign-in active; ESF-added members accept terms; gates; suspend/restore");
}

// ── submit a job (one form)
{
  const w = await world();
  const dana = await enroll(w, "dana", COMPANIES[0]);
  const jordan = await enroll(w, "jordan", COMPANIES[1]);
  const d = await dana();
  for (const [over, code] of [[{ location: "Mars" }, "invalid"], [{ path: "direct" }, "invalid"], [{ job_name: "" }, "invalid"], [{ customer_name: "" }, "invalid"], [{ quote_ref: "abc" }, "invalid"], [{ job_name: "ssn 123-45-6789" }, "tax_id_refused"]]) {
    await rejects(w.s.submitJob(d, jobBody(over)), code);
  }
  const r1 = await w.s.submitJob(d, { ...jobBody({ quote_ref: "Q-50102" }), member_id: "x", status: "payable", submitted_at: "2020-01-01", organization_id: "x" });
  assert.deepEqual([r1.status, r1.member_id, new Date(r1.submitted_at).toISOString(), r1.quote_ref_norm], ["submitted", d.member.id, "2026-11-20T18:00:00.000Z", "Q50102"], "server sets status, owner and timestamp");
  const noQuote = await w.s.submitJob(d, jobBody());
  assert.equal(noQuote.quote_ref, null, "quote # is optional when submitting");
  await w.s.setQuoteRef(d, noQuote.id, { quote_ref: "50103", row_version: await rvOf(w, noQuote.id) });
  assert.equal((await w.store.list("jobs", { id: noQuote.id }))[0].quote_ref_norm, "50103", "added later");
  await rejects(w.s.setQuoteRef(await jordan(), noQuote.id, { quote_ref: "1", row_version: 1 }), "not_found");
  await w.s.submitJob(await jordan(), jobBody({ customer_name: r1.customer_name }));
  const home = await w.s.designerHome(await jordan());
  assert.equal(home.jobs.length, 1);
  const seen = JSON.stringify(home);
  for (const k of ["Dana", "matches", "customer_name_norm", "reviewed_by", "credit_note", "organization_id", "payout_account_ref", "member_id"]) assert.ok(!seen.includes(k), k);
  await rejects(w.s.withdrawJob(await jordan(), r1.id), "not_found");
  await w.s.withdrawJob(d, r1.id);
  await rejects(w.s.withdrawJob(d, r1.id), "stale");
  ok("one form: job name, customer, location, sale/referral, optional quote # (add later); server timestamp; members never see each other");
}

// ── queue -> reconcile -> payout request -> finance sends
{
  const w = await world();
  const dana = await enroll(w, "dana");
  const r1 = await w.s.submitJob(await dana(), jobBody({ quote_ref: "50102" }));
  await rejects(reconcile(w, r1.id, "50102", "9875"), "conflict", "no reconcile before the job is approved");
  await rejects(review(w, r1.id, { decision: "declined" }), "invalid", "a decline needs a note");
  await review(w, r1.id, { decision: "approved" });
  let h = await w.s.designerHome(await dana());
  assert.deepEqual([h.jobs[0].stage, h.jobs[0].reward_cents, (await w.store.list("payouts")).length], ["approved", null, 0], "approved: waiting on install and payment, no money yet");

  for (const [over, code] of [[{ verified_paid: undefined }, "invalid"], [{ verified_paid: false }, "invalid"], [{ invoice_total: "0" }, "invalid"], [{ invoice_number: "abc" }, "invalid"]]) {
    await rejects(reconcile(w, r1.id, "50102", "9875", over), code);
  }
  let payout = await reconcile(w, r1.id, "INV-50102", "9,875.00", { note: "change order added a backsplash" });
  assert.deepEqual([payout.amount_cents, payout.base_cents, payout.rate_bps, payout.status, payout.due_by], [19750, 987500, 200, "available", null], "2% of the FINAL invoice total; ready, no clock yet");
  h = await w.s.designerHome(await dana());
  assert.deepEqual([h.jobs[0].stage, h.jobs[0].reward_cents, h.jobs[0].invoice_total_cents, h.totals.ready_cents], ["ready", 19750, 987500, 19750]);
  await rejects(w.s.sendPayout(staff, payout.id, { row_version: payout.row_version }), "conflict", "finance can't send before the member requests");

  w.t.now = new Date("2026-11-21T09:00:00Z");
  const req = await w.s.requestPayout(await dana());
  assert.deepEqual([req.requested_cents, req.due_by], [19750, "2026-11-23T09:00:00.000Z"], "the member's request starts the 48-hour clock");
  await rejects(w.s.requestPayout(await dana()), "nothing_ready");
  h = await w.s.designerHome(await dana());
  assert.deepEqual([h.jobs[0].stage, h.totals.on_the_way_cents, h.totals.ready_cents], ["on_the_way", 19750, 0]);

  const dup = await w.s.submitJob(await dana(), jobBody());
  await review(w, dup.id, { decision: "approved" });
  await rejects(reconcile(w, dup.id, "50102", "9875"), "duplicate_invoice");

  const no = await w.s.submitJob(await dana(), jobBody({ job_name: "Patel laundry" }));
  await review(w, no.id, { decision: "declined", note: "Already an ESF customer." });
  assert.equal((await w.s.designerHome(await dana())).jobs.find((j) => j.id === no.id).message, "Already an ESF customer.", "the member sees the decline note");

  [payout] = await w.store.list("payouts", { id: payout.id });
  await w.s.sendPayout(staff, payout.id, { row_version: payout.row_version });
  await rejects(w.s.sendPayout(staff, payout.id, { row_version: payout.row_version }), "conflict");
  const [sent] = await w.store.list("payouts", { id: payout.id });
  assert.match(sent.provider_ref, /^tr_demo_/);
  h = await w.s.designerHome(await dana());
  assert.deepEqual([h.jobs.find((j) => j.id === r1.id).stage, h.totals.paid_cents, h.totals.paid_year_cents, h.totals.on_the_way_cents], ["paid", 19750, 19750, 0]);
  const actions = (await w.store.list("events")).map((e) => e.action);
  for (const a of ["job.submitted", "job.approved", "job.reconciled", "payout.requested", "payout.sent", "job.declined"]) assert.ok(actions.includes(a), `logged: ${a}`);
  ok("queue approve/decline; reconcile = 2% of final total once paid in full; member requests any time (48h clock); one invoice, one payout; sent once; every step logged");
}

// ── payout safety
{
  const w = await world();
  const sam = await enroll(w, "sam", COMPANIES[3], { payouts: false });
  const r = await w.s.submitJob(await sam(), jobBody({ path: "sale" }));
  let p = await approveAndReconcile(w, r.id, "50106", "8640");
  await rejects(w.s.requestPayout(await sam()), "payout_setup_required", "no request before payout setup");
  await w.s.startPayoutSetup(await sam());
  await w.s.requestPayout(await sam());
  [p] = await w.store.list("payouts", { id: p.id });
  const calls = [];
  const flaky = createDealerPortalService({ store: w.store, payouts: { send: async (x) => { calls.push(x); throw new Error("provider down"); } }, now: () => w.t.now });
  await rejects(flaky.sendPayout(staff, p.id, { row_version: p.row_version }), "payout_failed");
  const [back] = await w.store.list("payouts", { id: p.id });
  assert.deepEqual([back.status, calls[0].idempotencyKey, calls[0].amountCents], ["queued", `esf-payout-${p.id}`, 17280], "failure puts it back, nothing sent");
  await w.s.sendPayout(staff, p.id, { row_version: back.row_version });
  const noProvider = createDealerPortalService({ store: w.store, now: () => w.t.now });
  const r2 = await w.s.submitJob(await sam(), jobBody({ path: "sale" }));
  let p2 = await approveAndReconcile(w, r2.id, "50104", "7200");
  await w.s.requestPayout(await sam());
  [p2] = await w.store.list("payouts", { id: p2.id });
  await rejects(noProvider.sendPayout(staff, p2.id, { row_version: p2.row_version }), "payouts_not_connected");
  ok("no request before payout setup; provider failure sends nothing and can be retried; idempotency key per payout; no provider = no money");
}

// ── same customer from two members
{
  const w = await world();
  const dana = await enroll(w, "dana", COMPANIES[0]);
  const jordan = await enroll(w, "jordan", COMPANIES[1]);
  await w.s.submitJob(await jordan(), jobBody({ customer_name: "Casey-Jo Hart" }));
  w.t.now = new Date("2026-11-20T19:00:00Z");
  const r = await w.s.submitJob(await dana(), jobBody({ customer_name: "casey jo hart", quote_ref: "50101" }));
  const seen = (await w.s.adminOverview(staff)).jobs.find((x) => x.id === r.id);
  assert.deepEqual(seen.matches.map((m) => [m.member_name, m.earlier, m.on]), [["Jordan Demo", true, ["customer name"]]]);
  await rejects(review(w, r.id, { decision: "approved" }), "reason_required");
  await review(w, r.id, { decision: "approved", credit_note: "Jordan's customer moved on; Dana sold this one." });
  ok("the queue flags a customer someone else submitted first; approving it anyway needs a reason");
}

// ── settings, public home
{
  const w = await world();
  const pub = await w.s.publicHome(ORG);
  assert.equal(pub.banners[2].sponsor, "Demo Sink Co.");
  assert.deepEqual([Object.keys(pub).sort(), pub.program.rate_bps], [["banners", "program"], 200], "2% is fixed");
  const prog = (await w.s.adminOverview(staff)).program;
  await rejects(w.s.saveSettings(staff, { ...PROGRAM, locations: [], row_version: prog.row_version }), "invalid");
  await rejects(w.s.saveSettings(staff, { ...PROGRAM, payout_sla_hours: 0, row_version: prog.row_version }), "invalid");
  await rejects(w.s.saveSettings(staff, { ...PROGRAM, terms_text: "new words", row_version: prog.row_version }), "invalid", "changed terms need a new version");
  await w.s.saveSettings(staff, { ...PROGRAM, rate_bps: 900, banners: [], row_version: prog.row_version });
  assert.deepEqual([(await w.s.publicHome(ORG)).banners.length, (await w.s.adminOverview(staff)).rate_bps], [0, 200], "settings can't change the rate");
  await w.s.setProgramStatus(staff, { status: "paused" });
  assert.equal((await w.s.publicHome(ORG)).program, null);
  await rejects(w.s.apply(ORG, { full_name: "A", company: "B", email: "a@b.test", role: "Designer", accept_terms: true, terms_version: PROGRAM.terms_version }), "program_closed");
  ok("public home has no member data; banners editable; 2% fixed; changed terms need a new version; paused program takes no sign-ups");
}

// ── member sign-ins (email code, created on approval, 30-day sessions)
{
  const store = await newStore();
  const calls = [];
  const logins = { provision: async (x) => (calls.push(["provision", x.email]), "a0000000-0000-4000-8000-0000000000aa"), setActive: async (id, on) => calls.push(["active", id, on]) };
  const s = createDealerPortalService({ store, logins, now: () => new Date("2026-11-20T18:00:00Z") });
  await s.saveSettings(staff, PROGRAM);
  await s.setProgramStatus(staff, { status: "active" });
  const m = await s.addMember(staff, { company: COMPANIES[0], email: "New@Example.test", full_name: "New Member", role: "Designer" });
  assert.deepEqual([m.auth_user_id, m.status, calls[0]], ["a0000000-0000-4000-8000-0000000000aa", "invited", ["provision", "new@example.test"]], "approving creates the sign-in");
  await rejects(s.addMember(staff, { company: COMPANIES[0], email: "new@example.test", full_name: "Again" }), "conflict");
  const id = { userId: m.auth_user_id, email: "new@example.test", emailConfirmed: true, userKind: "dealer_partner", organizationId: ORG };
  assert.equal((await s.resolveMember(id)).member.status, "enrolling", "first sign-in; terms still to accept");
  await rejects(s.resolveMember({ ...id, sessionExpired: true }), "session_expired");
  const [row] = await store.list("members", { id: m.id });
  await s.updateMember(staff, m.id, { status: "suspended", row_version: row.row_version });
  assert.deepEqual(calls.at(-1), ["active", m.auth_user_id, false], "suspend turns the sign-in off");

  const tok = (amr) => `x.${Buffer.from(JSON.stringify({ amr })).toString("base64url")}.y`;
  const now = Date.parse("2026-12-31T00:00:00Z");
  assert.equal(isMemberSessionExpired(tok([{ method: "otp", timestamp: now / 1000 - 29 * 86400 }]), now), false);
  assert.equal(isMemberSessionExpired(tok([{ method: "otp", timestamp: now / 1000 - 31 * 86400 }]), now), true, "sign in again after 30 days");
  assert.equal(isMemberSessionExpired("garbage", now), true);

  const fakeDb = (profile) => {
    const log = [];
    const q = (table) => {
      const b = { select: () => b, ilike: () => b, eq: () => b, limit: async () => ({ data: profile ? [profile] : [], error: null }),
        insert: async (r) => (log.push([table, "insert", r]), { error: null }), update: (r) => (log.push([table, "update", r]), b),
        upsert: async (r) => (log.push([table, "upsert", r]), { error: null }), then: (r) => r({ error: null }) };
      return b;
    };
    return { log, db: { from: q, auth: { admin: { createUser: async (x) => (log.push(["auth", "create", x]), { data: { user: { id: "u-new" } }, error: null }), deleteUser: async () => {} } } } };
  };
  const staffDb = fakeDb({ id: "u-staff", user_kind: "internal", organization_id: ORG });
  await rejects(createSupabaseMemberLogins(() => staffDb.db).provision({ organizationId: ORG, email: "chris@esf.test", fullName: "X" }), "email_in_use");
  assert.equal(staffDb.log.length, 0, "a staff login is never touched");
  const fresh = fakeDb(null);
  assert.equal(await createSupabaseMemberLogins(() => fresh.db).provision({ organizationId: ORG, email: "Z@Example.test", fullName: "Z" }), "u-new");
  const prof = fresh.log.find((l) => l[0] === "user_profiles" && l[1] === "insert")[2];
  const grant = fresh.log.find((l) => l[1] === "upsert")[2];
  assert.deepEqual([fresh.log[0][2].email, fresh.log[0][2].password, prof.user_kind, prof.role, grant.head_slug], ["z@example.test", undefined, "dealer_partner", "viewer", ESF_REWARDS_MEMBER_HEAD_SLUG], "no password; outsider kind; one member head");
  ok("member sign-ins: created on approval (no password), staff emails refused, suspend turns the login off, 30-day sessions");
}

// ── production identity never bootstraps or accepts staff
{
  const mk = (profile, user = { id: "u1", email: "a@b.c", email_confirmed_at: "x" }) => createSupabaseDesignerIdentity(() => ({
    auth: { getUser: async () => ({ data: { user }, error: user ? null : {} }) },
    from: () => ({ select: () => ({ eq: () => ({ limit: async () => ({ data: profile ? [profile] : [], error: null }) }) }) })
  }));
  const req = { header: () => "Bearer t" };
  assert.equal((await mk(null)(req)).userKind, null);
  assert.equal((await mk({ user_kind: "dealer_partner", is_active: false, organization_id: ORG })(req)).userKind, null);
  assert.equal((await mk({ user_kind: "dealer_partner", is_active: true, organization_id: ORG })(req)).userKind, "dealer_partner");
  assert.equal(await mk(null, null)(req), null);
  assert.equal(await mk(null)({ header: () => "" }), null);
  const guards = createStaffGuards({ requireAuth: () => (_q, _s, n) => n(), requireHeadAccess: () => (_q, _s, n) => n() });
  let code; guards[2]({ user: { id: "u1", user_kind: "internal", organization_id: ORG } }, { status: (c) => ((code = c), { json() {} }) }, () => assert.fail("spoofed req.user accepted"));
  assert.equal(code, 403);
  const asked = []; createStaffGuards({ requireAuth: () => () => {}, requireHeadAccess: (slug) => (asked.push(slug), () => {}) });
  assert.deepEqual(asked, ["esf_rewards"], "staff routes require the esf_rewards head");
  ok("member identity is read-only; unknown, inactive or spoofed users are refused; staff need the ESF Rewards head");
}

// ── phone demo mirrors the real routes, persists, and resets
{
  const { DEMO_ROUTES, createDemoApi } = await import("./dev/browserDemoApi.mjs");
  const seen = [];
  const fake = new Proxy({}, { get: (_t, m) => (path) => seen.push(`${String(m).toUpperCase()} ${path}`) });
  attachDealerPortalRoutes(fake, { service: {}, designerIdentity: async () => null, staffGuards: [] });
  assert.deepEqual(DEMO_ROUTES.map(([m, p]) => `${m} ${p}`).sort(), seen.sort());
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const api = createDemoApi(storage);
  const h = (t) => new Headers(t ? { authorization: `Bearer ${t}` } : {});
  assert.equal((await api.handle("GET", "/api/dealer-portal/me", h(null))).status, 401);
  assert.equal((await api.handle("GET", "/api/dealer-rewards-admin/overview", h("demo:dana"))).status, 403);
  let r = await api.handle("GET", "/api/dealer-portal/me", h("demo:dana"));
  assert.deepEqual([r.body.totals.on_the_way_cents, r.body.totals.ready_cents], [9000, 24000]);
  r = await api.handle("POST", "/api/dealer-portal/jobs", h("demo:dana"), JSON.stringify({ job_name: "Demo test job", customer_name: "Test Person", location: "ESF Lisbon", path: "sale" }));
  assert.equal(r.body.jobs[0].job_name, "Demo test job");
  const api2 = createDemoApi(storage);
  assert.equal((await api2.handle("GET", "/api/dealer-portal/me", h("demo:dana"))).body.jobs[0].job_name, "Demo test job", "survives a reload");
  api2.reset();
  assert.notEqual((await api2.handle("GET", "/api/dealer-portal/me", h("demo:dana"))).body.jobs[0].job_name, "Demo test job", "reset starts over");
  const o = (await api2.handle("GET", "/api/dealer-rewards-admin/overview", h("demo:staff"))).body;
  assert.deepEqual([o.applications.filter((a) => a.status === "new").length, o.jobs.filter((j) => j.status === "submitted").length], [2, 3], "demo queue: 2 sign-ups, 3 new jobs");
  ok("phone demo: same routes as the real API, same auth rules, saved per browser, resettable");
}

// ── HTTP
{
  const w = await world();
  await enroll(w, "dana");
  const app = express();
  const boom = { resolveMember: w.s.resolveMember, designerHome: async () => { throw new Error("secret db detail"); } };
  attachDealerPortalRoutes(app, { service: w.s, designerIdentity: async (r) => (r.header("x-t") ? identityFor(r.header("x-t")) : null), staffGuards: [(r, s, n) => (r.header("x-staff") ? ((r.dealerStaff = staff), n()) : s.status(403).json({ ok: false }))] });
  const app2 = express();
  attachDealerPortalRoutes(app2, { service: boom, designerIdentity: async () => identityFor("dana"), staffGuards: [] });
  const s1 = app.listen(0, "127.0.0.1"), s2 = app2.listen(0, "127.0.0.1");
  await Promise.all([s1, s2].map((x) => new Promise((r) => (x.listening ? r() : x.once("listening", r)))));
  const u = (x, p) => `http://127.0.0.1:${x.address().port}${p}`;
  assert.equal((await fetch(u(s1, "/api/dealer-portal/me"))).status, 401);
  assert.equal((await fetch(u(s1, "/api/dealer-portal/me"), { headers: { "x-t": "robin" } })).status, 403);
  assert.equal((await fetch(u(s1, "/api/dealer-portal/public"))).status, 404, "public pages off unless an org is configured");
  assert.equal((await fetch(u(s1, "/api/dealer-portal/jobs"), { method: "POST" })).status, 401);
  assert.equal((await fetch(u(s1, "/api/dealer-portal/payout-setup"), { method: "POST", headers: { "x-t": "robin" } })).status, 403);
  const good = await fetch(u(s1, "/api/dealer-portal/me"), { headers: { "x-t": "dana" } });
  assert.equal(good.status, 200);
  assert.equal(good.headers.get("cache-control"), "no-store");
  assert.equal((await fetch(u(s1, "/api/dealer-rewards-admin/overview"), { headers: { "x-t": "dana" } })).status, 403);
  for (const p of ["jobs/x/review", "jobs/x/reconcile", "members", "program/status", "payouts/x/send", "applications/x"]) assert.equal((await fetch(u(s1, `/api/dealer-rewards-admin/${p}`), { method: "POST", headers: { "x-t": "dana" } })).status, 403);
  const err = console.error; console.error = () => {};
  const fail = await fetch(u(s2, "/api/dealer-portal/me")); console.error = err;
  assert.equal(fail.status, 500);
  assert.ok(!(await fail.text()).includes("secret"));
  s1.close(); s2.close();
  ok("HTTP: 401/403, members blocked from every staff route, no-store, no internal error text");
}
// ── real database only: approving a member creates a real walled-off sign-in
if (testDb) {
  const logins = createSupabaseMemberLogins(() => testDb);
  const s = createDealerPortalService({ store: await newStore(), logins, now: () => new Date("2026-11-20T18:00:00Z") });
  await s.saveSettings(staff, PROGRAM);
  await s.setProgramStatus(staff, { status: "active" });
  const email = `member-${Date.now()}@rewards-test.local`;
  const m = await s.addMember(staff, { company: COMPANIES[0], email, full_name: "Real DB Member", role: "Designer" });
  const { data: auth } = await testDb.auth.admin.getUserById(m.auth_user_id);
  assert.equal(auth?.user?.email, email, "Supabase sign-in created");
  const { data: [prof] } = await testDb.from("user_profiles").select("role,user_kind,is_active,organization_id").eq("id", m.auth_user_id);
  assert.deepEqual(prof, { role: "viewer", user_kind: "dealer_partner", is_active: true, organization_id: ORG }, "outside-user profile");
  const { data: heads } = await testDb.from("user_head_access").select("head_slug").eq("user_id", m.auth_user_id);
  assert.deepEqual(heads.map((h) => h.head_slug), [ESF_REWARDS_MEMBER_HEAD_SLUG], "exactly one head");
  const [row] = await (await newStoreKeep()).list("members", { id: m.id });
  await s.updateMember(staff, m.id, { status: "suspended", row_version: row.row_version });
  const { data: [off] } = await testDb.from("user_profiles").select("is_active").eq("id", m.auth_user_id);
  assert.equal(off.is_active, false, "suspend turns the real sign-in off");

  const staffEmail = `staff-${Date.now()}@rewards-test.local`;
  const { data: su } = await testDb.auth.admin.createUser({ email: staffEmail, email_confirm: true });
  await testDb.from("user_profiles").insert({ id: su.user.id, email: staffEmail, full_name: "Staff", role: "viewer", user_kind: "internal", is_active: true, organization_id: ORG });
  await rejects(s.addMember(staff, { company: COMPANIES[0], email: staffEmail, full_name: "Staff as member" }), "email_in_use");
  const { data: [still] } = await testDb.from("user_profiles").select("user_kind").eq("id", su.user.id);
  assert.equal(still.user_kind, "internal", "staff login never converted");
  ok("real database: member sign-in, outside-user profile, one head, suspend, staff email refused");
}
// ── staff fix what members typed: company names, member details, sign-ups, jobs
{
  const w = await world();
  const ana = await enroll(w, "dana", "Hart Desing");
  await enroll(w, "casey", "Hart Design");
  const anaCtx = await ana();
  const job = await w.s.submitJob(anaCtx, jobBody({ job_name: "Smtih kitchen", customer_name: "Smtih" }));
  const acct = async (name) => (await w.store.list("accounts", { organization_id: ORG })).find((a) => a.display_name === name);
  const typo = await acct("Hart Desing");

  // rename to a name nobody has: plain rename
  await w.s.updateAccount(staff, typo.id, { display_name: "Hart Designs LLC", row_version: typo.row_version });
  let a = (await w.store.list("accounts", { id: typo.id }))[0];
  assert.deepEqual([a.display_name, a.name_norm], ["Hart Designs LLC", "hartdesignsllc"]);
  await rejects(w.s.updateAccount(staff, typo.id, { display_name: "X", row_version: typo.row_version }), "stale");
  // rename to an existing company: refused until staff confirm the merge, then everyone moves
  await rejects(w.s.updateAccount(staff, typo.id, { display_name: "hart design", row_version: a.row_version }), "company_exists");
  await w.s.updateAccount(staff, typo.id, { display_name: "hart design", row_version: a.row_version, merge: true });
  const real = await acct("Hart Design");
  assert.equal((await w.store.list("members", { organization_id: ORG })).every((m) => m.rewards_account_id === real.id), true, "members moved");
  assert.equal((await w.store.list("jobs", { id: job.id }))[0].rewards_account_id, real.id, "jobs moved");
  let o = await w.s.adminOverview(staff);
  assert.deepEqual(o.accounts.map((x) => x.display_name), ["Hart Design"], "emptied company drops out of the dashboard");
  assert.equal(o.jobs[0].account_name, "Hart Design");

  // member details + move to another (new) company, jobs follow
  const m = (await w.store.list("members", { id: anaCtx.member.id }))[0];
  await w.s.updateMember(staff, m.id, { full_name: "Ana Fixed", phone: "563-555-0100", role: "Contractor", company: "Fox Builders", row_version: m.row_version });
  const m2 = (await w.store.list("members", { id: m.id }))[0];
  const fox = await acct("Fox Builders");
  assert.deepEqual([m2.full_name, m2.phone, m2.role, m2.rewards_account_id, m2.status, m2.email], ["Ana Fixed", "563-555-0100", "Contractor", fox.id, m.status, m.email]);
  assert.equal((await w.store.list("jobs", { id: job.id }))[0].rewards_account_id, fox.id, "member's jobs follow");
  await rejects(w.s.updateMember(staff, m.id, { full_name: "Old version", row_version: m.row_version }), "stale");
  await rejects(w.s.updateMember(staff, m.id, { full_name: " ", row_version: m2.row_version }), "invalid");
  await w.s.updateMember(staff, m.id, { rewards_account_id: real.id, row_version: m2.row_version });
  assert.equal((await w.store.list("members", { id: m.id }))[0].rewards_account_id, real.id, "move by picking a company");

  // job details; money and status untouched
  const j = (await w.store.list("jobs", { id: job.id }))[0];
  await w.s.editJob(staff, job.id, { job_name: "Smith kitchen", customer_name: "Smith", quote_ref: "Q-2001", location: "ESF Dyersville", row_version: j.row_version });
  const j2 = (await w.store.list("jobs", { id: job.id }))[0];
  assert.deepEqual([j2.job_name, j2.customer_name, j2.customer_name_norm, j2.quote_ref, j2.location, j2.status], ["Smith kitchen", "Smith", "smith", "Q-2001", "ESF Dyersville", "submitted"]);
  await rejects(w.s.editJob(staff, job.id, { location: "Mars", row_version: j2.row_version }), "invalid");
  await w.s.editJob(staff, job.id, { invoice_total_cents: 1, status: "payable", row_version: j2.row_version });
  assert.equal((await w.store.list("jobs", { id: job.id }))[0].status, "submitted", "status can't be edited this way");

  // a sign-up, before approving it
  await w.s.apply(ORG, { full_name: "Cy Typo", company: "Hart Desgin", email: "cy@exmaple.test", role: "Designer", phone: "", accept_terms: true, terms_version: PROGRAM.terms_version });
  const [app] = (await w.store.list("applications", { organization_id: ORG })).filter((x) => x.full_name === "Cy Typo");
  await rejects(w.s.editApplication(staff, app.id, { email: "not-an-email", row_version: app.row_version }), "invalid");
  await w.s.editApplication(staff, app.id, { full_name: "Cy Fixed", company: "Hart Design", email: "CY@Example.test", row_version: app.row_version });
  const app2 = (await w.store.list("applications", { id: app.id }))[0];
  assert.deepEqual([app2.full_name, app2.company, app2.email], ["Cy Fixed", "Hart Design", "cy@example.test"]);
  const cy = await w.s.addMember(staff, { application_id: app.id, company: app2.company });
  assert.deepEqual([cy.email, cy.full_name, cy.rewards_account_id], ["cy@example.test", "Cy Fixed", real.id], "approval uses the fixed sign-up");
  await rejects(w.s.editApplication(staff, app.id, { full_name: "Late", row_version: app2.row_version + 1 }), "conflict");

  const actions = (await w.store.list("events", { organization_id: ORG })).map((e) => e.action);
  for (const x of ["account.renamed", "account.merged", "member.edited", "job.edited", "application.edited"]) assert.ok(actions.includes(x), x);
  const [edit] = await w.store.list("events", { action: "member.edited" });
  assert.deepEqual(edit.detail.changes.full_name, [m.full_name, "Ana Fixed"], "before/after logged");
  ok("staff edits: rename or merge companies, fix member details and company, fix sign-ups before approval, fix job details; all logged");
}

// ── staff alert emails: every new sign-up and job
{
  assert.deepEqual(parseAlertRecipients(" Chris@Example.test, ops@example.test;bad, chris@example.test "), ["chris@example.test", "ops@example.test"]);
  assert.deepEqual(parseAlertRecipients(""), []);
  const e = buildStaffAlertEmail({ kind: "signup", adminUrl: "https://admin.example.test/", headline: "<b>Jo</b> · Hart\r\nBcc: x@evil.test", rows: [["Name", "<b>Jo</b>"], ["Phone", null]] });
  assert.ok(!/[\r\n]/.test(e.subject), "subject is one line");
  assert.ok(e.html.includes("&lt;b&gt;Jo&lt;/b&gt;") && !e.html.includes("<b>Jo</b>"), "escaped");
  assert.ok(e.html.includes('href="https://admin.example.test"') && !e.html.includes(">Phone<"), "links to the staff app; empty rows dropped");

  const sent = [];
  const send = async (p) => (sent.push(p), { ok: true, messageId: `m${sent.length}` });
  let clock = 0;
  const alerts = createStaffAlertNotifier({ adminUrl: "https://admin.example.test", to: ["chris@example.test"], send, now: () => clock });
  const store = await newStore();
  const s = createDealerPortalService({ store, alerts, payouts: createDemoPayouts(), now: () => new Date("2026-11-20T18:00:00Z") });
  await s.saveSettings(staff, PROGRAM);
  await rejects(s.apply(ORG, { full_name: "Early", company: "X", email: "e@x.test", role: "Designer", accept_terms: true, terms_version: PROGRAM.terms_version }), "program_closed");
  await s.setProgramStatus(staff, { status: "active" });
  assert.equal(sent.length, 0, "nothing for a refused sign-up");
  await s.apply(ORG, { full_name: "Jo Signup", company: "Hart Design", email: "jo@example.test", role: "Designer", phone: "319-555-0100", accept_terms: true, terms_version: PROGRAM.terms_version, website: "bot" });
  assert.equal(sent.length, 0, "nothing for a bot");
  await s.apply(ORG, { full_name: "Jo Signup", company: "Hart Design", email: "jo@example.test", role: "Designer", phone: "319-555-0100", accept_terms: true, terms_version: PROGRAM.terms_version });
  assert.deepEqual([sent.length, sent[0].to, sent[0].provider], [1, ["chris@example.test"], "resend"]);
  assert.match(sent[0].subject, /new sign-up · Jo Signup · Hart Design/);
  assert.ok(sent[0].text.includes("Email: jo@example.test"));

  const w = { store, s, t: { now: new Date("2026-11-20T18:00:00Z") } };
  const dana = await enroll(w, "dana");
  const casey = await enroll(w, "casey", COMPANIES[1]);
  await s.submitJob(await dana(), jobBody({ job_name: "Hart kitchen", customer_name: "The Harts", quote_ref: "Q-5001" }));
  const job = sent.at(-1);
  assert.match(job.subject, /new job · Hart kitchen · Dana Demo/);
  assert.ok(job.text.includes("Customer: The Harts") && job.text.includes(`Company: ${COMPANIES[0]}`) && !job.text.includes("duplicate"));
  await s.submitJob(await casey(), jobBody({ customer_name: "the harts" }));
  assert.ok(sent.at(-1).text.includes("Possible duplicate"), "duplicate flagged in the alert");

  // a failing send never loses the sign-up; it's logged
  const broken = createDealerPortalService({ store, alerts: createStaffAlertNotifier({ adminUrl: "https://a.test", to: ["c@a.test"], send: async () => { throw new Error("resend down"); } }), now: () => new Date("2026-11-20T18:00:00Z") });
  await broken.apply(ORG, { full_name: "Still Saved", company: "Y", email: "y@example.test", role: "Other", accept_terms: true, terms_version: PROGRAM.terms_version });
  assert.equal((await store.list("applications", { email: "y@example.test" })).length, 1);
  const logged = await store.list("events", { action: "staff_alert" });
  assert.ok(logged.some((x) => x.detail.sent === false && x.detail.error === "resend down") && logged.some((x) => x.detail.sent === true));

  // flood guard: at most STAFF_ALERTS_PER_HOUR per hour
  const capped = [];
  let t2 = 0;
  const flood = createStaffAlertNotifier({ adminUrl: "https://a.test", to: ["c@a.test"], send: async (p) => (capped.push(p), { ok: true }), now: () => t2 });
  for (let i = 0; i < STAFF_ALERTS_PER_HOUR + 5; i++) await flood.signUp({ fullName: `P${i}`, company: "Z", email: `p${i}@a.test` });
  assert.equal(capped.length, STAFF_ALERTS_PER_HOUR);
  t2 = 3600_001;
  await flood.signUp({ fullName: "Later", company: "Z", email: "later@a.test" });
  assert.equal(capped.length, STAFF_ALERTS_PER_HOUR + 1, "resumes after the hour");
  ok("staff alerts: one email per new sign-up and job (duplicates flagged), escaped, capped per hour, failures logged and never lose data");
}

// ── "You're approved" email
{
  const html = buildWelcomeEmail({ fullName: "Dana <b>Demo</b>", email: "dana@example.test", company: "Oak & Ember", programName: "ESF Rewards", appUrl: "https://rewards.example.test/" });
  assert.equal(html.subject, "You're approved for ESF Rewards");
  assert.ok(html.html.includes("Welcome, Dana.") && !html.html.includes("<b>Demo") && html.html.includes("Oak &amp; Ember"), "names are escaped");
  assert.ok(html.html.includes('href="https://rewards.example.test/partners"') && html.html.includes("https://rewards.example.test/esf-logo.png"));
  assert.ok(html.text.includes("Sign in: https://rewards.example.test/partners") && !/<[a-z]/i.test(html.text), "plain-text part");
  const sent = [];
  const fakeSend = async (p) => (sent.push(p), { ok: true, messageId: "m1" });
  const r = await createWelcomeEmailNotifier({ appUrl: "https://rewards.example.test", send: fakeSend }).memberApproved({ fullName: "Dana Demo", email: "dana@example.test" });
  assert.deepEqual([r.sent, sent[0].provider, sent[0].to, sent[0].from], [true, "resend", ["dana@example.test"], "Elite Stone Fabrication <no-reply@eliteosfab.com>"]);
  const boom = await createWelcomeEmailNotifier({ appUrl: "https://x.test", send: async () => { throw new Error("down"); } }).memberApproved({ fullName: "A", email: "a@x.test" });
  assert.deepEqual(boom, { sent: false, error: "down" }, "never throws");

  for (const outcome of [{ sent: true, messageId: "m2" }, { sent: false, error: "resend down" }]) {
    const calls = [];
    const store = await newStore();
    const notify = { memberApproved: async (m) => (calls.push(m), outcome) };
    const logins = { provision: async () => "a0000000-0000-4000-8000-0000000000aa", setActive: async () => {} };
    const s = createDealerPortalService({ store, logins, notify, now: () => new Date("2026-11-20T18:00:00Z") });
    await s.saveSettings(staff, PROGRAM);
    await s.setProgramStatus(staff, { status: "active" });
    const m = await s.addMember(staff, { company: COMPANIES[1], email: "welcome@example.test", full_name: "Wel Come" });
    assert.deepEqual([m.welcome_email, calls[0].email, calls[0].company, calls[0].programName], [outcome.sent ? "sent" : "failed", "welcome@example.test", COMPANIES[1], PROGRAM.name]);
    assert.equal((await store.list("members", { id: m.id })).length, 1, "the approval stands either way");
    const [ev] = await store.list("events", { action: "member.welcome_email" });
    assert.equal(ev.detail.sent, outcome.sent, "logged");
  }
  const quiet = createDealerPortalService({ store: await newStore(), now: () => new Date("2026-11-20T18:00:00Z") });
  await quiet.saveSettings(staff, PROGRAM);
  await quiet.setProgramStatus(staff, { status: "active" });
  assert.equal((await quiet.addMember(staff, { company: COMPANIES[0], email: "q@example.test", full_name: "Q" })).welcome_email, "off", "no notifier = no email");
  ok("approval email: ESF-branded, escaped, sent once on approval, failure never undoes the approval, logged, off by default");
}

// ── Final invoice sent (estimated reward) + member emails on job approval and reward ready
{
  const calls = [];
  const notify = { jobApproved: async (m) => (calls.push(["approved", m]), { sent: true, messageId: "a1" }), rewardReady: async (m) => (calls.push(["ready", m]), { sent: false, error: "resend down" }) };
  const store = await newStore();
  const s = createDealerPortalService({ store, payouts: createDemoPayouts(), notify, now: () => new Date("2026-11-20T18:00:00Z") });
  await s.saveSettings(staff, PROGRAM);
  await s.setProgramStatus(staff, { status: "active" });
  const w = { store, s };
  const sam = await enroll(w, "sam");
  const job = await s.submitJob(await sam(), jobBody({ job_name: "Hart kitchen" }));
  const stage = async () => (await s.designerHome(await sam())).jobs.find((j) => j.id === job.id);
  await rejects(s.sendInvoice(staff, job.id, { row_version: await rvOf(w, job.id), invoice_number: "50114", invoice_total: "10,000" }), "conflict", "no invoice before approval");
  await review(w, job.id, { decision: "approved" });
  assert.deepEqual([calls.length, calls[0][0], calls[0][1].jobName, calls[0][1].email], [1, "approved", "Hart kitchen", identityFor("sam").email], "member emailed on approval");
  assert.equal((await stage()).stage, "approved");
  await rejects(s.sendInvoice(staff, job.id, { row_version: await rvOf(w, job.id), invoice_number: "50114", invoice_total: "abc" }), "invalid", "invoice total required");
  await s.sendInvoice(staff, job.id, { row_version: await rvOf(w, job.id), invoice_number: "50114", invoice_total: "10,000.00" });
  let j = await stage();
  assert.deepEqual([j.stage, j.estimated_reward_cents, j.reward_cents], ["invoiced", 20000, null], "final invoice sent shows a 2% estimate");
  await s.sendInvoice(staff, job.id, { row_version: await rvOf(w, job.id), invoice_number: "50114", invoice_total: "10,500" });
  assert.equal((await stage()).estimated_reward_cents, 21000, "invoice can be fixed before reconcile");
  const other = await s.submitJob(await sam(), jobBody());
  await review(w, other.id, { decision: "approved" });
  await rejects(s.sendInvoice(staff, other.id, { row_version: await rvOf(w, other.id), invoice_number: "INV-50114", invoice_total: "100" }), "duplicate_invoice", "one job per invoice");
  await reconcile(w, job.id, "50114", "10,512.40");
  j = await stage();
  assert.deepEqual([j.stage, j.reward_cents, j.estimated_reward_cents], ["ready", 21025, null], "reward locked on the final paid total");
  assert.deepEqual([calls.length, calls[2][0], calls[2][1].rewardCents, calls[2][1].invoiceTotalCents], [3, "ready", 21025, 1051240], "member emailed when the reward is ready");
  const evs = (await store.list("events", {})).map((e) => e.action);
  assert.ok(evs.includes("job.invoice_sent") && evs.includes("job.invoice_fixed") && evs.includes("member.email.jobApproved") && evs.includes("member.email.rewardReady"), "logged");
  const [failed] = await store.list("events", { action: "member.email.rewardReady" });
  assert.equal(failed.detail.sent, false, "a failed email is logged and the reward still stands");

  const a = buildJobUpdateEmail("jobApproved", { fullName: "Dana <b>Demo</b>", jobName: "Oak & <i>Ember</i> kitchen", customerName: "Jeff Smith", location: "ESF Lisbon", appUrl: "https://rewards.example.test/" });
  assert.equal(a.subject, "Job approved: Oak & <i>Ember</i> kitchen");
  assert.ok(!a.html.includes("<i>Ember") && a.html.includes("Oak &amp; &lt;i&gt;Ember") && a.html.includes('href="https://rewards.example.test/partners"'), "escaped, links to sign-in");
  const r = buildJobUpdateEmail("rewardReady", { fullName: "Dana Demo", jobName: "Hart kitchen", rewardCents: 20000, invoiceTotalCents: 1000000, appUrl: "https://rewards.example.test" });
  assert.ok(r.subject === "Your $200.00 reward is ready: Hart kitchen" && r.text.includes("Final paid invoice: $10,000.00") && !/<[a-z]/i.test(r.text));
  const sent = [];
  const n = createWelcomeEmailNotifier({ appUrl: "https://rewards.example.test", send: async (p) => (sent.push(p), { ok: true, messageId: "x" }) });
  assert.deepEqual([(await n.rewardReady({ fullName: "D", email: "d@example.test", jobName: "J", rewardCents: 100 })).sent, sent[0].to], [true, ["d@example.test"]]);
  const boom = createWelcomeEmailNotifier({ appUrl: "https://x.test", send: async () => { throw new Error("down"); } });
  assert.deepEqual(await boom.jobApproved({ fullName: "A", email: "a@x.test", jobName: "J" }), { sent: false, error: "down" }, "never throws");
  ok("final invoice sent: 2% estimate, fixable, one job per invoice; member emails on approval and reward ready, logged, never block");
}
// ── Stripe Global Payouts: the real payout provider, against a fake Stripe API
{
  const KEY = "sk_test_fakeKeyForTests";
  const FA = "fa_test_esf";
  const APP = "https://rewards.example.test";
  /** A fake Stripe v2: idempotent by Idempotency-Key like the real one; recipients turn "active" when told to. */
  function fakeStripe({ balance = 50_000, payStatus = "processing" } = {}) {
    const accounts = new Map();
    const payments = new Map();
    const byKey = new Map();
    const calls = [];
    let mode = null;
    const reply = (code, body) => ({ status: code, json: async () => body });
    const acct = (a) => ({ id: a.id, object: "v2.core.account", contact_email: a.email, configuration: { recipient: { capabilities: { bank_accounts: { ach: { status: a.active ? "active" : "pending" } } } } } });
    const f = async (url, init) => {
      const u = new URL(url);
      const body = init.body ? JSON.parse(init.body) : null;
      calls.push({ path: u.pathname, method: init.method, headers: init.headers, body });
      if (mode === "throw") throw new Error("socket hang up");
      if (mode) return reply(mode.status, { error: { type: "invalid_request_error", code: mode.code, message: `fake ${mode.code}` } });
      const k = init.headers["Idempotency-Key"];
      if (k && byKey.has(k)) return reply(200, byKey.get(k));
      let out;
      if (init.method === "POST" && u.pathname === "/v2/core/accounts") {
        const a = { id: `acct_test${accounts.size + 1}`, email: body.contact_email, active: false };
        accounts.set(a.id, a);
        out = acct(a);
      } else if (init.method === "GET" && u.pathname.startsWith("/v2/core/accounts/")) {
        const a = accounts.get(decodeURIComponent(u.pathname.split("/").pop()));
        if (!a) return reply(404, { error: { code: "not_found", message: "no" } });
        return reply(200, acct(a));
      } else if (u.pathname === "/v2/core/account_links") {
        out = { object: "v2.core.account_link", account: body.account, url: `https://accounts.stripe.com/r/${body.account}#alu_test`, expires_at: "2026-12-08T18:00:00Z", use_case: body.use_case };
      } else if (u.pathname === "/v2/money_management/payout_methods") {
        return reply(200, { data: [{ id: "usba_test1", type: "bank_account", bank_account: { last4: "6789" } }] });
      } else if (u.pathname === `/v2/money_management/financial_accounts/${FA}`) {
        return reply(200, { id: FA, balance: { available: { usd: { value: balance, currency: "usd" } } } });
      } else if (init.method === "GET" && u.pathname.startsWith("/v2/money_management/outbound_payments/")) {
        const pay = payments.get(decodeURIComponent(u.pathname.split("/").pop()));
        return pay ? reply(200, pay) : reply(404, { error: { code: "not_found" } });
      } else if (u.pathname === "/v2/money_management/outbound_payments") {
        const a = accounts.get(body.to.recipient);
        if (!a?.active) return reply(400, { error: { code: "recipient_capability_not_active", message: "not active" } });
        if (body.amount.value > balance) return reply(400, { error: { code: "insufficient_funds", message: "low" } });
        balance -= body.amount.value;
        out = { id: `obp_test${payments.size + 1}`, object: "v2.money_management.outbound_payment", status: payStatus, amount: body.amount };
        payments.set(out.id, out);
      } else return reply(404, { error: { code: "not_found" } });
      if (k) byKey.set(k, out);
      return reply(200, out);
    };
    const setPayment = (id, status, reason) => Object.assign(payments.get(id), { status, status_details: reason ? { [status]: { reason } } : null });
    return { f, calls, accounts, payments, setPayment, setMode: (m) => { mode = m; }, activate: (id) => { accounts.get(id).active = true; } };
  }

  assert.deepEqual([stripeEnvironment("sk_test_x"), stripeEnvironment("rk_test_x"), stripeEnvironment("rk_live_x")], ["sandbox", "sandbox", "production"]);
  assert.throws(() => stripeEnvironment("pk_test_x"), /secret or restricted/, "a publishable key is refused");
  assert.throws(() => createStripePayouts({ apiKey: KEY, financialAccountId: "", appUrl: APP }), /fa_/);
  assert.throws(() => createStripePayouts({ apiKey: KEY, financialAccountId: FA, appUrl: "http://x.test" }), /https/);
  const quiet = { info() {}, error() {} };
  assert.equal(payoutsFromEnv({}, { appUrl: APP, log: quiet }), null, "off unless asked for");
  assert.equal(payoutsFromEnv({ DEALER_PORTAL_PAYOUTS_PROVIDER: "stripe", STRIPE_PAYOUTS_SECRET_KEY: "nope", STRIPE_FINANCIAL_ACCOUNT_ID: FA }, { appUrl: APP, log: quiet }), null, "bad key = off, Brain still starts");
  assert.equal(payoutsFromEnv({ DEALER_PORTAL_PAYOUTS_PROVIDER: "stripe", STRIPE_PAYOUTS_SECRET_KEY: KEY, STRIPE_FINANCIAL_ACCOUNT_ID: FA }, { appUrl: APP, log: quiet }).environment, "sandbox");

  const fake = fakeStripe();
  const sp = createStripePayouts({ apiKey: KEY, financialAccountId: FA, appUrl: APP, fetch: fake.f });
  const w = await world();
  const s = createDealerPortalService({ store: w.store, payouts: sp, now: () => w.t.now });
  const dana = await enroll(w, "dana", COMPANIES[1], { payouts: false });

  // Setup: one recipient per member (idempotent), then Stripe's hosted page; "pending" until Stripe says ACH is active.
  const first = await s.startPayoutSetup(await dana());
  assert.ok(first.url.startsWith("https://accounts.stripe.com/"), "member goes to Stripe's page");
  const link = fake.calls.find((c) => c.path === "/v2/core/account_links").body;
  assert.deepEqual([link.use_case.type, link.use_case.account_onboarding.return_url], ["account_onboarding", `${APP}/partners?payouts=done`]);
  let [m] = await w.store.list("members", { email: "dana@example.test" });
  assert.deepEqual([m.payout_status, m.payout_account_ref], ["pending", "acct_test1"]);
  await s.startPayoutSetup(await dana());
  assert.equal(fake.accounts.size, 1, "going back to setup reuses the same Stripe recipient");
  const created = fake.calls.find((c) => c.path === "/v2/core/accounts");
  assert.deepEqual([created.headers["Idempotency-Key"], created.headers["Stripe-Version"], created.headers.Authorization, created.body.identity, created.body.configuration.recipient.capabilities.bank_accounts.ach.requested], [`esf-recipient-${m.id}`, "2026-11-18.endive", `Bearer ${KEY}`, { country: "us", entity_type: "individual" }, true]);
  assert.equal((await s.designerHome(await dana())).member.payout_status, "pending", "not ready until Stripe verifies the bank");
  const r = await s.submitJob(await dana(), jobBody({ path: "sale" }));
  let p = await approveAndReconcile(w, r.id, "50130", "12,345.67");
  await rejects(s.requestPayout(await dana()), "payout_setup_required", "no request while Stripe is still checking");
  fake.activate("acct_test1");
  const home = await s.designerHome(await dana());
  assert.deepEqual([home.member.payout_status, home.member.payout_method], ["ready", "Bank account ending 6789 (through Stripe)"], "home picks up Stripe's verification");
  await s.requestPayout(await dana());
  [p] = await w.store.list("payouts", { id: p.id });
  const ov = await s.adminOverview(staff);
  assert.deepEqual([ov.payouts_provider, ov.payouts_environment, ov.payouts_balance_cents, ov.payouts.find((x) => x.id === p.id).payout_ready], ["Stripe", "sandbox", 50000, true], "staff see Stripe TEST mode + balance");

  // Errors go back to the queue with a plain-English reason; retries reuse the same Idempotency-Key.
  fake.setMode({ status: 400, code: "insufficient_funds" });
  await assert.rejects(s.sendPayout(staff, p.id, { row_version: p.row_version }), (e) => e.code === "payout_failed" && /balance is too low/.test(e.message));
  [p] = await w.store.list("payouts", { id: p.id });
  assert.deepEqual([p.status, /balance is too low/.test(p.last_error)], ["queued", true]);
  fake.setMode("throw");
  await rejects(s.sendPayout(staff, p.id, { row_version: p.row_version }), "payout_failed");
  [p] = await w.store.list("payouts", { id: p.id });
  fake.setMode(null);
  await s.sendPayout(staff, p.id, { row_version: p.row_version });
  const posts = fake.calls.filter((c) => c.path === "/v2/money_management/outbound_payments");
  assert.deepEqual([...new Set(posts.map((c) => c.headers["Idempotency-Key"]))], [`esf-payout-${p.id}`], "every try uses the same Idempotency-Key");
  assert.equal(fake.payments.size, 1, "one payment, however many tries");
  const b = posts.at(-1).body;
  assert.deepEqual([b.from, b.to.recipient, b.amount, b.to.payout_method_options.bank_account.preferred_networks, b.statement_descriptor], [{ financial_account: FA, currency: "usd" }, "acct_test1", { value: 24691, currency: "usd" }, ["ach"], "ESF REWARDS"]);
  const [sent] = await w.store.list("payouts", { id: p.id });
  assert.deepEqual([sent.status, sent.provider_ref, sent.last_error], ["sent", "obp_test1", null]);
  // A retry after Stripe already made the payment (lost response) gets the same payment back, not a second one.
  assert.deepEqual(await sp.send({ idempotencyKey: `esf-payout-${p.id}`, accountRef: "acct_test1", amountCents: 24691 }), { ref: "obp_test1", status: "processing" });
  assert.equal(fake.payments.size, 1);
  await assert.rejects(sp.send({ idempotencyKey: "k", accountRef: "acct_test1", amountCents: 0 }), /bad amount/);
  await assert.rejects(sp.send({ idempotencyKey: "k", accountRef: "acct_test2", amountCents: 100 }), (e) => /checking this member's bank/.test(e.userMessage), "unverified recipient explained");
  const failing = fakeStripe({ payStatus: "failed" });
  const fsp = createStripePayouts({ apiKey: KEY, financialAccountId: FA, appUrl: APP, fetch: failing.f });
  const ref = (await fsp.onboardingLink({ memberId: "m1", email: "x@example.test", name: "X" })).accountRef;
  failing.activate(ref);
  await assert.rejects(fsp.send({ idempotencyKey: "k3", accountRef: ref, amountCents: 100 }), /failed/, "a failed payment is not 'sent'");
  fake.setMode({ status: 503, code: "api_error" });
  assert.equal((await s.designerHome(await dana())).member.payout_status, "ready", "a Stripe outage never breaks the member's page");
  fake.setMode(null);

  // ── After Send: Stripe webhooks (posted / returned), bank change, member Paid list data
  const WHSEC = "whsec_test_secret";
  const sign = (body, t = Math.floor(Date.now() / 1000), secret = WHSEC) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;
  const ev = (type, id) => JSON.stringify({ id: `evt_${Math.random().toString(36).slice(2)}`, object: "v2.core.event", type, related_object: { id, type: "v2.money_management.outbound_payment", url: `/v2/money_management/outbound_payments/${id}` } });
  assert.ok(verifyStripeSignature("{}", sign("{}"), WHSEC));
  assert.ok(!verifyStripeSignature("{}", sign("{}", undefined, "whsec_other"), WHSEC), "wrong secret");
  assert.ok(!verifyStripeSignature('{"x":1}', sign("{}"), WHSEC), "tampered body");
  assert.ok(!verifyStripeSignature("{}", sign("{}", Math.floor(Date.now() / 1000) - 600), WHSEC), "old replay");
  assert.ok(!verifyStripeSignature("{}", undefined, WHSEC));
  assert.match(paymentProblem({ status: "returned", status_details: { returned: { reason: "account_closed" } } }), /bank sent this payout back \(account closed\)/);

  const alertsSent = [];
  const s2 = createDealerPortalService({ store: w.store, payouts: sp, alerts: { payoutReturned: async (a) => (alertsSent.push(a), { sent: true, messageId: "m1" }) }, now: () => w.t.now });
  const appW = express();
  attachDealerPortalRoutes(appW, { service: s2, designerIdentity: async () => null, staffGuards: [], payoutWebhook: { secret: WHSEC, payouts: sp, verify: verifyStripeSignature, problemOf: paymentProblem } });
  const appOff = express();
  attachDealerPortalRoutes(appOff, { service: s2, designerIdentity: async () => null, staffGuards: [] });
  const sw = appW.listen(0, "127.0.0.1"), so = appOff.listen(0, "127.0.0.1");
  await Promise.all([sw, so].map((x) => new Promise((r) => (x.listening ? r() : x.once("listening", r)))));
  const hook = (srv, body, sig = sign(body)) => fetch(`http://127.0.0.1:${srv.address().port}/api/dealer-portal/stripe-webhook`, { method: "POST", headers: { "Content-Type": "application/json", "Stripe-Signature": sig }, body });
  try {
    assert.equal((await hook(so, ev("v2.money_management.outbound_payment.returned", "obp_test1"))).status, 404, "no webhook without a signing secret");
    assert.equal((await hook(sw, ev("v2.money_management.outbound_payment.returned", "obp_test1"), "t=1,v1=bad")).status, 400, "unsigned = refused");
    // Forged body claims "returned" but Stripe still says processing: nothing changes (we re-read Stripe).
    assert.deepEqual(await (await hook(sw, ev("v2.money_management.outbound_payment.returned", "obp_test1"))).json(), { ok: true, handled: false, reason: "ignored_status" });
    fake.setPayment("obp_test1", "posted");
    await hook(sw, ev("v2.money_management.outbound_payment.posted", "obp_test1"));
    await hook(sw, ev("v2.money_management.outbound_payment.posted", "obp_test1"));
    assert.equal((await w.store.list("events", { action: "payout.posted" })).length, 1, "posted logged once");
    assert.equal((await w.store.list("payouts", { id: p.id }))[0].status, "sent");

    // The bank sends it back: payout returns to Requested with the reason, a fresh clock, staff alerted, member told.
    w.t.now = new Date("2026-11-23T15:00:00Z");
    fake.setPayment("obp_test1", "returned", "account_closed");
    const r1 = await (await hook(sw, ev("v2.money_management.outbound_payment.returned", "obp_test1"))).json();
    assert.deepEqual([r1.handled, r1.reopened], [true, true]);
    const r2 = await (await hook(sw, ev("v2.money_management.outbound_payment.returned", "obp_test1"))).json();
    assert.equal(r2.handled, false, "Stripe re-delivering the same event changes nothing");
    let [back] = await w.store.list("payouts", { id: p.id });
    assert.deepEqual([back.status, back.return_count, back.sent_at, new Date(back.due_by).toISOString(), /account closed/.test(back.last_error)], ["queued", 1, null, "2026-11-25T15:00:00.000Z", true]);
    assert.deepEqual([alertsSent.length, alertsSent[0].amountCents, /account closed/.test(alertsSent[0].reason)], [1, 24691, true], "staff alerted once");
    const mh = await s2.designerHome(await dana());
    const mj = mh.jobs.find((j) => j.id === r.id);
    assert.deepEqual([mj.stage, /bank sent this payout back/.test(mj.payout_note), mh.totals.on_the_way_cents, mh.totals.paid_cents], ["on_the_way", true, 24691, 0], "member sees it's on the way again, and why");

    // Change bank account: Stripe's update page, then "pending" until Stripe re-checks; Send uses a NEW key.
    const upd = await s2.startPayoutSetup(await dana(), { update: true });
    assert.ok(upd.url, "member goes to Stripe to change their bank");
    assert.equal(fake.calls.filter((c) => c.path === "/v2/core/account_links").at(-1).body.use_case.type, "account_update");
    assert.equal(fake.accounts.size, 1, "a bank change reuses the same Stripe recipient");
    assert.equal((await s2.designerHome(await dana())).member.payout_status, "ready", "bank still active at Stripe -> ready again on next load");
    [back] = await w.store.list("payouts", { id: p.id });
    await s2.sendPayout(staff, p.id, { row_version: back.row_version });
    const resend = fake.calls.filter((c) => c.path === "/v2/money_management/outbound_payments").at(-1);
    assert.equal(resend.headers["Idempotency-Key"], `esf-payout-${p.id}-r1`, "a re-send after a return is a NEW payment, not a replay of the returned one");
    const [again] = await w.store.list("payouts", { id: p.id });
    assert.deepEqual([again.status, again.provider_ref, again.last_error, again.return_count], ["sent", "obp_test2", null, 1]);
    const final = await s2.designerHome(await dana());
    const pj = final.jobs.find((j) => j.id === r.id);
    assert.deepEqual([pj.stage, pj.paid_at != null, pj.reward_cents, pj.invoice_total_cents, pj.payout_note], ["paid", true, 24691, 1234567, null], "Paid list has date, invoice and reward");
    assert.deepEqual(await (await hook(sw, ev("v2.money_management.outbound_payment.returned", "obp_not_ours"))).json(), { ok: true, handled: false, reason: "unknown_payment" }, "other Stripe payments are ignored without calling Stripe");
    const reads = fake.calls.filter((c) => c.path.endsWith("/obp_not_ours")).length;
    assert.equal(reads, 0);
    fake.setMode({ status: 503, code: "api_error" });
    fake.setPayment("obp_test2", "returned", "x");
    assert.equal((await hook(sw, ev("v2.money_management.outbound_payment.returned", "obp_test2"))).status, 500, "Stripe unreachable -> 500 so Stripe retries later");
    fake.setMode(null);
    assert.equal((await w.store.list("payouts", { id: p.id }))[0].status, "sent", "nothing changed while Stripe couldn't confirm");
  } finally {
    sw.close(); so.close();
  }
  ok("Stripe: signed webhooks re-read Stripe; a returned payout goes back to Requested with the reason (once), staff alerted, member told, re-sent under a new key; members can change their bank; key picks sandbox/live; one recipient per member; Stripe-hosted bank setup, ready only once ACH is active; one payment per payout via Idempotency-Key; errors go back to the queue with a reason; staff see mode + balance");
}
console.log("\nall ESF Rewards tests passed");
