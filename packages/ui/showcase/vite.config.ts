import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // The source itself, so that a change shows at once.
  resolve: {
    alias: { "@repo/ui": fileURLToPath(new URL("../src/index.ts", import.meta.url)) },
  },
  plugins: [tailwindcss(), react()],
  build: { target: "es2024", outDir: "../node_modules/.showcase", emptyOutDir: true },
});
