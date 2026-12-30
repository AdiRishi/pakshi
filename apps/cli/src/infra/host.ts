import * as Effect from "effect/Effect";

import { HostError } from "../host/questions.ts";
import { Applied, Directory, type Request, stateWorker } from "./contract.ts";
import { inspectState, runStack } from "./run.ts";

export const installStorage = Effect.fnUntraced(function* (
  account: string,
  name: string,
  { directory, hasBuilds }: { readonly directory: string | undefined; readonly hasBuilds: boolean },
) {
  const worker = stateWorker("host", name);
  const state = yield* inspectState(worker);
  if (state === "upgrade")
    return yield* new HostError({
      message: `Review the state upgrade for ${worker} with npx @pakshi/cli infra upgrade --account ${account} --host ${name}.`,
    });
  const result = yield* runStack(
    {
      stack: "storage",
      kind: "host",
      account,
      name,
      initialize: state === "create",
      existingStorage: hasBuilds && directory ? { directory } : null,
    },
    Directory,
  );
  if ("error" in result)
    return yield* new HostError({
      message: `Pakshi couldn't prepare the directory, builds bucket and dispatch namespaces for ${name}. Check the installation and account permissions.`,
    });
  if (directory && result.directory !== directory)
    return yield* new HostError({
      message: `The directory of sites for ${name} changed during installation.`,
    });
  return result.directory;
});

export const installHost = Effect.fnUntraced(function* (
  request: Exclude<Request, { stack: "storage" | "basin" | "upgrade" }>,
) {
  const result = yield* runStack(request, Applied);
  if ("error" in result)
    return yield* new HostError({
      message: `Pakshi couldn't apply the ${request.stack} changes for ${request.name}. Check the resource names, access and state before continuing.`,
    });
});
