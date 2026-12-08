import { useState, type FormEvent } from "react";
import { day, rateText, usd, when, type Job, type PortalHome, type Stage } from "../lib/api";
import { Banner } from "./Banner";
import { Enrollment } from "./Enrollment";
import { InstallHint } from "./InstallHint";
import { PortalPage } from "./PortalPage";

type Run = (path: string, method: string, body?: unknown) => Promise<void>;

export const STAGE_LABEL: Record<Stage, string> = {
  submitted: "Job submitted", approved: "Job approved", invoiced: "Final invoice sent", ready: "Reward ready", on_the_way: "Payout requested", paid: "Reward paid", declined: "Declined", withdrawn: "Withdrawn",
};

const STEPS = ["Job submitted", "Job approved", "Final invoice sent", "Reward ready", "Reward paid"];
/** How many steps are complete for each stage (the next one is the current step). */
const DONE_COUNT: Partial<Record<Stage, number>> = { submitted: 1, approved: 2, invoiced: 3, ready: 4, on_the_way: 4, paid: 5 };
const CLOSED: Stage[] = ["paid", "declined", "withdrawn"];

/** Every job ESF has paid for, newest first, as a simple list with totals. */
function PaidList({ jobs }: { jobs: Job[] }) {
  if (!jobs.length) return <p className="rw-empty">Jobs ESF has paid you for show up here.</p>;
  const reward = jobs.reduce((t, j) => t + (j.reward_cents ?? 0), 0);
  const invoiced = jobs.reduce((t, j) => t + (j.invoice_total_cents ?? 0), 0);
  return (
    <div className="rw-paid" role="table" aria-label="Paid jobs">
      <div className="rw-paid-row rw-paid-headrow" role="row">
        <span role="columnheader">Paid</span><span role="columnheader">Job</span><span role="columnheader" className="num">Final invoice</span><span role="columnheader" className="num">Reward</span>
      </div>
      {jobs.map((j) => (
        <div className="rw-paid-row" role="row" key={j.id}>
          <span role="cell" className="rw-paid-date">{j.paid_at ? day(j.paid_at) : "–"}</span>
          <span role="cell" className="rw-paid-job"><strong>{j.job_name}</strong><small>{j.customer_name} · {j.location}{j.quote_ref ? ` · #${j.quote_ref}` : ""}</small></span>
          <span role="cell" className="num rw-paid-inv">{j.invoice_total_cents != null ? usd(j.invoice_total_cents) : "–"}</span>
          <span role="cell" className="num rw-paid-amt">{j.reward_cents != null ? usd(j.reward_cents) : "–"}</span>
        </div>
      ))}
      <div className="rw-paid-row rw-paid-total" role="row">
        <span role="cell">{jobs.length} {jobs.length === 1 ? "job" : "jobs"}</span><span role="cell" /><span role="cell" className="num rw-paid-inv">{usd(invoiced)}</span><span role="cell" className="num rw-paid-amt">{usd(reward)}</span>
      </div>
    </div>
  );
}

function nextStep(j: Job): string | null {
  switch (j.stage) {
    case "submitted": return j.quote_ref ? "ESF is reviewing it." : "ESF is reviewing it. Add the ESF quote # when you have it.";
    case "approved": return "Approved. Next, ESF sends the final invoice.";
    case "invoiced": return `Final invoice sent${j.invoice_total_cents ? ` (${usd(j.invoice_total_cents)})` : ""}. Your reward is ready once it's paid in full.`;
    case "ready": return `Invoice paid in full${j.invoice_total_cents ? ` (${usd(j.invoice_total_cents)})` : ""}. Request your payout above.`;
    case "on_the_way": return j.payout_note ?? (j.payout_due_by ? `Payout requested. Arrives by ${when(j.payout_due_by)}.` : "Payout requested.");
    case "paid": return j.paid_at ? `Paid ${day(j.paid_at)}.` : "Paid.";
    case "declined": return j.message ?? "ESF declined this job.";
    default: return null;
  }
}

