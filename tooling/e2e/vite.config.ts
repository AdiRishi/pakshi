import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { pakshi } from "pakshi/vite";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [pakshi(), tanstackStart(), react()],
  // A test that is stopped leaves its copy of a site behind.
  test: { exclude: [...configDefaults.exclude, "tests/node/**", ".site-*/**"] },
});
