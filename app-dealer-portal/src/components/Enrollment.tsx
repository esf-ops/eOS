import { useState } from "react";
import type { PortalHome } from "../lib/api";

type Run = (path: string, method: string, body?: unknown) => Promise<void>;

/** Getting set up: program terms (only if ESF added them directly), then payout setup with ESF's payout partner. */
export function Enrollment({ home, run, onPayoutSetup }: { home: PortalHome; run: Run; onPayoutSetup: () => Promise<void> }) {
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { member, program } = home;
  const payoutReady = member.payout_status === "ready";
  const steps = [
    { done: member.terms_accepted, title: "Accept the program terms", body: member.terms_accepted ? "Accepted." : "Read and accept the terms below." },
    { done: payoutReady, title: "Set up payouts", body: payoutReady ? `Paid to: ${member.payout_method ?? "your payout account"}` : member.payout_status === "pending" ? "Stripe, ESF's payout partner, is checking your bank details. If you didn't finish, tap Continue payout setup." : "Add the bank account for your rewards on Stripe's secure page. ESF never sees your bank details. You can submit jobs before this is done." },
  ];
  if (steps.every((s) => s.done)) return null;
  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }
  return (
    <section className="portal-panel">
      <h2>Finish setting up</h2>
      <ol className="portal-steps">
        {steps.map((s) => <li key={s.title} data-done={s.done}><strong>{s.title}</strong><span>{s.body}</span></li>)}
      </ol>
      {!member.terms_accepted && program ? (
        <>
          <div className="portal-terms" tabIndex={0} aria-label="Program terms">{program.terms_text}</div>
          <label className="portal-check"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />I have read and accept these terms.</label>
          <button type="button" className="kiosk-btn kiosk-btn--primary" disabled={!agree || busy} onClick={() => act(() => run("/terms", "POST", { accepted: true, terms_version: program.terms_version }))}>Accept terms</button>
        </>
      ) : !payoutReady ? (
        <button type="button" className="kiosk-btn kiosk-btn--primary" disabled={busy} onClick={() => act(onPayoutSetup)}>{busy ? "Opening…" : member.payout_status === "pending" ? "Continue payout setup" : "Set up payouts"}</button>
      ) : null}
      {error ? <p className="portal-error" role="alert">{error}</p> : null}
    </section>
  );
}
