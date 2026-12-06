import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";
import "./portal.css";

async function boot() {
  let extra: ReactNode = null;
  if (import.meta.env.VITE_DEMO_STANDALONE === "1") {
    const [{ startDemo }, { DemoRibbon }] = await Promise.all([import("./demoStandalone"), import("./DemoRibbon")]);
    const demo = startDemo();
    extra = <DemoRibbon onReset={() => { demo.reset(); window.location.href = "/"; }} />;
  }
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
      {extra}
    </StrictMode>,
  );
}
void boot();

// Installable app: register the small offline helper in real builds only (not while developing).
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => void navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
