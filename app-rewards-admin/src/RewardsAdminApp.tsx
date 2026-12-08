import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import EliteosTopbar, { type EliteosTopbarMenuItem } from "../../shared/eliteos-ui/EliteosTopbar";
import { api, day, DEMO_TOKEN, ESF_LOGO_URL, homeUrl, initialsFor, nameFromEmail, staffMe, supabase, usd, type Overview, type Row, type StaffMe } from "./lib";

const REFRESH_MS = 60_000;

const TABS = ["Queue", "Invoices", "Payouts", "Members", "Settings"] as const;
type Tab = (typeof TABS)[number];
type Act = (path: string, method: string, body?: unknown, ok?: string | ((res: any) => string)) => Promise<boolean>;
/** Confirmation after approving or adding a member, saying whether the "You're approved" email went out. */
const welcomeMsg = (what: string) => (res: any) =>
  res?.welcome_email === "sent" ? `${what} We emailed them a "You're approved" note with a sign-in link.`
  : res?.welcome_email === "failed" ? `${what} The "You're approved" email didn't send; tell them to sign in at the ESF Rewards site.`
  : `${what} They can sign in with an email code.`;
type Props = { o: Overview; act: Act };

const LABELS: Record<string, string> = {
  submitted: "New", approved: "Approved", invoiced: "Final invoice sent", payable: "Reward ready", declined: "Declined", withdrawn: "Withdrawn",
  available: "Ready, not requested", queued: "Requested", sending: "Sending", sent: "Paid", new: "New",
  invited: "Approved, not signed in", enrolling: "Setting up", active: "Active", suspended: "Suspended", closed: "Closed",
  not_started: "Payouts not set up", pending: "Payout setup checking", ready: "Payouts ready", draft: "Draft", paused: "Paused", ended: "Ended",
};
const Pill = ({ s }: { s: string }) => <span className="pill" data-s={s}>{LABELS[s] ?? s}</span>;
const Empty = ({ children }: { children: ReactNode }) => <p className="muted">{children}</p>;
const formBody = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>; };
const pathText = (r: Row) => (r.path === "referral" ? "Referral" : "Sale");
const stamp = (iso?: string | null) => (iso ? new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }) : "–");
const money = (c: number) => (c ? usd(c) : "–");
const pct = (bps: number) => `${(bps / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
/** Same rule as the server: "Hart Design" and "hart design" are one company. */
const normName = (v: unknown) => String(v ?? "").toLowerCase().replace(/\(demo\)/g, "").replace(/[^a-z0-9]/g, "");

const ROLES = ["Designer", "Homebuilder", "Contractor", "Other"];
const RoleSelect = ({ value }: { value?: string | null }) => (
  <label>Role<select name="role" defaultValue={value ?? ""}><option value="">–</option>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></label>
);
const CompanyList = ({ o }: { o: Overview }) => <datalist id="rewards-companies">{o.accounts.map((a: Row) => <option key={a.id} value={a.display_name} />)}</datalist>;
const EditToggle = ({ on, set, label = "Edit" }: { on: boolean; set: (v: boolean) => void; label?: string }) => (
  <button type="button" className="btn ghost" onClick={() => set(!on)}>{on ? "Cancel" : label}</button>
);

/** Fix a job's details (typos in the job name, customer, quote #, or the wrong location). Money and status stay as they are. */
function JobEdit({ r, o, act, onDone }: { r: Row; o: Overview; act: Act; onDone: () => void }) {
  const locations: string[] = o.settings.locations.includes(r.location) ? o.settings.locations : [r.location, ...o.settings.locations];
  return (
    <form className="row edit" onSubmit={(e) => {
      const b = formBody(e);
      void act(`/jobs/${r.id}`, "PATCH", { row_version: r.row_version, job_name: b.job_name, customer_name: b.customer_name, quote_ref: b.quote_ref, location: b.location }, "Job details saved.").then((k) => { if (k) onDone(); });
    }}>
      <label className="grow">Job name<input name="job_name" required maxLength={80} defaultValue={r.job_name} /></label>
      <label className="grow">Customer<input name="customer_name" required maxLength={120} defaultValue={r.customer_name} /></label>
      <label>Quote #<input name="quote_ref" maxLength={40} defaultValue={r.quote_ref ?? ""} /></label>
      <label>Location<select name="location" defaultValue={r.location}>{locations.map((l) => <option key={l}>{l}</option>)}</select></label>
      <button className="btn">Save</button>
    </form>
  );
}

/** Company filter shared by every list. A row's company comes from the row or, failing that, its member. */
function useCompanyFilter(o: Overview) {
  const [company, setCompany] = useState("");
  const memberCompany = new Map(o.members.map((m: Row) => [m.id, m.rewards_account_id]));
  const keep = (r: Row) => !company || (r.rewards_account_id ?? memberCompany.get(r.member_id)) === company;
  return { company, setCompany, keep };
}
function companyNamer(o: Overview) {
  const names = new Map(o.accounts.map((a: Row) => [a.id, a.display_name]));
  const memberCompany = new Map(o.members.map((m: Row) => [m.id, m.rewards_account_id]));
  return (r: Row): string => r.account_name ?? names.get(r.rewards_account_id ?? memberCompany.get(r.member_id)) ?? "";
}
/** A sortable Company column: click for A–Z, again for Z–A, a third time for the table's normal order. */
function useCompanyColumn(o: Overview) {
  const [dir, setDir] = useState<0 | 1 | -1>(0);
  const name = companyNamer(o);
  const sort = (rows: Row[]) => (dir ? [...rows].sort((a, b) => dir * name(a).localeCompare(name(b))) : rows);
  const th = (
    <th aria-sort={dir === 1 ? "ascending" : dir === -1 ? "descending" : "none"}>
      <button type="button" className="th-sort" onClick={() => setDir(dir === 0 ? 1 : dir === 1 ? -1 : 0)}>Company{dir === 1 ? " ▲" : dir === -1 ? " ▼" : ""}</button>
    </th>
  );
  const td = (r: Row) => <td>{name(r) || "–"}</td>;
  return { sort, th, td, name };
}
function CompanyFilter({ o, value, onChange, count }: { o: Overview; value: string; onChange: (id: string) => void; count?: (id: string) => number }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Filter by company">
      <option value="">All companies</option>
      {o.accounts.map((a: Row) => <option key={a.id} value={a.id}>{a.display_name}{count ? ` (${count(a.id)})` : ""}</option>)}
    </select>
  );
}

// ── Queue: new sign-ups and new jobs ─────────────────────────────────────────

function SignUpCard({ a, o, act }: { a: Row; o: Overview; act: Act }) {
  const match = o.accounts.find((x: Row) => x.name_norm === normName(a.company));
  const [pick, setPick] = useState<string>(match?.id ?? "new");
  const [editing, setEditing] = useState(false);
  return (
    <article className="card">
      <header className="card-head">
        <div><h3>{a.full_name} · {a.company}</h3><p className="muted">{[a.role, a.email, a.phone].filter(Boolean).join(" · ")} · signed up {day(a.created_at)} · terms {a.terms_version} accepted</p></div>
        <span className="row"><EditToggle on={editing} set={setEditing} label="Fix details" /><Pill s="new" /></span>
      </header>
      {editing ? (
        <form className="row edit" onSubmit={(e) => {
          const b = formBody(e);
          void act(`/applications/${a.id}`, "PATCH", { row_version: a.row_version, ...b }, "Sign-up details fixed. Approve when ready.");
        }}>
          <label className="grow">Name<input name="full_name" required maxLength={120} defaultValue={a.full_name} /></label>
          <label className="grow">Email (their sign-in)<input name="email" type="email" required defaultValue={a.email} /></label>
          <label>Phone<input name="phone" type="tel" maxLength={30} defaultValue={a.phone ?? ""} /></label>
          <RoleSelect value={a.role} />
          <label className="grow">Company<input name="company" required maxLength={120} list="rewards-companies" defaultValue={a.company} /></label>
          <CompanyList o={o} />
          <button className="btn">Save</button>
        </form>
      ) : null}
      <form className="row" onSubmit={(e) => {
        e.preventDefault();
        void act("/members", "POST", pick === "new" ? { application_id: a.id, company: a.company } : { application_id: a.id, rewards_account_id: pick }, welcomeMsg("Approved."));
      }}>
        <label className="grow">Company<select value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="new">New company: {a.company}</option>
          {o.accounts.map((x: Row) => <option key={x.id} value={x.id}>{x.display_name}{x.id === match?.id ? " (same name)" : ""}</option>)}
        </select></label>
        <button className="btn">Approve</button>
        <button type="button" className="btn ghost" onClick={() => void act(`/applications/${a.id}`, "POST", { status: "declined" }, "Sign-up declined.")}>Decline</button>
      </form>
    </article>
  );
}

function JobCard({ r, o, act }: { r: Row; o: Overview; act: Act }) {
  const [mode, setMode] = useState<"approved" | "declined">("approved");
  const [editing, setEditing] = useState(false);
  const earlier = (r.matches ?? []).filter((m: any) => m.earlier);
  return (
    <article className="card">
      <header className="card-head">
        <div><h3>{r.job_name}</h3><p className="muted">{r.customer_name} · {r.member_name} ({r.account_name}) · {pathText(r)} · {r.location} · {r.quote_ref ? `quote #${r.quote_ref}` : "no quote # yet"} · {stamp(r.submitted_at)}</p></div>
        <span className="row"><EditToggle on={editing} set={setEditing} label="Fix details" /><Pill s="submitted" /></span>
      </header>
      {editing ? <JobEdit r={r} o={o} act={act} onDone={() => setEditing(false)} /> : null}
      {r.matches?.length ? (
        <div className="evidence" data-ok="no">
          <strong>Possible duplicate</strong>
          <ul>{r.matches.map((m: any, i: number) => <li key={i}>{m.earlier ? "Submitted earlier" : "Submitted later"} by {m.member_name} on {day(m.submitted_at)} · same {m.on.join(" and ")}</li>)}</ul>
        </div>
      ) : null}
      <div className="seg" role="group" aria-label="Decision">
        {([["approved", "Approve"], ["declined", "Decline"]] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)}>{l}</button>)}
      </div>
      <form className="row" onSubmit={(e) => {
        const b = formBody(e);
        void act(`/jobs/${r.id}/review`, "POST", mode === "approved"
          ? { row_version: r.row_version, decision: "approved", credit_note: b.credit_note || undefined }
          : { row_version: r.row_version, decision: "declined", note: b.note },
          mode === "approved" ? "Approved. It moves to Invoices." : "Declined. The member sees your note.");
      }}>
        {mode === "approved"
          ? (earlier.length ? <label className="grow">Someone submitted this customer first. Why does this member get credit?<input name="credit_note" required maxLength={500} /></label> : null)
          : <label className="grow">Note the member sees<input name="note" required maxLength={300} defaultValue={earlier.length ? "Another member submitted this customer first." : ""} /></label>}
        <button className={mode === "approved" ? "btn" : "btn ghost"}>{mode === "approved" ? "Approve" : "Decline"}</button>
      </form>
    </article>
  );
}

