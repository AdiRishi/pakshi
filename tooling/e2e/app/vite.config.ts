import { cloudflare } from "@cloudflare/vite-plugin";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { pakshi } from "pakshi/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [
    pakshi(),
    cloudflare({ inspectorPort: false, viteEnvironment: { name: "ssr" } }),
    tanstackStart(),
    react(),
  ],
});
