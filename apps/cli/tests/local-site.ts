import { realpath } from "node:fs/promises";

import type { SiteDefinition } from "@repo/definition";
import type { HandleAnswer, HandleMessage } from "@repo/definition/wire";
import { runtimeWorker, startLocalRuntime } from "@repo/local";

import { openFolder, type OnFinish } from "./run-command.ts";

const worker = await runtimeWorker();

export async function localSite(
  onTestFinished: OnFinish,
  definition: SiteDefinition,
  handle: (message: HandleMessage) => HandleAnswer,
) {
  const folder = await openFolder(onTestFinished);
  const runtime = await startLocalRuntime({
    worker,
    address: "http://localhost:3000",
    site: async (request) => Response.json(handle(JSON.parse(await request.text()))),
  });
  onTestFinished(() => runtime.stop());
  await runtime.use(definition);
  const connect = async () =>
    folder.write(
      ".pakshi/runtime.json",
      JSON.stringify({
        root: await realpath(folder.path),
        url: runtime.url,
        key: await runtime.deployerKey(),
      }),
    );
  return { runtime, folder, connect };
}
