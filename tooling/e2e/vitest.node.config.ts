import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/** The tests that need a browser, a command or Vite's own server, and so run in Node. */
export default defineConfig({
  plugins: [tanstackStart(), react()],
  test: {
    name: "node",
    include: [
      "tests/node/**/*.test.{ts,tsx}",
      "tests/integration/node/**/*.test.{ts,tsx}",
      "tests/journeys/**/*.test.{ts,tsx}",
    ],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // While other suites run, a server needs more than a second to load a changed site.
    expect: { poll: { timeout: 10_000 } },
    // TanStack Start only knows the server functions that it has compiled itself in this run.
    fsModuleCache: false,
  },
});