function Tracker({ stage }: { stage: Stage }) {
  const done = DONE_COUNT[stage];
  if (done == null) return null;
  return (
    <ol className="rw-track" aria-label="Progress">
      {STEPS.map((s, i) => (
        <li key={s} data-state={i < done ? "done" : i === done ? "now" : "todo"}><span>{s}</span></li>
      ))}
    </ol>
  );
}

/** Add or fix the ESF quote/invoice # after submitting. */
function QuoteForm({ j, run }: { j: Job; run: Run }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open) return <button type="button" className="portal-link" onClick={() => setOpen(true)}>{j.quote_ref ? "Change quote #" : "Add quote #"}</button>;
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    try {
      await run(`/jobs/${j.id}/quote`, "POST", { quote_ref: new FormData(e.currentTarget).get("quote_ref"), row_version: j.row_version });
      setOpen(false);
    } catch (x) {
      setError((x as Error).message);
    }
  }
  return (
    <form className="rw-quote" onSubmit={save}>
      <label>ESF quote or invoice #<input name="quote_ref" required maxLength={40} defaultValue={j.quote_ref ?? ""} autoFocus autoComplete="off" /></label>
      <button className="kiosk-btn kiosk-btn--primary portal-small-btn">Save</button>
      <button type="button" className="portal-link" onClick={() => setOpen(false)}>Cancel</button>
      {error ? <p className="portal-error" role="alert">{error}</p> : null}
    </form>
  );
}

