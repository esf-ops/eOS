import { useEffect, useState } from "react";

type PromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

/** "Add to home screen": Android/desktop Chrome get a button; iPhone gets the Share steps. Hidden once installed. */
export function InstallHint() {
  const [prompt, setPrompt] = useState<PromptEvent | null>(null);
  const [hidden, setHidden] = useState(() => {
    try {
      return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true || localStorage.getItem("esf-install-dismissed") === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    const on = (e: Event) => { e.preventDefault(); setPrompt(e as PromptEvent); };
    window.addEventListener("beforeinstallprompt", on);
    const done = () => setHidden(true);
    window.addEventListener("appinstalled", done);
    return () => { window.removeEventListener("beforeinstallprompt", on); window.removeEventListener("appinstalled", done); };
  }, []);
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (hidden || (!prompt && !ios)) return null;
  const dismiss = () => { setHidden(true); try { localStorage.setItem("esf-install-dismissed", "1"); } catch { /* ignore */ } };
  return (
    <div className="portal-install" role="note">
      <div>
        <strong>Put ESF Rewards on your home screen</strong>
        {prompt ? <span>One tap, no app store.</span> : <span>Tap <b>Share</b> <span aria-hidden>⎋</span> in Safari, then <b>Add to Home Screen</b>.</span>}
      </div>
      <div className="portal-install-actions">
        {prompt ? <button type="button" className="kiosk-btn kiosk-btn--primary" onClick={async () => { await prompt.prompt(); await prompt.userChoice; setPrompt(null); dismiss(); }}>Install</button> : null}
        <button type="button" className="portal-link" onClick={dismiss}>Not now</button>
      </div>
    </div>
  );
}
