import type { ReactNode } from "react";
import { KioskFooter } from "./KioskFooter";
import { KioskTopBar } from "./KioskTopBar";

/** Scrolling page inside the kiosk frame: logo pill + title, content, Home button. */
export function PortalPage({ title, back, onHome, children }: { title: string; back?: { label: string; onClick: () => void }; onHome: () => void; children: ReactNode }) {
  return (
    <div className="kiosk-section portal-rewards">
      <KioskTopBar sectionTitle={title} />
      <main className="portal-scroll">
        <div className="portal-page">
          {back ? <button type="button" className="portal-back" onClick={back.onClick}>‹ {back.label}</button> : null}
          {children}
        </div>
      </main>
      <KioskFooter onHome={onHome} />
    </div>
  );
}
