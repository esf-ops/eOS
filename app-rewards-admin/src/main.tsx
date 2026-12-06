import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { RewardsAdminApp } from "./RewardsAdminApp";
import "../../shared/eliteos-ui/tokens.css";
import "./styles.css";

async function boot() {
  let extra: ReactNode = null;
  if (import.meta.env.VITE_DEMO_STANDALONE === "1") {
    const [{ startDemo }, { DemoRibbon }] = await Promise.all([import("./demoStandalone"), import("./DemoRibbon")]);
    const demo = startDemo();
    extra = <DemoRibbon onReset={() => { demo.reset(); window.location.reload(); }} />;
  }
  createRoot(document.getElementById("root")!).render(<><RewardsAdminApp />{extra}</>);
}
void boot();
