import { fileURLToPath } from "node:url";

import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { workerCompatibility } from "@repo/definition/hosting";
import { defineConfig } from "vitest/config";

type Options = Exclude<Parameters<typeof cloudflareTest>[0], (context: never) => object>;

/** A site's object for tests whose Worker has no code of its own. */
const siteObject = {
  main: fileURLToPath(import.meta.resolve("./site-object.ts")),
  durableObjects: { OBJECT: { className: "SiteObject", useSQLite: true } },
};

const tests = ({ miniflare, main = siteObject.main, ...options }: Options, setupFiles: string[]) =>
  defineConfig({
    plugins: [
      cloudflareTest({
        ...options,
        main,
        miniflare: {
          ...workerCompatibility,
          ...(main === siteObject.main && { durableObjects: siteObject.durableObjects }),
          ...miniflare,
        },
      }),
    ],
    test: {
      include: ["tests/integration/**/*.test.ts"],
      // Many of these run side by side, and a busy machine can hold one up for several seconds.
      testTimeout: 30_000,
      hookTimeout: 30_000,
      // Otherwise a file that starts late gets all modules so far in one message, which can be larger
      // than the 32 MB that workerd takes.
      fsModuleCache: false,
      setupFiles: [fileURLToPath(import.meta.resolve("./track-test.ts")), ...setupFiles],
    },
  });

/** Clears all Worker bindings before each test. */
export const workerTests = (options: Options = {}) =>
  tests(options, [fileURLToPath(import.meta.resolve("./reset-storage.ts"))]);

/** For tests that isolate their own bindings. openModules gives each site its own database. */
export const moduleTests = (options: Pick<Options, "miniflare"> = {}) => tests(options, []);
