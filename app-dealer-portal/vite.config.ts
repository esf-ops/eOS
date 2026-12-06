import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = path.dirname(fileURLToPath(import.meta.url));

// Local dev proxies /api to the in-memory demo server (backend-core/src/dealerPortal/dev). Never to production.
export default defineConfig({
  plugins: [react()],
  server: { port: 5291, strictPort: true, host: "127.0.0.1", fs: { allow: [path.resolve(root, "..")] }, proxy: { "/api": "http://127.0.0.1:5290" } },
  preview: { port: 5291, host: "127.0.0.1" },
});
