# ESF Rewards (kiosk + Rewards sign-in)

User-facing language: **members** who **sign up** and **submit jobs**, never "partners" (that word means companies like Fox). Internal identifiers (`dealer_partner`, `/partners` route, `dealer_rewards_*`) are unchanged.

**Status (2026-12-04): built locally on branch `dealer-portal-rewards`. Not merged, not deployed, SQL not applied, nobody invited.** Simplified on 2026-12-04 (see "Rules as built").

## What it is

| Piece | Where |
|---|---|
| Member portal (kiosk clone + email-code sign-in + Rewards) | `app-dealer-portal` |
| Staff app (eliteOS head `esf_rewards`): Queue, Reconcile, Payouts, Members, Settings | `app-rewards-admin` |
| Rules + API (flag-gated) | `backend-core/src/dealerPortal` |
| Schema (7 new tables only; applied to production 2026-12-06, empty, verified identical to the tested local copy) | `backend-core/supabase/eliteos_dealer_rewards_v1.sql` |
| Fictional local demo | `backend-core/src/dealerPortal/dev` |

## Why production is unaffected

- `app-kiosk` is copied, not shared or edited. Root `package.json` and `vercel-ignore-build.mjs` are untouched (editing either rebuilds every Vercel project).
- Brain routes register only when `DEALER_PORTAL_API_ENABLED=1`. Unset = no routes. `server.js` gains one import and one call.
- Both new apps set `git.deploymentEnabled: false` and have no Vercel project.
- No email or SMS sender anywhere. The only email is the sign-in code Supabase sends when a member asks for one.
- No QuickBooks, Monday or Moraware reads or writes. Production has no payouts provider wired, so no money can move.
- Head slugs `esf_rewards` (staff) and `esf_rewards_member` (members) are added to the launcher and System Admin catalog, but with no `HEAD_URL_*` set nothing shows or routes. No CORS origin or role was added.

**Merging is a deploy:** `backend-core` changes on `main` redeploy the Brain. With the flag unset the change is inert, but merge deliberately.

## Rules as built (simplified with Chris, 2026-12-04: "stupid simple")

1. **The kiosk is the landing page for everyone.** A "Rewards" button (top right) opens ESF Rewards. Installable web app (home screen on iPhone and Android, or desktop). No app store for now.
2. **Who:** designers, homebuilders and contractors. Locations: ESF Dyersville, ESF Lisbon, ESF Iowa City (a setting).
3. **Sign up:** name, email, company, role, phone, and accept the terms. ESF approves them in the Queue and picks their company (a typed name that matches an existing company, ignoring case and punctuation, is reused). They then sign in with an emailed code and set up payouts with Stripe. Company owner sign-off is **not** required to start (removed, can return later).
4. **Submit a job, one form, five things:** job name, customer name, ESF location, sale or referral, and the ESF quote/invoice # (optional; can be added later). No amounts, sizes, install dates or customer contact details. No "told the customer" checkbox. The server's timestamp decides who submitted a customer first.
5. **Queue:** ESF approves the job (credit) or declines it with a note the member sees. A job with the same customer name or quote # as an earlier live job is flagged; approving it anyway needs a written reason. No expiry, no "needs info" step.
6. **Reconcile:** once the job is installed and the invoice is paid in full, ESF enters the final invoice # and the **final invoice total including tax**, ticks "Installed and paid in full", and can add a note. **Reward = 2% of that total** (fixed), locked at reconciliation, one payout per invoice. No QuickBooks check; staff's confirmation is the authority, logged with who and when.
7. **Payout:** the member taps "Request payout" any time (all ready rewards at once; needs Stripe set up). Finance sends it through Stripe Connect, target 48 hours from the request. Paid to the person, never a business. Stripe holds bank and tax details; ESF stores only the Stripe account reference. Sends use an idempotency key and are claimed first, so a double click or retry can't pay twice; a provider failure puts the payout back with nothing sent.
8. **Member sees four stages:** Submitted → Approved → Reward ready → Paid (plus Declined or Withdrawn).
9. Rotating banners on member pages: ESF announcements and paid vendor ads, always labeled "Sponsored".
10. **Everything is logged** (append-only events table) and staff can download every job as a CSV for analytics.

Removed in the simplification: 1099 tracker (Stripe can file 1099s), company consent, held messages, 180-day expiry, needs-info, customer disclosure checkbox, square footage, install timing, customer phone/email/address, QuickBooks evidence, the Moraware job-status page.

## Needs a decision

