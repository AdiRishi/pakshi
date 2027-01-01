import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
// An app can have 1.x or 2.x of this plugin when it adds Pakshi. New sites test 2.x, so this one has 1.x.
import { cloudflare } from "cloudflare-vite-plugin-1";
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
