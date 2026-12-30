import { fromPakshi } from "@repo/definition/hosting";
import { runtimeWorker, startLocalRuntime } from "@repo/local";
import { test as base } from "vitest";

import { openSite } from "./site-worker.ts";

const worker = await runtimeWorker();

export const test = base.extend("local", async () => {
  let app: ReturnType<typeof openSite>;
  const runtime = await startLocalRuntime({
    worker,
    address: "https://saanjh.example",
    site: (request) => app.fetch(request, fromPakshi),
  });
  return {
    stop: runtime.stop,
    async site(site: Parameters<typeof openSite>[0]) {
      app = openSite(site, { runtime: runtime.ask });
      await runtime.use(await app.readDefinition());
      return { ...app, runtime };
    },
  };
});

// Request the Runtime during setup so startup does not count against the test timeout.
// Vitest also runs this hook for ordinary tests in the file, which have no local fixture.
test.aroundEach((run, { local }) => run().finally(local?.stop));
