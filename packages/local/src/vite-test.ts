import type { Plugin } from "vite";
import type {} from "vitest/config";

const setup = "virtual:pakshi/test-setup";
/** `pakshi/testing` finds the site's pages here, because only Vite can load them. */
const setupCode = `
import handler from "@tanstack/react-start/server-entry";

import.meta.glob("/src/handlers/**/*.{ts,tsx}", { eager: true });
globalThis[Symbol.for("pakshi/testing")] = { handler };
`;

/** Vitest runs a site in Node, with its handlers and pages, and without a Worker. */
export const testPlugin = (): Plugin => ({
  name: "pakshi:test",
  enforce: "pre",
  config: () => ({
    test: {
      setupFiles: [setup],
      testTimeout: 30_000,
      hookTimeout: 30_000,
      // TanStack Start only knows the server functions that it has compiled itself in this run.
      fsModuleCache: false,
    },
  }),
  resolveId: (id) => (id.endsWith(setup) ? `\0${setup}` : undefined),
  load: (id) => (id === `\0${setup}` ? setupCode : undefined),
});