function Queue({ o, act }: Props) {
  const f = useCompanyFilter(o);
  const apps = o.applications.filter((a: Row) => a.status === "new");
  const jobs = o.jobs.filter((r: Row) => r.status === "submitted" && f.keep(r)).reverse();
  return (
    <>
      <h2>New sign-ups ({apps.length})</h2>
      {apps.length ? apps.map((a: Row) => <SignUpCard key={`${a.id}${a.row_version}`} a={a} o={o} act={act} />) : <Empty>No one waiting.</Empty>}
      <div className="toolbar"><h2 className="grow">New jobs ({jobs.length})</h2><CompanyFilter o={o} value={f.company} onChange={f.setCompany} /></div>
      <p className="note">Approve the member's credit for the job. Nothing is paid until the job is installed, the invoice is paid in full, and you reconcile it. The first member to submit a customer gets credit.</p>
      {jobs.length ? jobs.map((r: Row) => <JobCard key={`${r.id}${r.row_version}`} r={r} o={o} act={act} />) : <Empty>{f.company ? "No new jobs for this company." : "No new jobs."}</Empty>}
    </>
  );
}

// ── Invoices: approved jobs → final invoice sent (estimated reward) → paid in full (reward ready) ────

/** An approved job with its final invoice entered shows as "Final invoice sent". */
const jobStage = (r: Row) => (r.status === "approved" && r.invoice_total_cents != null ? "invoiced" : r.status);
const rewardOf = (cents: number, rate: number) => Math.floor((cents * rate + 5000) / 10000);
const toCents = (v: string) => Math.round(Number(v.replace(/[$,\s]/g, "")) * 100);
const dollars = (c: number) => (c / 100).toFixed(2);

