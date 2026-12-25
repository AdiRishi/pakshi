import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { pakshi } from "pakshi/vite";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [pakshi(), tanstackStart(), react()],
  test: { exclude: [...configDefaults.exclude, "tests/node/**"] },
});
