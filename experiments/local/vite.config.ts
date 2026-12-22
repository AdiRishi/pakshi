import { cloudflare } from "@cloudflare/vite-plugin"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  cacheDir: ".pakshi/vite",
  plugins: [
    cloudflare({
      remoteBindings: false,
      inspectorPort: false,
      persistState: false,
    }),
    tanstackStart(),
    react(),
  ],
})
