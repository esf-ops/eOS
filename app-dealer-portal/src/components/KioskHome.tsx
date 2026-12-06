import type { ReactNode } from "react";
import { HOME_COPY } from "../lib/kioskConfig";
import type { RoutableSectionId } from "../lib/kioskConfig";
import { KioskHomeSlideshow } from "./KioskHomeSlideshow";
import { KioskNav } from "./KioskNav";
import { KioskTopBar } from "./KioskTopBar";

interface KioskHomeProps {
  onNavigate: (section: RoutableSectionId) => void;
  /** Top-right control (Partner login / My rewards). */
  topRight?: ReactNode;
}

/** Full-screen attract/home screen. */
export function KioskHome({ onNavigate, topRight }: KioskHomeProps) {
  return (
    <div className="kiosk-home">
      {/* No sectionTitle → ESF logo renders at large size */}
      <KioskTopBar>{topRight}</KioskTopBar>

      <div className="kiosk-home-body">
        <div className="kiosk-home-intro">
          <h1 className="kiosk-home-headline">{HOME_COPY.headline}</h1>
          <p className="kiosk-home-subhead">{HOME_COPY.subheadline}</p>

          {/* Rotating showroom highlights — navigates to highlighted section on touch */}
          <KioskHomeSlideshow onNavigate={onNavigate} />

          {/* "Touch a category to begin." removed — obvious on a touchscreen kiosk */}
        </div>

        <KioskNav onNavigate={onNavigate} />
      </div>

      {/* No footer on home — KioskFooter renders null without onHome prop */}
    </div>
  );
}