export function RewardsHome({ home, run, go, onSignOut, onPayoutSetup }: { home: PortalHome; run: Run; go: (to: "home" | "submit") => void; onSignOut: () => void; onPayoutSetup: (update?: boolean) => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [requested, setRequested] = useState(false);
  const [show, setShow] = useState<"open" | "paid" | "closed">("open");
  const { totals, program } = home;
  const sla = program?.payout_sla_hours ?? 48;
  const payoutsReady = home.member.payout_status === "ready";
  const open = home.jobs.filter((j) => !CLOSED.includes(j.stage));
  const paid = home.jobs.filter((j) => j.stage === "paid").sort((a, b) => String(b.paid_at).localeCompare(String(a.paid_at)));
  const closed = home.jobs.filter((j) => CLOSED.includes(j.stage) && j.stage !== "paid");
  const list = show === "open" ? open : closed;

  async function act(fn: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const requestPayout = () => act(async () => {
    await run("/payout-request", "POST");
    setRequested(true);
  });
  const withdraw = (j: Job) => {
    if (window.confirm(`Withdraw ${j.job_name}?`)) void act(() => run(`/jobs/${j.id}/withdraw`, "POST"));
  };

  return (
    <PortalPage title="ESF Rewards" back={{ label: "Showroom", onClick: () => go("home") }} onHome={() => go("home")}>
      <div className="portal-page-head">
        <p className="portal-muted">{home.member.full_name} · {home.account.display_name}</p>
        <button type="button" className="portal-link" onClick={onSignOut}>Sign out</button>
      </div>
      <Enrollment home={home} run={run} onPayoutSetup={onPayoutSetup} />

      <div className="rw-top">
        <section className="rw-payout" aria-label="Payout">
          <span className="rw-label">Ready to pay out</span>
          <span className="rw-big">{usd(totals.ready_cents)}</span>
          {totals.ready_cents > 0 ? (
            payoutsReady ? (
              <button type="button" className="rw-payout-btn" disabled={busy} onClick={requestPayout}>{busy ? "Requesting…" : "Request payout"}</button>
            ) : (
              <span className="rw-payout-note">Set up payouts above, then request it here.</span>
            )
          ) : (
            <span className="rw-payout-note" role="status">{totals.on_the_way_cents > 0 ? `${requested ? "Requested. " : ""}${usd(totals.on_the_way_cents)} is on the way and arrives within ${sla} hours of your request.` : "Rewards show here once the invoice is paid in full."}</span>
          )}
        </section>
        <dl className="rw-stats">
          <div><dt>On the way</dt><dd>{usd(totals.on_the_way_cents)}</dd></div>
          <div><dt>Paid this year</dt><dd>{usd(totals.paid_year_cents)}</dd></div>
          <div><dt>Open jobs</dt><dd>{open.length}</dd></div>
          <div><dt>Paid all time</dt><dd>{usd(totals.paid_cents)}</dd></div>
        </dl>
      </div>
      {payoutsReady && home.member.payout_method ? (
        <p className="rw-method">
          <span>Paid to: <strong>{home.member.payout_method}</strong></span>
          <button type="button" className="portal-link" disabled={busy} onClick={() => act(() => onPayoutSetup(true))}>Change bank account</button>
        </p>
      ) : null}

      <button type="button" className="portal-action portal-action--primary" disabled={!home.can_submit} onClick={() => go("submit")}>
        <strong>Submit a job</strong>
        <span>{home.can_submit ? `Earn ${rateText(program?.rate_bps)} of the final paid invoice.` : "Available once you've accepted the program terms."}</span>
      </button>
      {error ? <p className="portal-error" role="alert">{error}</p> : null}

      <section className="rw-jobs">
        <div className="rw-jobs-head">
          <h2>My jobs</h2>
          <div className="portal-seg" role="group" aria-label="Show">
            <button type="button" aria-pressed={show === "open"} onClick={() => setShow("open")}>Open ({open.length})</button>
            <button type="button" aria-pressed={show === "paid"} onClick={() => setShow("paid")}>Paid ({paid.length})</button>
            {closed.length ? <button type="button" aria-pressed={show === "closed"} onClick={() => setShow("closed")}>Closed ({closed.length})</button> : null}
          </div>
        </div>
        {show === "paid" ? <PaidList jobs={paid} /> : list.length === 0 ? <p className="rw-empty">{show === "open" ? "Jobs you submit show up here." : "Declined and withdrawn jobs show up here."}</p> : (
          <ul className="rw-cards">
            {list.map((j) => {
              const note = nextStep(j);
              const editable = j.stage === "submitted" || j.stage === "approved";
              return (
                <li key={j.id} className="rw-card" data-stage={j.stage}>
                  <div className="rw-card-head">
                    <div>
                      <strong>{j.job_name}</strong>
                      <span className="portal-muted">{j.customer_name} · {j.location} · {j.path === "sale" ? "Sale" : "Referral"}{j.quote_ref ? ` · #${j.quote_ref}` : ""}</span>
                    </div>
                    <div className="rw-card-amount">
                      <span>{j.reward_cents ? usd(j.reward_cents) : j.estimated_reward_cents ? usd(j.estimated_reward_cents) : "–"}</span>
                      <small>{j.reward_cents ? "your reward" : j.estimated_reward_cents ? "estimated reward" : `${rateText(program?.rate_bps)} once paid`}</small>
                    </div>
                  </div>
                  <Tracker stage={j.stage} />
                  <div className="rw-card-foot">
                    <span className="portal-pill" data-status={j.stage}>{STAGE_LABEL[j.stage]}</span>
                    {note ? <span className={j.stage === "declined" ? "portal-message" : "portal-muted"}>{note}</span> : null}
                    {editable ? (
                      <span className="rw-card-actions">
                        <QuoteForm j={j} run={run} />
                        {j.stage === "submitted" ? <button type="button" className="portal-link" onClick={() => withdraw(j)}>Withdraw</button> : null}
                      </span>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <Banner banners={home.banners} compact />
      <InstallHint />
      <p className="portal-muted portal-fine">Rewards are {rateText(program?.rate_bps)} of the final paid invoice. They're paid to you personally, never to a business, and are taxable income.</p>
    </PortalPage>
  );
}
