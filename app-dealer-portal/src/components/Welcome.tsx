import { useEffect, useState, type FormEvent } from "react";
import { publicApi, rateText, ROLES, type PublicHome } from "../lib/api";
import { DEMO_CODE, DEMO_USERS, supabase } from "../lib/session";
import { InstallHint } from "./InstallHint";
import { KioskTopBar } from "./KioskTopBar";

type View = "home" | "signin" | "apply" | "applied";

/** Rewards (signed out): the 2% pitch, sign in, or sign up. Reached from the kiosk's Rewards button. */
export function Welcome({ onToken, onBack }: { onToken: (t: string) => void; onBack: () => void }) {
  const [view, setView] = useState<View>("home");
  const [pub, setPub] = useState<PublicHome | null>(null);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    publicApi<PublicHome>("/public").then(setPub, () => setPub({ program: null, banners: [] }));
  }, []);

  const demo = !supabase && DEMO_USERS.length > 0;
  /** Step 1: email a sign-in code (length set in Supabase; 8 digits on production). Only emails ESF has approved can sign in (no self sign-up). */
  async function sendCode(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const addr = email.trim().toLowerCase();
    if (demo) {
      if (!DEMO_USERS.some((u) => u.email === addr)) return setError("That email isn't set up for ESF Rewards yet.");
      return setSent(true);
    }
    if (!supabase) return;
    setBusy(true);
    const { error: err } = await supabase.auth.signInWithOtp({ email: addr, options: { shouldCreateUser: false } });
    setBusy(false);
    // Same answer either way, so the screen never reveals who is a member.
    if (err && err.status !== 400 && err.status !== 422) return setError("Couldn't send a code. Try again in a minute.");
    setSent(true);
  }
  /** Step 2: check the code. The device then stays signed in for 30 days. */
  async function verify(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const addr = email.trim().toLowerCase();
    const token = code.replace(/\D/g, "");
    if (demo) {
      const u = DEMO_USERS.find((x) => x.email === addr);
      if (!u || token !== DEMO_CODE) return setError("That code doesn't match. Check the email and try again.");
      return onToken(u.token);
    }
    if (!supabase) return;
    setBusy(true);
    const { data, error: err } = await supabase.auth.verifyOtp({ email: addr, token, type: "email" });
    setBusy(false);
    if (err || !data.session) return setError("That code doesn't match or has expired. Check the email and try again.");
    onToken(data.session.access_token);
  }
  async function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await publicApi("/apply", "POST", { ...Object.fromEntries(new FormData(e.currentTarget)), accept_terms: agree, terms_version: pub?.program?.terms_version });
      setView("applied");
    } catch (x) {
      setError((x as Error).message);
    }
    setBusy(false);
  }
  const go = (v: View) => { setError(null); setView(v); };

  return (
    <div className="kiosk-home">
      <KioskTopBar>
        <div className="portal-user">
          <span className="portal-hide-phone"><strong>ESF Rewards</strong></span>
          <button type="button" className="portal-link" onClick={() => (view === "home" ? onBack() : go("home"))}>{view === "home" ? "Showroom" : "Back"}</button>
        </div>
      </KioskTopBar>
      <div className="portal-signin-wrap">
        <div className="portal-signin portal-welcome">
          {view === "home" ? (
            <>
              <h1>Earn {rateText(pub?.program?.rate_bps)} on every job you send to ESF</h1>
              <ol className="portal-how">
                <li><span><strong>Sign up</strong> with your email and company. ESF approves you.</span></li>
                <li><span><strong>Submit</strong> each job you send to ESF.</span></li>
                <li><span><strong>Get paid</strong> {rateText(pub?.program?.rate_bps)} of the final invoice once it's paid in full. Request your payout any time.</span></li>
              </ol>
              <button type="button" className="kiosk-btn kiosk-btn--primary" onClick={() => go("signin")}>Sign in</button>
              <button type="button" className="kiosk-btn kiosk-btn--ghost" onClick={() => go("apply")}>Sign up</button>
              <InstallHint />
            </>
          ) : view === "signin" ? (
            <>
              <h1>Sign in</h1>
              {supabase || demo ? (
                !sent ? (
                  <form onSubmit={sendCode} className="portal-form">
                    <p className="portal-muted">Enter the email ESF approved. We'll email you a sign-in code. No password needed.</p>
                    <label>Email<input type="email" inputMode="email" autoComplete="email" autoCapitalize="off" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
                    {error ? <p className="portal-error" role="alert">{error}</p> : null}
                    <button className="kiosk-btn kiosk-btn--primary" disabled={busy}>{busy ? "Sending…" : "Email me a code"}</button>
                    {demo ? (
                      <div className="portal-demo">
                        <p className="portal-demo-tag">Demo. Tap a made-up person to fill in their email; the code is always {DEMO_CODE}.</p>
                        {DEMO_USERS.map((u) => <button key={u.token} type="button" onClick={() => setEmail(u.email)}><strong>{u.label}</strong><span>{u.hint}</span></button>)}
                      </div>
                    ) : null}
                  </form>
                ) : (
                  <form onSubmit={verify} className="portal-form">
                    <p className="portal-muted">If <strong>{email.trim()}</strong> is set up for ESF Rewards, a code is on its way. It expires in a few minutes.</p>
                    <label>Code from your email<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]*" maxLength={12} required autoFocus value={code} onChange={(e) => setCode(e.target.value)} /></label>
                    {error ? <p className="portal-error" role="alert">{error}</p> : null}
                    <button className="kiosk-btn kiosk-btn--primary" disabled={busy}>{busy ? "Checking…" : "Sign in"}</button>
                    <button type="button" className="portal-link" onClick={() => { setSent(false); setCode(""); setError(null); }}>Use a different email or send a new code</button>
                    {demo ? <p className="portal-demo-tag">Demo code: {DEMO_CODE}</p> : null}
                  </form>
                )
              ) : <p role="status">ESF Rewards isn't open yet.</p>}
            </>
          ) : view === "apply" ? (
            <form className="portal-form" onSubmit={apply}>
              <h1>Sign up for ESF Rewards</h1>
              <p className="portal-muted">For designers, homebuilders, and contractors. ESF approves each sign-up, then you sign in with a code sent to your email.</p>
              <label>Your name<input name="full_name" required maxLength={120} autoComplete="name" /></label>
              <label>Company<input name="company" required maxLength={120} autoComplete="organization" /></label>
              <label>I'm a<select name="role" required defaultValue=""><option value="" disabled>Choose…</option>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></label>
              <label>Email<input name="email" type="email" required autoComplete="email" /></label>
              <label>Phone<input name="phone" type="tel" autoComplete="tel" /></label>
              <label className="portal-hp" aria-hidden="true">Website<input name="website" tabIndex={-1} autoComplete="off" /></label>
              {pub?.program ? (
                <>
                  <div className="portal-terms" tabIndex={0} aria-label="Program terms">{pub.program.terms_text}</div>
                  <label className="portal-check"><input type="checkbox" required checked={agree} onChange={(e) => setAgree(e.target.checked)} />I have read and accept the program terms.</label>
                </>
              ) : <p className="portal-muted" role="status">Sign-ups aren't open yet.</p>}
              {error ? <p className="portal-error" role="alert">{error}</p> : null}
              <button className="kiosk-btn kiosk-btn--primary" disabled={busy || !pub?.program}>{busy ? "Sending…" : "Sign up"}</button>
            </form>
          ) : (
            <>
              <h1>Thanks</h1>
              <p className="portal-muted">ESF has your sign-up. Once you're approved, sign in here with your email.</p>
              <button type="button" className="kiosk-btn kiosk-btn--ghost" onClick={onBack}>Back to the showroom</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