function JobHead({ r, extra }: { r: Row; extra?: string }) {
  return (
    <header className="card-head">
      <div><h3>{r.job_name}</h3><p className="muted">{r.customer_name} · {r.member_name} ({r.account_name}) · {r.location} · approved {day(r.reviewed_at)}{r.credit_note ? ` · ${r.credit_note}` : ""}{extra ? ` · ${extra}` : ""}</p></div>
      <Pill s={jobStage(r)} />
    </header>
  );
}

/** Step 1: the final invoice went to the customer. Staff enter it; the estimated reward shows to the member. */
function InvoiceForm({ r, act, rate, onDone }: { r: Row; act: Act; rate: number; onDone?: () => void }) {
  const [amount, setAmount] = useState(r.invoice_total_cents ? dollars(Number(r.invoice_total_cents)) : "");
  const cents = toCents(amount);
  return (
    <form className="row" onSubmit={(e) => {
      const b = formBody(e);
      void act(`/jobs/${r.id}/invoice`, "POST", { row_version: r.row_version, invoice_number: b.invoice_number, invoice_total: amount }, r.invoice_total_cents ? "Invoice updated." : "Marked final invoice sent. The member sees the estimated reward.").then((ok) => { if (ok) onDone?.(); });
    }}>
      <label>Final invoice #<input name="invoice_number" required maxLength={40} defaultValue={r.invoice_number ?? r.quote_ref ?? ""} /></label>
      <label>Invoice total<input required inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <p className="reward">Estimated reward {cents > 0 ? usd(rewardOf(cents, rate)) : "–"}<small> ({pct(rate)})</small></p>
      <button className="btn">{r.invoice_total_cents ? "Save invoice" : "Mark final invoice sent"}</button>
    </form>
  );
}

function SendInvoiceCard({ r, act, rate }: { r: Row; act: Act; rate: number }) {
  return (
    <article className="card">
      <JobHead r={r} />
      <InvoiceForm r={r} act={act} rate={rate} />
    </article>
  );
}

/** Step 2: the customer paid in full. Staff confirm the final paid total; the reward is locked and the member is emailed. */
function PaidInFullCard({ r, act, rate }: { r: Row; act: Act; rate: number }) {
  const [fix, setFix] = useState(false);
  const [amount, setAmount] = useState(dollars(Number(r.invoice_total_cents)));
  const cents = toCents(amount);
  const sentTotal = Number(r.invoice_total_cents);
  return (
    <article className="card">
      <JobHead r={r} extra={`invoice #${r.invoice_number} · ${usd(sentTotal)} · estimated reward ${usd(rewardOf(sentTotal, rate))}`} />
      {fix ? (
        <div className="edit"><InvoiceForm r={r} act={act} rate={rate} onDone={() => setFix(false)} /><button type="button" className="link" onClick={() => setFix(false)}>Cancel</button></div>
      ) : (
        <form className="row" onSubmit={(e) => {
          const b = formBody(e);
          void act(`/jobs/${r.id}/reconcile`, "POST", { row_version: r.row_version, invoice_number: r.invoice_number, invoice_total: amount, note: b.note || undefined, verified_paid: b.verified_paid === "on" }, "Reward ready. The member can request their payout.");
        }}>
          <label>Final paid total<input required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <p className="reward">Reward {cents > 0 ? usd(rewardOf(cents, rate)) : "–"}</p>
          <label className="grow">Note (optional)<input name="note" maxLength={500} placeholder={cents !== sentTotal ? "Why the paid total changed" : "e.g. change order added a backsplash"} /></label>
          <label className="check"><input type="checkbox" name="verified_paid" required />Installed and paid in full</label>
          <button className="btn">Reward ready</button>
          <button type="button" className="link" onClick={() => setFix(true)}>Fix invoice</button>
        </form>
      )}
    </article>
  );
}

function Invoices({ o, act }: Props) {
  const f = useCompanyFilter(o);
  const approved = o.jobs.filter((r: Row) => r.status === "approved" && f.keep(r)).reverse();
  const toSend = approved.filter((r: Row) => jobStage(r) === "approved");
  const waiting = approved.filter((r: Row) => jobStage(r) === "invoiced");
  return (
    <>
      <div className="toolbar"><CompanyFilter o={o} value={f.company} onChange={f.setCompany} /></div>
      <h2>Send final invoice ({toSend.length})</h2>
      <p className="note">When the final invoice goes to the customer, enter its number and total. The member sees "Final invoice sent" and an estimated reward of {pct(o.rate_bps)}.</p>
      {toSend.length ? toSend.map((r: Row) => <SendInvoiceCard key={`${r.id}${r.row_version}`} r={r} act={act} rate={o.rate_bps} />) : <Empty>{f.company ? "No approved jobs waiting on an invoice for this company." : "No approved jobs waiting on an invoice."}</Empty>}
      <h2>Waiting on payment ({waiting.length})</h2>
      <p className="note">Once the job is installed and the invoice is paid in full, confirm the final paid total. The reward is {pct(o.rate_bps)} of it, and the member gets a "Reward ready" email.</p>
      {waiting.length ? waiting.map((r: Row) => <PaidInFullCard key={`${r.id}${r.row_version}`} r={r} act={act} rate={o.rate_bps} />) : <Empty>{f.company ? "No invoices waiting on payment for this company." : "No invoices waiting on payment."}</Empty>}
    </>
  );
}

