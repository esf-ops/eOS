import { useEffect, useState } from "react";
import type { Banner as B } from "../lib/api";

/** Rotating announcement / ad slot. Sponsored placements are always labeled. */
export function Banner({ banners, compact = false }: { banners: B[]; compact?: boolean }) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (banners.length < 2 || paused || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const t = window.setInterval(() => setI((n) => (n + 1) % banners.length), 6000);
    return () => window.clearInterval(t);
  }, [banners.length, paused]);
  if (!banners.length) return null;
  const b = banners[i % banners.length];
  return (
    <section className={`portal-banner${compact ? " portal-banner--compact" : ""}`} aria-roledescription="carousel" aria-label="Announcements" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      <div className="portal-banner-slide" key={i} aria-live="polite" data-sponsored={Boolean(b.sponsor)}>
        <span className="portal-banner-tag">{b.sponsor ? `Sponsored · ${b.sponsor}` : "ESF announcement"}</span>
        <strong>{b.headline}</strong>
        {b.body ? <span>{b.body}</span> : null}
      </div>
      {banners.length > 1 ? (
        <div className="portal-banner-dots">
          {banners.map((x, n) => <button key={n} type="button" aria-label={`Show announcement ${n + 1}: ${x.headline}`} aria-current={n === i % banners.length} onClick={() => setI(n)} />)}
        </div>
      ) : null}
    </section>
  );
}
