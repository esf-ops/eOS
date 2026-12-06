import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = path.dirname(fileURLToPath(import.meta.url));
export default defineConfig({
  base: process.env.DEMO_BASE || "/",
  plugins: [react()],
  resolve: { dedupe: ["react", "react-dom"] },
  server: { port: 5292, strictPort: true, host: "127.0.0.1", fs: { allow: [path.resolve(root, "..")] }, proxy: { "/api": "http://127.0.0.1:5290" } },
});
