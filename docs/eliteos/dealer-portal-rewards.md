# ESF Rewards (kiosk + Rewards sign-in)

User-facing language: **members** who **sign up** and **submit jobs**, never "partners" (that word means companies like Fox). Internal identifiers (`dealer_partner`, `/partners` route, `dealer_rewards_*`) are unchanged.

**Status (2026-12-06): live in production, program not yet open.** Merged (esf-ops/eOS#225, sign-in hardening esf-ops/eOS#224), deployed, API flag on. Sign-ups say "not open yet" until staff save Settings and set the program **Active**. Payouts can be requested but not sent (payout provider not wired; likely Tremendous). Terms are draft; legal questions below are open. Simplified on 2026-12-04 (see "Rules as built").

| Live | Where |
|---|---|
| Member app | https://rewards.eliteosfab.com (Vercel `eliteos-esf-rewards-member`, Root Directory `app-dealer-portal`) |
| Staff app | https://rewards-admin.eliteosfab.com (Vercel `eliteos-esf-rewards`, Root Directory `app-rewards-admin`) |
| Brain | `api.eliteosfab.com`: `DEALER_PORTAL_API_ENABLED=1`, `HEAD_URL_ESF_REWARDS`, `HEAD_URL_ESF_REWARDS_MEMBER`, `DEALER_PORTAL_PUBLIC_ORGANIZATION_ID` (production) |
| DNS | Cloudflare CNAMEs `rewards` and `rewards-admin` (DNS only) to Vercel |
| Database | 7 `dealer_rewards_*` tables, applied 2026-12-06 |
| Sign-in email | Supabase "Magic link or OTP" template shows the code; sent from `no-reply@eliteosfab.com` via Resend (free plan: 100/day, 3,000/month) |

**Deploys:** both apps have `git.deploymentEnabled: false`, so merging does not redeploy them. Deploy from the repo root with the project linked (`vercel link --project <name>`, then `vercel deploy --prod`), because the apps import `shared/eliteos-ui`. The Brain still redeploys on merges to `main`.

## What it is

| Piece | Where |
|---|---|
| Member portal (kiosk clone + email-code sign-in + Rewards) | `app-dealer-portal` |
| Staff app (eliteOS head `esf_rewards`): Queue, Reconcile, Payouts, Members, Settings | `app-rewards-admin` |
| Rules + API (flag-gated) | `backend-core/src/dealerPortal` |
| Schema (7 new tables only; applied to production 2026-12-06, empty, verified identical to the tested local copy) | `backend-core/supabase/eliteos_dealer_rewards_v1.sql` |
| Fictional local demo | `backend-core/src/dealerPortal/dev` |

## How it stays separate from the rest of eliteOS

- `app-kiosk` is copied, not shared or edited. Root `package.json` and `vercel-ignore-build.mjs` are untouched (editing either rebuilds every Vercel project).
- Brain routes register only when `DEALER_PORTAL_API_ENABLED=1` (on since 2026-12-06). Unset = no routes; unsetting it is the off switch.
- Email: Supabase sends the sign-in code; the Brain sends only the gated "You're approved" email on approval. No SMS.
- No QuickBooks, Monday or Moraware reads or writes. Production has no payouts provider wired, so no money can move.
- Head slugs `esf_rewards` (staff) and `esf_rewards_member` (members). The member app's origin is allowed by CORS through `HEAD_URL_ESF_REWARDS_MEMBER`. No role was added.

## Rules as built (simplified with Chris, 2026-12-04: "stupid simple")

1. **The kiosk is the landing page for everyone.** A "Rewards" button (top right) opens ESF Rewards. Installable web app (home screen on iPhone and Android, or desktop). No app store for now.
2. **Who:** designers, homebuilders and contractors. Locations: ESF Dyersville, ESF Lisbon, ESF Iowa City (a setting).
3. **Sign up:** name, email, company, role, phone, and accept the terms. ESF approves them in the Queue and picks their company (a typed name that matches an existing company, ignoring case and punctuation, is reused). They then sign in with an emailed code and set up payouts with the payout provider. Company owner sign-off is **not** required to start (removed, can return later).
4. **Submit a job, one form, five things:** job name, customer name, ESF location, sale or referral, and the ESF quote/invoice # (optional; can be added later). No amounts, sizes, install dates or customer contact details. No "told the customer" checkbox. The server's timestamp decides who submitted a customer first.
5. **Queue:** ESF approves the job (credit) or declines it with a note the member sees. A job with the same customer name or quote # as an earlier live job is flagged; approving it anyway needs a written reason. No expiry, no "needs info" step.
6. **Invoices (staff tab):** two steps. **Final invoice sent:** staff enter the final invoice # and total; the member sees "Final invoice sent" and an **estimated reward** (2% of that total), fixable until the next step. **Paid in full:** once installed and paid in full, staff confirm the final paid total (prefilled), tick "Installed and paid in full", and can add a note. **Reward = 2% of the paid total** (fixed), locked then, one payout per invoice. No QuickBooks check; staff's confirmation is the authority, logged with who and when. (The API still accepts a direct reconcile from approved.)
7. **Payout:** the member taps "Request payout" any time (all ready rewards at once; needs payout setup). Finance sends it through the payout provider (likely Tremendous), target 48 hours from the request. Paid to the person, never a business. Stripe holds bank and tax details; ESF stores only the Stripe account reference. Sends use an idempotency key and are claimed first, so a double click or retry can't pay twice; a provider failure puts the payout back with nothing sent.
8. **Member sees five stages (Tanner, 2026-12-08):** Job submitted → Job approved → Final invoice sent → Reward ready → Reward paid (plus Payout requested, Declined, Withdrawn). Members get an email when a job is approved and when its reward is ready (same flag as the "You're approved" email).
9. Rotating banners on member pages: ESF announcements and paid vendor ads, always labeled "Sponsored".
10. **Everything is logged** (append-only events table) and staff can download every job as a CSV for analytics.

Removed in the simplification: 1099 tracker (the payout provider collects W-9s and files 1099s), company consent, held messages, 180-day expiry, needs-info, customer disclosure checkbox, square footage, install timing, customer phone/email/address, QuickBooks evidence, the Moraware job-status page.

## Needs a decision

| Question | Built as | Owner |
|---|---|---|
| Payout provider (likely Tremendous, Trolley backup; Stripe dropped 2026-12-08): confirm paying referral rewards to individuals (often other companies' employees) is an allowed use; account type; fees; who funds payouts; whether Stripe files the 1099s | Fake provider in the demo; none in production | Chris / TJ |
| Does the customer need to be told the member earns a reward? | Not asked in the app | TJ |
| Company owner sign-off before its people can join | Not required to start | TJ |
| Fox Des Moines / Fox Omaha / ESF Illinois: which company pays and issues the 1099 | Not modeled | TJ / CPA |
| Paid vendor ads: pricing and who approves | Sponsored label only | Chris |
| Program terms wording | Marked draft | TJ |
| Native App Store app later? | Installable web app (decided for now) | Chris |

### Legal note
Commercial-bribery laws can apply (Nebraska and Illinois now in scope too) to paying another company's employee to steer purchases. Wisconsin § 134.05 covers it, and the text reviewed shows no explicit employer-consent exception. Minnesota, Illinois and Iowa were not confirmed. Attorney review is a go-live gate, including whether customer disclosure or employer consent is needed.

## Go-live checklist (each step separately approved)

1. Decisions above closed; terms approved. **Open.**
2. ~~Close the `requireAuth()` gap~~ **Done 2026-12-06** (#425, esf-ops/eOS#224): no automatic profiles, outside users limited to their own routes, takeoff head guards. Supabase public sign-up is off.
3. ~~Apply the SQL; verify~~ **Done 2026-12-06.**
4. ~~Run the Supabase store against a real database~~ **Done 2026-12-06** (local Supabase; see "Run locally").
5. ~~Merge~~ **Done 2026-12-06** (esf-ops/eOS#225).
6. ~~Vercel projects, env, domains, CORS; flag on~~ **Done 2026-12-06.**
7. **Next:** in the staff app, save Settings and set the program Active. Pilot with one internal test member, then one company.
8. Before scale: page the staff overview (loads the org's rewards rows) and add rate limits.
9. Wire the payout provider (likely Tremendous; Trolley backup) (separate, approved change). Until then payouts can be requested but not sent.

## Kiosk tiles on the member app

Each tile opens a public page set by a `VITE_KIOSK_*_URL` setting on the member project (the same pages the showroom kiosk uses). Without one it shows "Coming soon." All five set 2026-12-06.

| Tile | Setting | Points to |
|---|---|---|
| Elite 100 | `VITE_KIOSK_ELITE100_URL` | `slab-inventory.eliteosfab.com/public/elite100` |
| Products & Programs | `VITE_KIOSK_PRODUCT_CATALOG_URL` | `slab-inventory.eliteosfab.com/public/product-catalog` |
| Shower Program | `VITE_KIOSK_SHOWER_PROGRAM_URL` | `slab-inventory.eliteosfab.com/public/shower-program` |
| Visualizer | `VITE_KIOSK_VISUALIZER_URL` | `visualizer.eliteosfab.com` |
| Live Inventory | `VITE_KIOSK_LIVE_INVENTORY_URL` | `slabcloud.com/inventory/esf/` (SlabCloud's public ESF inventory, same as the showroom kiosk) |

The phone demo (`esf-partner-rewards-demo`) was deleted 2026-12-06.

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
- **Payouts:** Requested (with the 48-hour clock and Send), Ready not requested, Paid.
- **Members:** search, company filter and sort, open jobs, ready/requested, paid this year and all time, last activity; click for a member's jobs. **Download CSV**: one row per job for analytics. Add a member directly.
- **Settings:** program on/off, payout target, locations, banners, terms. The 2% is shown, not editable.
- **Alerts:** every new sign-up and new job emails the staff alert list (`DEALER_PORTAL_STAFF_ALERT_EMAILS`, on with `DEALER_PORTAL_STAFF_ALERTS_ENABLED=1`), with an Open the Queue button. Possible duplicates are called out.
- **Fixing typos:** Members → **Companies** renames a company (typing a company that already exists moves everyone into it). A member's page → **Edit details** fixes name, phone, role, or moves them to another company (their jobs follow). Queue → **Fix details** corrects a sign-up before approving or a new job's name, customer, quote # or location; member pages have **Edit** on each job too. Emails, money and statuses aren't editable this way. Every fix is logged.
- Every list has a company filter. Styled in the showroom look (porcelain, Fraunces, Elite red) under the standard eliteOS topbar.

## Sign-in and access

**Members (outside):** email + an emailed one-time code (8 digits, expires in 1 hour; Supabase "Email OTP length"), no password. Approving a member in the staff app creates their sign-in (Supabase Auth user, `user_profiles.user_kind = dealer_partner`, role `viewer`, one head grant `esf_rewards_member`), so only approved emails can get a code (`shouldCreateUser: false`). An email that already belongs to an eliteOS staff login is refused. A device stays signed in for **30 days** from the last code, then asks again (enforced by the Brain from the token's sign-in time, not only the browser). Suspend also turns the sign-in off (`is_active = false`); Restore turns it back on. The server never sends email itself; Supabase sends the code when the member asks for one.

**Staff (ESF):** any internal eliteOS user granted the **ESF Rewards** head (`esf_rewards`) in System Admin. Admin / super_admin have it automatically; executives do not by default. That head covers approving members and jobs, reconciling, and sending payouts. Members can never hold it (outside users are limited to dealer-safe heads).

**Sign-in setup (done 2026-12-06):** the "Magic link or OTP" email template shows `{{ .Token }}` (subject "Your Elite Stone sign-in code"), sent through Resend. Staff all sign in with passwords, so no staff email changed. Chris was granted the `esf_rewards` head (his role is `sales`).

**What a member experiences:** sign up → ESF approves (this creates the sign-in) → enter email on the site → type the emailed code → stay signed in on that device for 30 days. Membership itself doesn't expire; only the device session does. An email ESF hasn't approved gets no code. When staff approve or add a member, the Brain sends one ESF-branded **"You're approved"** email (logo, Elite red, how it works, a Sign in button to rewards.eliteosfab.com) from `no-reply@eliteosfab.com` through the existing Resend client (`dealerPortalEmails.mjs`). It's gated by `DEALER_PORTAL_WELCOME_EMAIL_ENABLED=1` and needs `HEAD_URL_ESF_REWARDS_MEMBER`. A failed send never undoes the approval; the result is logged (`member.welcome_email`) and the staff app's confirmation says whether it went out.
