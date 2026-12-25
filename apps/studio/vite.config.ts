import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // The Runtime serves Studio there, on its own address.
  base: "/studio/",
  plugins: [tailwindcss(), react()],
  // The folder above it is what Cloudflare serves, so the paths are those of the addresses.
  build: { target: "es2024", outDir: "dist/studio", emptyOutDir: true },
});
