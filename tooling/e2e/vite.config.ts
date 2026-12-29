import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { pakshi } from "pakshi/vite";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [pakshi(), tanstackStart(), react()],
  // `.site-` begins the folder of a site that one of the tests in Node makes, with tests of its own.
  test: {
    exclude: [
      ...configDefaults.exclude,
      "tests/node/**",
      "tests/integration/node/**",
      "tests/journeys/**",
      ".site-*/**",
    ],
  },
});
