import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

export default defineConfig({
  // A second request during rollout can reach a Worker with different asset hashes.
  plugins: [tailwindcss(), react(), viteSingleFile()],
});
