import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  cacheDir: ".pakshi/vite",
  plugins: [
    cloudflare({
      remoteBindings: false,
      inspectorPort: false,
      persistState: false,
    }),
    {
      name: "private-recordings",
      configResolved(config) {
        config.server.fs.deny.push("**/src/recordings/**");
      },
    },
    tailwindcss(),
    tanstackStart(),
    react(),
  ],
});
