import { useState, type FormEvent } from "react";
import { rateText, type PortalHome } from "../lib/api";
import { PortalPage } from "./PortalPage";

type Run = (path: string, method: string, body?: unknown) => Promise<void>;

/** The one member form: job name, customer, ESF location, sale or referral, quote/invoice # (optional). */
export function SubmitJobPage({ home, run, go }: { home: PortalHome; run: Run; go: (to: "home" | "partners") => void }) {
  const p = home.program!;
  const [path, setPath] = useState<"referral" | "sale">("referral");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    setBusy(true);
    setError(null);
    try {
      await run("/jobs", "POST", { job_name: f.job_name, customer_name: f.customer_name, location: f.location, quote_ref: f.quote_ref, path });
      setDone(f.job_name);
    } catch (x) {
      setError((x as Error).message);
    }
    setBusy(false);
  }
  const back = { label: "My rewards", onClick: () => go("partners") };
  if (done) {
    return (
      <PortalPage title="Submit a job" back={back} onHome={() => go("home")}>
        <section className="portal-panel portal-done">
          <h1>Submitted</h1>
          <p><strong>{done}</strong> is in. ESF will review it, and you'll see it move along on your rewards page. You're paid once the job is installed and the invoice is paid in full.</p>
          <div className="portal-actions">
            <button type="button" className="kiosk-btn kiosk-btn--primary" onClick={() => go("partners")}>Back to my rewards</button>
            <button type="button" className="kiosk-btn kiosk-btn--ghost" onClick={() => setDone(null)}>Submit another</button>
          </div>
        </section>
      </PortalPage>
    );
  }
  return (
    <PortalPage title="Submit a job" back={back} onHome={() => go("home")}>
      <form className="portal-form portal-panel portal-register" onSubmit={submit}>
        <label>Job name<input name="job_name" required maxLength={80} placeholder="e.g. Hart kitchen remodel" autoComplete="off" /></label>
        <label>Customer name<input name="customer_name" required maxLength={120} placeholder="First and last name" autoComplete="off" /></label>
        <label>ESF location<select name="location" required defaultValue=""><option value="" disabled>Select location…</option>{p.locations.map((l) => <option key={l}>{l}</option>)}</select></label>
        <fieldset className="portal-paths">
          <legend>Sale or referral?</legend>
          {([["referral", "Referral", "You sent the customer to ESF"], ["sale", "Sale", "You sold the job"]] as const).map(([v, t, d]) => (
            <label key={v} className="portal-path" data-on={path === v}>
              <input type="radio" name="path_choice" checked={path === v} onChange={() => setPath(v)} />
              <strong>{t}</strong><span>{d}</span>
            </label>
          ))}
        </fieldset>
        <label>ESF quote or invoice # <span className="portal-optional">optional, add it later if you don't have it yet</span><input name="quote_ref" maxLength={40} placeholder="e.g. 50114" autoComplete="off" /></label>
        {error ? <p className="portal-error" role="alert">{error}</p> : null}
        <button className="kiosk-btn kiosk-btn--primary portal-wide" disabled={busy}>{busy ? "Submitting…" : "Submit job"}</button>
        <p className="portal-muted portal-fine">The first member to submit a customer gets credit. You earn {rateText(p.rate_bps)} of the final invoice total, including sales tax, once the job is installed and the invoice is paid in full.</p>
      </form>
    </PortalPage>
  );
}
