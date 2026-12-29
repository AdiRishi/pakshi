import { fromPakshi } from "@repo/definition/hosting";
import { runtimeWorker, startLocalRuntime } from "@repo/local";
import type { TestContext } from "vitest";

import { openSite } from "./site-worker.ts";

const worker = await runtimeWorker();

export async function localSite(
  { onTestFinished }: TestContext,
  site: Parameters<typeof openSite>[0],
) {
  const runtime = await startLocalRuntime({
    worker,
    address: "https://saanjh.example",
    site: (request) => app.fetch(request, fromPakshi),
  });
  onTestFinished(() => runtime.stop());
  const app = openSite(site, { runtime: runtime.ask });
  await runtime.use(await app.readDefinition());
  return { ...app, runtime };
}
