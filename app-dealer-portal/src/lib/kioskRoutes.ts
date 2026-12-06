/** Small History API router: "/" is the kiosk, "/<section>" opens a section, "?p=<id>" picks a project. */
import { useEffect, useState } from "react";
import type { RoutableSectionId } from "./kioskConfig";

const SECTIONS: RoutableSectionId[] = ["elite100", "product-catalog", "live-inventory", "visualizer", "shower-program", "partners", "submit"];

export function parseRoute(pathname: string): RoutableSectionId | null {
  const first = pathname.split("/").filter(Boolean)[0] ?? "";
  return SECTIONS.find((s) => s === first) ?? null;
}

export function usePortalRouter() {
  const read = () => ({ section: parseRoute(window.location.pathname), param: new URLSearchParams(window.location.search).get("p") });
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const onPop = () => setRoute(read());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const navigate = (next: RoutableSectionId | null, param?: string) => {
    window.history.pushState({}, "", `${next ? `/${next}` : "/"}${param ? `?p=${encodeURIComponent(param)}` : ""}`);
    setRoute({ section: next, param: param ?? null });
  };
  return { section: route.section, param: route.param, navigate };
}
