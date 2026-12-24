import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { pakshi } from "pakshi/vite";
import { defineConfig } from "vite";

export default defineConfig({
  cacheDir: ".pakshi/vite",
  plugins: [
    {
      name: "private-recordings",
      enforce: "pre",
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          const path = new URL(request.url ?? "/", "http://localhost").pathname;
          if (!decodeURIComponent(path).includes("/recordings/")) return next();
          response.writeHead(404).end();
        });
      },
    },
    cloudflare({
      remoteBindings: false,
      inspectorPort: false,
      persistState: false,
    }),
    tailwindcss(),
    tanstackStart(),
    pakshi(),
    react(),
  ],
});