| Question | Built as | Owner |
|---|---|---|
| Stripe Connect: confirm paying referral rewards to individuals (often other companies' employees) is an allowed use; account type; fees; who funds payouts; whether Stripe files the 1099s | Fake provider in the demo; none in production | Chris / TJ |
| Does the customer need to be told the member earns a reward? | Not asked in the app | TJ |
| Company owner sign-off before its people can join | Not required to start | TJ |
| Fox Des Moines / Fox Omaha / ESF Illinois: which company pays and issues the 1099 | Not modeled | TJ / CPA |
| Paid vendor ads: pricing and who approves | Sponsored label only | Chris |
| Program terms wording | Marked draft | TJ |
| Native App Store app later? | Installable web app (decided for now) | Chris |

### Legal note
Commercial-bribery laws can apply (Nebraska and Illinois now in scope too) to paying another company's employee to steer purchases. Wisconsin § 134.05 covers it, and the text reviewed shows no explicit employer-consent exception. Minnesota, Illinois and Iowa were not confirmed. Attorney review is a go-live gate, including whether customer disclosure or employer consent is needed.

## Go-live checklist (each step separately approved)

1. Decisions above closed; terms approved.
2. Audit Brain endpoints that only use `requireAuth()` before giving any outsider a login. `requireAuth()` creates an **internal viewer** profile for unknown users, and some takeoff routes (`review-started`, `import-cancelled`, `feedback`, `issue-report`) have no head check in the route list. Members are provisioned as `user_kind = dealer_partner` **before** first sign-in, with Supabase public sign-up disabled.
3. Apply the SQL; verify tables, constraints, RLS.
4. Run the Supabase store against a non-production project (only the memory store has been exercised end to end).
5. Merge; confirm the flag is still unset; smoke existing heads.
6. Create Vercel projects, env, domains, CORS; turn the flag on.
7. Pilot with one internal test member, then one company.
8. Before scale: page the staff overview (loads the org's rewards rows) and add rate limits.
9. Wire Stripe Connect (separate, approved change).

## Phone demo (deployed 2026-12-03, updated 2026-12-04)

`https://esf-partner-rewards-demo.vercel.app` (staff side at `/staff/`). Separate Vercel project `esf-partner-rewards-demo`, uploaded from a local folder, **not connected to Git**. Made-up data only, running in each visitor's browser (`dev/browserDemoApi.mjs`): no backend, database, sign-ins or email; anyone with the link can open it; noindex. Rebuild with `app-dealer-portal/build-phone-demo.sh`. **Delete the Vercel project when the demo is no longer needed.**

## Run locally

```bash
node backend-core/src/dealerPortal/dealerPortal.test.mjs
node backend-core/src/dealerPortal/dev/dealerPortalDevServer.mjs
npm run dev --prefix app-dealer-portal     # http://127.0.0.1:5291
npm run dev --prefix app-rewards-admin     # http://127.0.0.1:5292
```

**Against a real database (local only).** The same tests run on the local non-production Supabase in `~/eliteos-nonprod` (Colima + `supabase start`, production schema dump loaded, then `eliteos_dealer_rewards_v1.sql`). Set `DEALER_REWARDS_TEST_SUPABASE_URL=http://127.0.0.1:54321` and `DEALER_REWARDS_TEST_SERVICE_KEY` (the local service-role key from `supabase status`). The test refuses any non-loopback URL. Each scenario starts from `TRUNCATE` (run through `docker exec`), because the event log and payouts refuse deletes. Real-database mode also creates a real member sign-in on approval and checks its profile, head grant and suspend. First run, 2026-12-06: all scenarios passed. The script applied cleanly twice. Direct SQL attempts to delete or edit events, add a second payout for a job, change or reopen a sent payout, delete a payout, or make a member active without a sign-in were all refused. The browser (anon) key gets "permission denied".

## Staff screens

- **Queue** (default tab): new sign-ups (approve with a company, or decline) and new jobs (approve or decline with a note; duplicates flagged).
- **Reconcile:** approved jobs; enter the final invoice # and total once installed and paid in full.
- **Payouts:** Requested (with the 48-hour clock and Send via Stripe), Ready not requested, Paid.
- **Members:** search, company filter and sort, open jobs, ready/requested, paid this year and all time, last activity; click for a member's jobs. **Download CSV**: one row per job for analytics. Add a member directly.
- **Settings:** program on/off, payout target, locations, banners, terms. The 2% is shown, not editable.
- Every list has a company filter. Styled in the showroom look (porcelain, Fraunces, Elite red) under the standard eliteOS topbar.

## Sign-in and access

**Members (outside):** email + an emailed one-time code (8 digits, expires in 1 hour; Supabase "Email OTP length"), no password. Approving a member in the staff app creates their sign-in (Supabase Auth user, `user_profiles.user_kind = dealer_partner`, role `viewer`, one head grant `esf_rewards_member`), so only approved emails can get a code (`shouldCreateUser: false`). An email that already belongs to an eliteOS staff login is refused. A device stays signed in for **30 days** from the last code, then asks again (enforced by the Brain from the token's sign-in time, not only the browser). Suspend also turns the sign-in off (`is_active = false`); Restore turns it back on. The server never sends email itself; Supabase sends the code when the member asks for one.

**Staff (ESF):** any internal eliteOS user granted the **ESF Rewards** head (`esf_rewards`) in System Admin. Admin / super_admin have it automatically; executives do not by default. That head covers approving members and jobs, reconciling, and sending payouts. Members can never hold it (outside users are limited to dealer-safe heads).

**Before members can sign in (go-live):**
1. Fix the eliteOS `requireAuth` gap (unknown sign-ins become internal viewers) and audit routes that only use `requireAuth`.
2. ~~Supabase Auth sign-in email shows the code~~ **Done 2026-12-06:** the "Magic link or OTP" template now shows `{{ .Token }}` (subject "Your Elite Stone sign-in code"), sent through Resend. Staff all sign in with passwords, so no staff email changed.
3. Deploy the two apps and set `HEAD_URL_ESF_REWARDS` and `HEAD_URL_ESF_REWARDS_MEMBER` (launcher + CORS), `DEALER_PORTAL_API_ENABLED=1`, `DEALER_PORTAL_PUBLIC_ORGANIZATION_ID`; apply the SQL.
