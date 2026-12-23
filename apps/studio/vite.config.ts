import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // Standalone and managed hosts mount Studio at different paths.
  base: "./",
  // The staff host's content security policy may forbid data: URLs.
  build: { assetsInlineLimit: 0 },
  plugins: [tailwindcss(), react()],
});
