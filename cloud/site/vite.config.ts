import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { pakshi } from "pakshi/vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [pakshi(), tanstackStart(), react(), tailwindcss()],
  test: { globalSetup: "tests/fake-cloud.ts", maxWorkers: 2 },
});