// ── Payouts: finance sends requested rewards through the payout provider ─────────

function Countdown({ due, now }: { due: string; now: string }) {
  const h = Math.round((Date.parse(due) - Date.parse(now)) / 3_600_000);
  return <span className={h < 0 ? "late" : h < 12 ? "soon" : "ok"}>{h < 0 ? `${-h} h late` : `${h} h left`}</span>;
}

function Payouts({ o, act }: Props) {
  const f = useCompanyFilter(o);
  const mine = o.payouts.filter(f.keep);
  const waitCol = useCompanyColumn(o);
  const sentCol = useCompanyColumn(o);
  const requested = mine.filter((p: Row) => p.status === "queued" || p.status === "sending");
  const waiting = mine.filter((p: Row) => p.status === "available");
  const sent = mine.filter((p: Row) => p.status === "sent").sort((a: Row, b: Row) => String(b.sent_at).localeCompare(String(a.sent_at)));
  return (
    <>
      <div className="toolbar"><CompanyFilter o={o} value={f.company} onChange={f.setCompany} /></div>
      <p className="note">Members request a payout whenever they like. Send each request within {o.settings.payout_sla_hours} hours. Bank and tax details stay with the payout partner, never ESF.{o.payouts_connected ? "" : " Payouts aren't connected yet, so nothing can be sent."}</p>
      {o.payouts_connected && o.payouts_environment ? (
        <p className={o.payouts_environment === "sandbox" ? "demo" : "note"}>
          Paid through {o.payouts_provider ?? "the payout partner"}{o.payouts_environment === "sandbox" ? " in TEST mode: no real money moves" : ""}. Send pays the member's bank by next-day ACH.
          {o.payouts_balance_cents != null ? ` Payout balance: ${usd(o.payouts_balance_cents)}.` : ""}
        </p>
      ) : null}
      <h2>Requested</h2>
      {requested.length ? requested.map((p: Row) => (
        <article className="card" key={`${p.id}${p.row_version}`}>
          <header className="card-head">
            <div><h3>{p.member_name} · {usd(p.amount_cents)}</h3><p className="muted">{[waitCol.name(p), p.job_name].filter(Boolean).join(" · ")} · invoice {p.invoice_number} · requested {stamp(p.requested_at)}</p></div>
            <span className="amount">{p.due_by ? <Countdown due={p.due_by} now={o.now} /> : null} <Pill s={p.status} /></span>
          </header>
          {p.last_error ? <p className="error">Last try failed: {p.last_error}</p> : null}
          {!p.payout_ready ? <p className="muted">This member hasn't finished payout setup.</p> : null}
          <div className="row">
            <button className="btn" disabled={!o.payouts_connected || !p.payout_ready} onClick={() => void act(`/payouts/${p.id}/send`, "POST", { row_version: p.row_version }, "Sent.")}>Send {usd(p.amount_cents)}</button>
          </div>
        </article>
      )) : <Empty>No payout requests right now.</Empty>}
      <h2>Ready, not requested yet</h2>
      {waiting.length ? <div className="table"><table><thead><tr><th>Member</th>{waitCol.th}<th>Job</th><th>Invoice</th><th className="num">Amount</th><th>Payout setup</th></tr></thead><tbody>{waitCol.sort(waiting).map((p: Row) => <tr key={p.id}><td>{p.member_name}</td>{waitCol.td(p)}<td>{p.job_name}</td><td>{p.invoice_number}</td><td className="num">{usd(p.amount_cents)}</td><td><Pill s={p.payout_ready ? "ready" : "not_started"} /></td></tr>)}</tbody></table></div> : <Empty>Nothing waiting on a request.</Empty>}
      <h2>Paid</h2>
      {sent.length ? <div className="table"><table><thead><tr><th>Sent</th><th>Member</th>{sentCol.th}<th>Job</th><th className="num">Amount</th><th>Payout reference</th></tr></thead><tbody>{sentCol.sort(sent).map((p: Row) => <tr key={p.id}><td>{stamp(p.sent_at)}</td><td>{p.member_name}</td>{sentCol.td(p)}<td>{p.job_name}</td><td className="num">{usd(p.amount_cents)}</td><td className="mono">{p.provider_ref}</td></tr>)}</tbody></table></div> : <Empty>Nothing sent yet.</Empty>}
    </>
  );
}

// ── Members, with the analytics download ─────────────────────────────────────

const CLOSED_JOB = ["declined", "withdrawn"];
type Sums = { open: number; ready: number; paidYear: number; paid: number; total: number; last: string | null };
function sumsFor(o: Overview, memberId: string): Sums {
  const jobs = o.jobs.filter((r: Row) => r.member_id === memberId);
  const pays = o.payouts.filter((p: Row) => p.member_id === memberId);
  const year = o.today.slice(0, 4);
  const sentJobs = new Set(pays.filter((p: Row) => p.status === "sent").map((p: Row) => p.job_id));
  const sum = (rows: Row[]) => rows.reduce((a: number, p: Row) => a + Number(p.amount_cents), 0);
  const dates = [...jobs.flatMap((r: Row) => [r.submitted_at, r.reviewed_at, r.reconciled_at]), ...pays.flatMap((p: Row) => [p.requested_at, p.sent_at])].filter(Boolean).map(String).sort();
  return {
    open: jobs.filter((r: Row) => !sentJobs.has(r.id) && !CLOSED_JOB.includes(r.status)).length,
    ready: sum(pays.filter((p: Row) => p.status !== "sent")),
    paidYear: sum(pays.filter((p: Row) => p.status === "sent" && String(p.sent_at).startsWith(year))),
    paid: sum(pays.filter((p: Row) => p.status === "sent")),
    total: jobs.length,
    last: dates.at(-1) ?? null,
  };
}

/** Every job, one row each, for spreadsheets and analytics. Built in the browser; nothing is sent anywhere. */
function downloadCsv(o: Overview) {
  const members = new Map(o.members.map((m: Row) => [m.id, m]));
  const payFor = new Map(o.payouts.map((p: Row) => [p.job_id, p]));
  const dollars = (c: unknown) => (c == null ? "" : (Number(c) / 100).toFixed(2));
  const date = (iso: unknown) => (iso ? new Date(String(iso)).toLocaleDateString("en-CA") : ""); // YYYY-MM-DD, local time
  const head = ["submitted", "job", "customer", "member", "member_email", "role", "company", "location", "sale_or_referral", "quote_ref", "status", "approved_on", "invoice", "invoice_total", "reward", "payout_status", "requested", "paid_on", "decline_note"];
  const rows = [...o.jobs].reverse().map((r: Row) => {
    const m = members.get(r.member_id);
    const p = payFor.get(r.id);
    return [date(r.submitted_at), r.job_name, r.customer_name, m?.full_name, m?.email, m?.role, r.account_name, r.location, r.path, r.quote_ref, LABELS[r.status] ?? r.status, r.status === "declined" ? "" : date(r.reviewed_at), r.invoice_number, dollars(r.invoice_total_cents), dollars(p?.amount_cents), p ? LABELS[p.status] : "", date(p?.requested_at), date(p?.sent_at), r.decline_note];
  });
  const cell = (v: unknown) => {
    const s = String(v ?? "");
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; // keep spreadsheet formulas from running
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const csv = [head, ...rows].map((row) => row.map(cell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `esf-rewards-jobs-${o.today}.csv` });
  a.click();
  URL.revokeObjectURL(url);
}

function MemberDetail({ o, act, m, onBack }: Props & { m: Row; onBack: () => void }) {
  const s = sumsFor(o, m.id);
  const jobs = o.jobs.filter((r: Row) => r.member_id === m.id);
  const payFor = new Map(o.payouts.filter((p: Row) => p.member_id === m.id).map((p: Row) => [p.job_id, p]));
  const [editing, setEditing] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const editJob = jobs.find((r: Row) => r.id === jobId);
  return (
    <>
      <button type="button" className="back" onClick={onBack}>← All members</button>
      <article className="card profile">
        <header className="card-head">
          <div><h2 className="display">{m.full_name}</h2><p className="muted">{[m.role, m.account_name, m.email, m.phone].filter(Boolean).join(" · ")}</p></div>
          <span className="row"><Pill s={m.status} /><Pill s={m.payout_status ?? "not_started"} /></span>
        </header>
        <dl className="kpis">
          <div><dt>Open jobs</dt><dd>{s.open}</dd></div>
          <div><dt>Ready / requested</dt><dd>{money(s.ready)}</dd></div>
          <div><dt>Paid this year</dt><dd>{money(s.paidYear)}</dd></div>
          <div><dt>Paid all time</dt><dd>{money(s.paid)}</dd></div>
        </dl>
        <p className="muted">Joined {day(m.created_at)} · terms {m.terms_accepted_at ? `accepted ${day(m.terms_accepted_at)}` : "not accepted"}</p>
        {editing ? (
          <form className="row edit" onSubmit={(e) => {
            const b = formBody(e);
            void act(`/members/${m.id}`, "PATCH", { row_version: m.row_version, ...b }, "Member details saved.").then((k) => { if (k) setEditing(false); });
          }}>
            <label className="grow">Name<input name="full_name" required maxLength={120} defaultValue={m.full_name} /></label>
            <label>Phone<input name="phone" type="tel" maxLength={30} defaultValue={m.phone ?? ""} /></label>
            <RoleSelect value={m.role} />
            <label className="grow">Company<input name="company" required maxLength={120} list="rewards-companies" defaultValue={m.account_name ?? ""} /></label>
            <CompanyList o={o} />
            <button className="btn">Save</button>
            <p className="muted small grow">Pick a company from the list to move them (their jobs move too), or type a new name. Their email is their sign-in, so it can't be changed here.</p>
          </form>
        ) : null}
        <div className="row">
          <EditToggle on={editing} set={setEditing} label="Edit details" />
          {m.status === "suspended" ? <button type="button" className="btn ghost" onClick={() => void act(`/members/${m.id}`, "PATCH", { status: "restore", row_version: m.row_version }, "Restored.")}>Restore</button> : m.status !== "closed" ? <button type="button" className="btn ghost" onClick={() => void act(`/members/${m.id}`, "PATCH", { status: "suspended", row_version: m.row_version }, "Suspended.")}>Suspend</button> : null}
        </div>
      </article>
      <h2>Jobs ({jobs.length})</h2>
      {editJob ? <article className="card"><header className="card-head"><h3>Fix job details</h3><EditToggle on set={() => setJobId(null)} /></header><JobEdit key={`${editJob.id}${editJob.row_version}`} r={editJob} o={o} act={act} onDone={() => setJobId(null)} /></article> : null}
      {jobs.length ? <div className="table"><table><thead><tr><th>Submitted</th><th>Job</th><th>Location</th><th>Invoice</th><th className="num">Total</th><th className="num">Reward</th><th>Status</th><th></th></tr></thead>
        <tbody>{jobs.map((r: Row) => { const p = payFor.get(r.id); return <tr key={r.id}><td>{day(r.submitted_at)}</td><td><strong>{r.job_name}</strong><div className="muted small">{r.customer_name} · {pathText(r)}</div></td><td>{r.location}</td><td>{r.invoice_number ?? r.quote_ref ?? "–"}</td><td className="num">{money(Number(r.invoice_total_cents ?? 0))}</td><td className="num">{p ? usd(p.amount_cents) : "–"}</td><td><Pill s={p?.status ?? jobStage(r)} /></td><td><button type="button" className="link" onClick={() => setJobId(r.id)}>Edit</button></td></tr>; })}</tbody></table></div> : <Empty>No jobs yet.</Empty>}
    </>
  );
}

/** Fix company names. Fixing a name to one that already exists moves everyone (and their jobs) into that company. */
function Companies({ o, act }: Props) {
  const count = (id: string) => o.members.filter((m: Row) => m.rewards_account_id === id).length;
  return (
    <article className="card">
      <header className="card-head"><div><h3>Companies</h3><p className="muted">Fix a misspelled name. If you type a company that already exists, everyone moves into it.</p></div></header>
      {o.accounts.map((a: Row) => (
        <form key={`${a.id}${a.row_version}`} className="row edit" onSubmit={(e) => {
          const name = String(formBody(e).display_name ?? "").trim();
          const into = o.accounts.find((x: Row) => x.id !== a.id && x.name_norm === normName(name));
          if (into && !window.confirm(`${into.display_name} is already a company. Move ${a.display_name}'s ${count(a.id)} member(s) and their jobs into ${into.display_name}?`)) return;
          void act(`/accounts/${a.id}`, "PATCH", { row_version: a.row_version, display_name: name, merge: Boolean(into) }, into ? `Moved everyone into ${into.display_name}.` : "Company name saved.");
        }}>
          <label className="grow">{count(a.id)} member{count(a.id) === 1 ? "" : "s"}<input name="display_name" required maxLength={120} defaultValue={a.display_name} aria-label={`Name for ${a.display_name}`} /></label>
          <button className="btn ghost">Save</button>
        </form>
      ))}
    </article>
  );
}

function Members({ o, act }: Props) {
  const [q, setQ] = useState("");
  const { company, setCompany } = useCompanyFilter(o);
  const [sort, setSort] = useState<"last" | "company" | "company_desc">("last");
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [companies, setCompanies] = useState(false);
  const open = o.members.find((m: Row) => m.id === openId);
  if (open) return <MemberDetail o={o} act={act} m={open} onBack={() => setOpenId(null)} />;
  const needle = q.trim().toLowerCase();
  const rows = o.members
    .filter((m: Row) => !company || m.rewards_account_id === company)
    .filter((m: Row) => !needle || [m.full_name, m.email, m.account_name, m.role].some((v) => String(v ?? "").toLowerCase().includes(needle)))
    .map((m: Row) => ({ m, s: sumsFor(o, m.id) }))
    .sort((a, b) => {
      const byLast = String(b.s.last ?? "").localeCompare(String(a.s.last ?? ""));
      if (sort === "last") return byLast;
      const byCompany = String(a.m.account_name ?? "").localeCompare(String(b.m.account_name ?? ""));
      return (sort === "company" ? byCompany : -byCompany) || String(a.m.full_name).localeCompare(String(b.m.full_name));
    });
  const arrow = (on: boolean, up = true) => (on ? (up ? " ▲" : " ▼") : "");
  return (
    <>
      <div className="toolbar">
        <input type="search" placeholder="Search name, company, email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search members" />
        <CompanyFilter o={o} value={company} onChange={setCompany} count={(id) => o.members.filter((m: Row) => m.rewards_account_id === id).length} />
        <button type="button" className="btn ghost" onClick={() => downloadCsv(o)}>Download CSV</button>
        <button type="button" className="btn ghost" onClick={() => setCompanies(!companies)}>{companies ? "Done" : "Companies"}</button>
        <button type="button" className="btn ghost" onClick={() => setAdding(!adding)}>{adding ? "Cancel" : "+ New member"}</button>
      </div>
      {companies ? <Companies o={o} act={act} /> : null}
      {adding ? (
        <form className="card row" onSubmit={(e) => { const f = e.currentTarget; void act("/members", "POST", formBody(e), welcomeMsg("Member added.")).then((k) => { if (k) { f.reset(); setAdding(false); } }); }}>
          <label>Name<input name="full_name" required maxLength={120} /></label>
          <label>Email<input name="email" type="email" required /></label>
          <label>Phone<input name="phone" type="tel" maxLength={30} /></label>
          <label>Role<select name="role" defaultValue="Designer">{["Designer", "Homebuilder", "Contractor", "Other"].map((r) => <option key={r}>{r}</option>)}</select></label>
          <label>Company<input name="company" required maxLength={120} list="rewards-companies" /></label>
          <CompanyList o={o} />
          <button className="btn">Add</button>
        </form>
      ) : null}
      {rows.length ? (
        <div className="table crm"><table>
          <thead><tr><th>Member</th><th aria-sort={sort === "company" ? "ascending" : sort === "company_desc" ? "descending" : "none"}><button type="button" className="th-sort" onClick={() => setSort(sort === "company" ? "company_desc" : "company")}>Company{arrow(sort !== "last", sort === "company")}</button></th><th>Status</th><th className="num">Open jobs</th><th className="num">Ready / requested</th><th className="num">Paid this year</th><th className="num">Paid all time</th><th aria-sort={sort === "last" ? "descending" : "none"}><button type="button" className="th-sort" onClick={() => setSort("last")}>Last activity{arrow(sort === "last", false)}</button></th></tr></thead>
          <tbody>{rows.map(({ m, s }) => (
            <tr key={m.id} tabIndex={0} onClick={() => setOpenId(m.id)} onKeyDown={(e) => { if (e.key === "Enter") setOpenId(m.id); }}>
              <td><strong>{m.full_name}</strong>{m.role ? <div className="muted small">{m.role}</div> : null}</td>
              <td>{m.account_name ?? "–"}</td>
              <td><Pill s={m.status} />{m.payout_status !== "ready" ? <div className="muted small">Payouts not set up</div> : null}</td>
              <td className="num">{s.open}</td>
              <td className="num strong">{money(s.ready)}</td>
              <td className="num">{money(s.paidYear)}</td>
              <td className="num">{money(s.paid)}</td>
              <td>{s.last ? day(s.last) : "–"}</td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <Empty>{q || company ? "No members match." : "No members yet."}</Empty>}
      <p className="muted small">Click a member to see every job. Download CSV gives one row per job (member, company, status, invoice, reward, payout dates) for spreadsheets. Members set up their own payouts with ESF's payout partner; ESF never sees bank or tax details.</p>
    </>
  );
}

// ── Settings: banners, locations, payout target, terms, program on/off ──────

function Settings({ o, act }: Props) {
  const p = o.program;
  const st = o.settings;
  const [banners, setBanners] = useState<BannerDraft[]>(st.banners.map((b) => ({ headline: b.headline, body: b.body ?? "", sponsor: b.sponsor ?? "", ad: Boolean(b.sponsor), active: b.active !== false })));
  const status = (s: string, ok: string) => () => void act("/program/status", "POST", { status: s }, ok);
  return (
    <form className="card form" key={p?.row_version} onSubmit={(e) => {
      const b = formBody(e);
      void act("/settings", "PUT", {
        name: b.name,
        payout_sla_hours: Number(b.payout_sla_hours),
        locations: b.locations.split("\n"),
        banners: banners.filter((x) => x.headline.trim()).map((x) => ({ headline: x.headline, body: x.body, sponsor: x.ad ? x.sponsor : "", active: x.active })),
        terms_version: b.terms_version,
        terms_text: b.terms_text,
        row_version: p?.row_version,
      }, "Settings saved.");
    }}>
      <header className="card-head">
        <h3>Program</h3>
        {p ? <span><Pill s={p.status} /> {p.status === "active" ? <button type="button" className="btn ghost" onClick={status("paused", "Program paused.")}>Pause</button> : <button type="button" className="btn ghost" onClick={status("active", "Program on.")}>{p.status === "draft" ? "Turn on" : "Resume"}</button>}</span> : null}
      </header>
      <p className="muted">Reward: {pct(o.rate_bps)} of the final paid invoice. Fixed for now.</p>
      <div className="row">
        <label className="grow">Name<input name="name" required defaultValue={p?.name ?? "ESF Rewards"} /></label>
        <label>Payout target (hours)<input name="payout_sla_hours" type="number" min={1} max={720} required defaultValue={st.payout_sla_hours} /></label>
      </div>
      <label>ESF locations, one per line<textarea name="locations" rows={4} required defaultValue={st.locations.join("\n")} /></label>
      <BannerEditor banners={banners} setBanners={setBanners} />
      <h3>Terms</h3>
      <p className="muted">Members accept these when they sign up. Changing the text needs a new version.</p>
      <label>Terms version<input name="terms_version" required defaultValue={p?.terms_version ?? "draft-1"} /></label>
      <label>Terms<textarea name="terms_text" required rows={9} defaultValue={p?.terms_text ?? ""} /></label>
      <div className="row"><button className="btn">Save settings</button></div>
    </form>
  );
}

// ── Banners: what members see at the top of their rewards page ───────────────

type BannerDraft = { headline: string; body: string; sponsor: string; ad: boolean; active: boolean };
const MAX_BANNERS = 8;

function BannerEditor({ banners, setBanners }: { banners: BannerDraft[]; setBanners: (f: (b: BannerDraft[]) => BannerDraft[]) => void }) {
  const set = (i: number, patch: Partial<BannerDraft>) => setBanners((bs) => bs.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const move = (i: number, d: -1 | 1) => setBanners((bs) => { const n = [...bs]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n; });
  const add = (ad: boolean) => setBanners((bs) => [...bs, { headline: "", body: "", sponsor: "", ad, active: true }]);
  const live = banners.filter((b) => b.active && b.headline.trim()).length;
  return (
    <section className="banners" aria-labelledby="banners-h">
      <div>
        <h3 id="banners-h">Banners</h3>
        <p className="muted">A card at the top of every member's rewards page. Use it for ESF news or a paid vendor ad. {live > 1 ? `${live} banners are on, so members see them take turns every 6 seconds.` : live === 1 ? "1 banner is on." : "No banners are on, so members don't see one."} Click Save settings when you're done.</p>
      </div>
      {banners.map((b, i) => (
        <article className="banner-edit" key={i} data-off={!b.active}>
          <div className="banner-fields">
            <div className="banner-top">
              <div className="seg" role="group" aria-label="Kind of banner">
                <button type="button" aria-pressed={!b.ad} onClick={() => set(i, { ad: false })}>ESF announcement</button>
                <button type="button" aria-pressed={b.ad} onClick={() => set(i, { ad: true })}>Sponsored ad</button>
              </div>
              <label className="check"><input type="checkbox" checked={b.active} onChange={(e) => set(i, { active: e.target.checked })} />Show to members</label>
            </div>
            {b.ad ? <label>Who's paying for it<input value={b.sponsor} maxLength={80} required placeholder="e.g. Kohler" onChange={(e) => set(i, { sponsor: e.target.value })} /></label> : null}
            <label><span className="lab">Headline<Count v={b.headline} max={80} /></span><input value={b.headline} maxLength={80} placeholder={b.ad ? "e.g. 10% off Kohler sinks this month" : "e.g. Lisbon showroom open Saturdays"} onChange={(e) => set(i, { headline: e.target.value })} /></label>
            <label><span className="lab">One more line (optional)<Count v={b.body} max={160} /></span><input value={b.body} maxLength={160} placeholder="A short detail members should know" onChange={(e) => set(i, { body: e.target.value })} /></label>
            <div className="row">
              <button type="button" className="link" disabled={i === 0} onClick={() => move(i, -1)}>Move up</button>
              <button type="button" className="link" disabled={i === banners.length - 1} onClick={() => move(i, 1)}>Move down</button>
              <button type="button" className="link danger" onClick={() => setBanners((bs) => bs.filter((_, j) => j !== i))}>Delete</button>
            </div>
          </div>
          <figure className="banner-preview" aria-label="What members see">
            <figcaption>What members see{b.active ? "" : " (hidden)"}</figcaption>
            <div className="banner-card" data-sponsored={b.ad}>
              <span className="banner-tag">{b.ad ? `Sponsored · ${b.sponsor.trim() || "Sponsor name"}` : "ESF announcement"}</span>
              <strong>{b.headline.trim() || "Your headline"}</strong>
              {b.body.trim() ? <span>{b.body}</span> : null}
            </div>
          </figure>
        </article>
      ))}
      {banners.length < MAX_BANNERS ? (
        <div className="row">
          <button type="button" className="btn ghost" onClick={() => add(false)}>+ ESF announcement</button>
          <button type="button" className="btn ghost" onClick={() => add(true)}>+ Sponsored ad</button>
        </div>
      ) : <p className="muted small">That's the most banners ({MAX_BANNERS}).</p>}
    </section>
  );
}

const Count = ({ v, max }: { v: string; max: number }) => <span className="count" aria-hidden>{v.length}/{max}</span>;

const VIEWS: Record<Tab, (p: Props) => ReactNode> = { Queue, Invoices, Payouts, Members, Settings };

export function RewardsAdminApp() {
  const [token, setToken] = useState<string | null>(DEMO_TOKEN);
  const [email, setEmail] = useState("");
  const [metaName, setMetaName] = useState("");
  const [me, setMe] = useState<StaffMe | null>(null);
  const [o, setO] = useState<Overview | null>(null);
  const [tab, setTab] = useState<Tab>("Queue");
  const [msg, setMsg] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (!supabase) return;
    const apply = (s: any) => {
      setToken(s?.access_token ?? null);
      setEmail(s?.user?.email ?? "");
      setMetaName(String(s?.user?.user_metadata?.full_name ?? s?.user?.user_metadata?.name ?? "").trim());
    };
    void supabase.auth.getSession().then(({ data }) => apply(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => apply(s));
    return () => data.subscription.unsubscribe();
  }, []);
  useEffect(() => {
    if (!token) return setO(null);
    api(token, "/overview").then(setO, (e) => setMsg({ kind: "error", text: e.message }));
  }, [token]);
  useEffect(() => {
    if (!token || DEMO_TOKEN) return setMe(null);
    staffMe(token).then(setMe, () => setMe(null));
  }, [token]);

  // Keep the Queue current: re-fetch on every tab switch, when the window comes back into view, and every minute while it's open.
  // A refresh never clears a form someone is typing in (forms are keyed by row id + version).
  const refresh = () => {
    if (!token) return;
    api(token, "/overview").then(setO, () => {});
  };
  useEffect(() => {
    if (!token) return;
    const onShow = () => { if (document.visibilityState === "visible") refresh(); };
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") refresh(); }, REFRESH_MS);
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", onShow); window.removeEventListener("focus", onShow); };
  }, [token]);

  const act: Act = async (path, method, body, ok) => {
    setMsg(null);
    try {
      const res = await api(token!, path, method, body);
      setO(res);
      if (ok) setMsg({ kind: "ok", text: typeof ok === "function" ? ok(res) : ok });
      return true;
    } catch (e) {
      setMsg({ kind: "error", text: (e as Error).message });
      return false;
    }
  };
  const View = VIEWS[tab];
  const displayName = me?.full_name?.trim() || metaName || nameFromEmail(email) || "Staff";
  const roleTitle = String(me?.job_title || me?.department || me?.role || "").replace(/_/g, " ").trim();
  const chipSubtitle = roleTitle || (email && email.toLowerCase() !== displayName.toLowerCase() ? email : "");
  const menuItems: EliteosTopbarMenuItem[] = [
    { label: "Open Home", meta: "eliteOS launcher", href: homeUrl(), icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><path d="M3 11.5L12 4l9 7.5" /><path d="M5 10v10h14V10" /></svg> },
    { label: "Refresh", meta: "Check for new sign-ups and jobs", onClick: refresh, icon: <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 4v5h-5" /></svg> },
  ];
  const badge: Partial<Record<Tab, number>> = {
    Queue: (o?.applications.filter((a) => a.status === "new").length ?? 0) + (o?.jobs.filter((r) => r.status === "submitted").length ?? 0),
    Invoices: o?.jobs.filter((r) => r.status === "approved").length ?? 0,
    Payouts: o?.payouts.filter((p) => p.status === "queued" || p.status === "sending").length ?? 0,
  };
  return (
    <>
      <EliteosTopbar
        appName="ESF Rewards"
        organizationName={me?.organization_name || "Elite Stone Fabrication"}
        logoSrc={ESF_LOGO_URL}
        homeHref={homeUrl()}
        {...(token
          ? {
              userName: DEMO_TOKEN ? "Demo staff" : displayName,
              userEmail: email || undefined,
              userSubtitle: DEMO_TOKEN ? "Local demo data" : chipSubtitle,
              initials: DEMO_TOKEN ? "DS" : initialsFor(displayName, email),
              menuItems,
              onSignOut: supabase ? () => void supabase!.auth.signOut() : undefined,
            }
          : {})}
      />
      <main className="shell">
        {!token ? <p className="note">Sign in from eliteOS Home to continue. Admin access required.</p> : (
          <>
            {DEMO_TOKEN ? <p className="demo">{import.meta.env.VITE_DEMO_STANDALONE === "1" ? "Demo. Made-up people and jobs, saved only on this device. Tap Reset to start over." : "Local demo. Fictional people and jobs. Restarting the demo server resets it."}</p> : null}
            <nav className="tabs" aria-label="Rewards">{TABS.map((t) => <button key={t} type="button" aria-current={tab === t ? "page" : undefined} onClick={() => { setTab(t); setMsg(null); refresh(); }}>{t}{badge[t] ? ` (${badge[t]})` : ""}</button>)}</nav>
            {msg ? <p className={msg.kind === "ok" ? "success" : "error"} role={msg.kind === "ok" ? "status" : "alert"}>{msg.text}</p> : null}
            {o ? <section className="view"><View o={o} act={act} /></section> : msg ? null : <p role="status">Loading…</p>}
          </>
        )}
      </main>
    </>
  );
}
