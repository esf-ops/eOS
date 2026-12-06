/** FICTIONAL data for local dev and tests. No real accounts, people, invoices or amounts. */
export const ORG = "11111111-1111-4111-8111-111111111111";
export const STAFF_ID = "99999999-9999-4999-8999-999999999999";
/** Fictional companies (members are grouped under these). */
export const COMPANIES = ["Prairie Kitchen Studio (demo)", "Riverbend Cabinetry (demo)", "Oak & Ember Design (demo)", "Ridgeline Homes (demo)"];
export const DESIGNERS = {
  dana: { userId: "d0000000-0000-4000-8000-000000000001", email: "dana@example.test", full_name: "Dana Demo" },
  casey: { userId: "d0000000-0000-4000-8000-000000000002", email: "casey@example.test", full_name: "Casey Demo" },
  robin: { userId: "d0000000-0000-4000-8000-000000000003", email: "robin@example.test", full_name: "Robin Demo" },
  jordan: { userId: "d0000000-0000-4000-8000-000000000004", email: "jordan@example.test", full_name: "Jordan Demo" },
  sam: { userId: "d0000000-0000-4000-8000-000000000005", email: "sam@example.test", full_name: "Sam Demo" }
};
export const identityFor = (key, over = {}) => ({ ...DESIGNERS[key], emailConfirmed: true, userKind: "dealer_partner", organizationId: ORG, ...over });
/** ESF locations in the program (2026-12-04: these three for now). */
export const LOCATIONS = ["ESF Dyersville", "ESF Lisbon", "ESF Iowa City"];

export const PROGRAM = {
  name: "ESF Rewards",
  payout_sla_hours: 48,
  locations: LOCATIONS,
  banners: [
    { headline: "Earn 2% on every job you send to ESF", body: "Submit the job, and request your payout once the invoice is paid in full." },
    { headline: "New for 2027: the Elite 100", body: "Twenty new colors are in the showroom now. Bring your clients by any location." },
    { headline: "Demo Sink Co. undermount sale", body: "Sample sponsored placement. Not a real offer.", sponsor: "Demo Sink Co." }
  ],
  terms_version: "draft-4",
  terms_text:
    "DRAFT FOR REVIEW. NOT APPROVED BY COUNSEL.\n\nSubmit each job you send to ESF with a job name, the customer's name, the ESF location, and whether it's a referral or a sale. Add the ESF quote or invoice number when you have it. The first member to submit a customer gets credit, and ESF reviews every job.\n\nYou earn 2% of the final invoice total, including sales tax and any changes after the quote, once the job is installed and the invoice is paid in full. Then request your payout any time; ESF aims to send it within 48 hours through Stripe, which collects your bank and tax details directly. ESF never stores them. Rewards are paid to you personally, never to a business.\n\nRewards are taxable income, and a Form 1099 will be issued when required. ESF may change or end the program at any time."
};

/** FAKE payouts provider (stands in for Stripe Connect). Moves no money. */
export function createDemoPayouts() {
  return {
    async onboardingLink({ memberId }) {
      return { ready: true, accountRef: `acct_demo_${String(memberId).slice(0, 8)}`, label: "Bank account ending 0000 (Stripe demo)", url: null };
    },
    async send() {
      return { ref: `tr_demo_${globalThis.crypto.randomUUID().slice(0, 12)}` };
    }
  };
}
