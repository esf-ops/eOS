import { useEffect, useState, type ReactNode } from "react";
import { KioskBackground } from "./KioskBackground";

/** Full-screen frame, ambient background, and the cross-fade between views (from the kiosk). */
export function KioskShell({ viewKey, view, children }: { viewKey: string; view: "home" | "section" | "rewards"; children: ReactNode }) {
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    setEntered(false);
    const raf = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(raf);
  }, [viewKey]);
  return (
    <div className="kiosk-app" data-view={view}>
      <KioskBackground />
      <div key={viewKey} className={`kiosk-view${entered ? " kiosk-view--in" : ""}`}>{children}</div>
    </div>
  );
}
