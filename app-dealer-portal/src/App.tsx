import { useCallback, useEffect, useState } from "react";
import { KioskHome } from "./components/KioskHome";
import { KioskSectionFrame } from "./components/KioskSectionFrame";
import { KioskShell } from "./components/KioskShell";
import { RewardsHome } from "./components/RewardsHome";
import { SubmitJobPage } from "./components/SubmitJobPage";
import { Welcome } from "./components/Welcome";
import { ApiError, portalApi, type PortalHome } from "./lib/api";
import { getSection, type RoutableSectionId } from "./lib/kioskConfig";
import { usePortalRouter } from "./lib/kioskRoutes";
import { supabase } from "./lib/session";

const PARTNER: RoutableSectionId[] = ["partners", "submit"];
const TOKEN_KEY = "esf-partner-demo-session";

/** The kiosk is the landing page for everyone. "Rewards" opens the rewards area. */
export function App() {
  const { section, param, navigate } = usePortalRouter();
  // Demo sign-ins survive a reload in the same tab; real sessions are kept by Supabase.
  const [token, setTokenState] = useState<string | null>(() => {
    try {
      return supabase ? null : sessionStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  });
  const setToken = (t: string | null) => {
    setTokenState(t);
    try {
      if (!supabase) (t ? sessionStorage.setItem(TOKEN_KEY, t) : sessionStorage.removeItem(TOKEN_KEY));
    } catch {
      /* ignore */
    }
  };
  const [home, setHome] = useState<PortalHome | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.getSession().then(({ data }) => setTokenState(data.session?.access_token ?? null));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setTokenState(s?.access_token ?? null));
    return () => data.subscription.unsubscribe();
  }, []);

  const signOut = useCallback(() => {
    void supabase?.auth.signOut();
    setToken(null);
    setHome(null);
    setError(null);
    navigate(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigate]);

  useEffect(() => {
    if (!token) return void setHome(null);
    let live = true;
    portalApi(token, "/me").then(
      (h) => live && (setHome(h), setError(null)),
      (e) => {
        if (!live) return;
        // Signed out elsewhere, suspended, or past the 30-day limit: back to the sign-in screen.
        if (e instanceof ApiError && e.status === 401) {
          void supabase?.auth.signOut();
          return setToken(null);
        }
        setError(e instanceof ApiError ? e.message : "Something went wrong.");
      },
    );
    return () => {
      live = false;
    };
  }, [token]);

  useEffect(() => {
    document.querySelector(".portal-scroll")?.scrollTo(0, 0);
  }, [section, param]);

  const go = (to: "home" | "partners" | "submit") => navigate(to === "home" ? null : to);
  const partnerArea = section !== null && PARTNER.includes(section);
  const tool = section && !partnerArea ? getSection(section) : undefined;

  let page;
  if (tool) page = <KioskSectionFrame section={tool} onHome={() => navigate(null)} />;
  else if (!partnerArea) {
    page = (
      <KioskHome
        onNavigate={(s) => navigate(s)}
        topRight={<button type="button" className="portal-partner-btn" onClick={() => navigate("partners")}>{token ? "My rewards" : "Rewards"}</button>}
      />
    );
  } else if (!token) page = <Welcome onToken={(t) => { setToken(t); navigate("partners"); }} onBack={() => navigate(null)} />;
  else if (!home) {
    page = (
      <div className="portal-status">
        <p role={error ? "alert" : "status"}>{error ?? "Loading your rewards…"}</p>
        {error ? <button type="button" className="kiosk-btn kiosk-btn--ghost" onClick={signOut}>Sign out</button> : null}
      </div>
    );
  } else {
    const run = async (path: string, method: string, body?: unknown) => setHome(await portalApi(token, path, method, body));
    const startPayouts = async (update = false) => {
      const res = await portalApi(token, "/payout-setup", "POST", update ? { update: true } : undefined) as unknown as { url?: string | null };
      if (res?.url) window.location.href = res.url; // the payout provider's own setup page
      else setHome(await portalApi(token, "/me"));
    };
    page =
      section === "submit" && home.can_submit ? <SubmitJobPage home={home} run={run} go={go} /> :
      <RewardsHome home={home} run={run} go={go} onSignOut={signOut} onPayoutSetup={startPayouts} />;
  }
  const view = tool ? "section" : partnerArea && home ? "rewards" : "home";
  return <KioskShell viewKey={`${section ?? "home"}:${param ?? ""}:${Boolean(home)}`} view={view}>{page}</KioskShell>;
}
