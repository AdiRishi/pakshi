import { candidateHeaderName } from "@repo/cloud-edge/contract";
import { deploymentCalls, openKey, runtimeAsker } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";

import { type Project, studioAddress } from "../platform.ts";
import type { RuntimeLabel } from "./labels.ts";
import { runtimeVersionOf } from "./runtime-script.ts";

/** Opens the deployment API of a project's Runtime, the live one or the candidate. */
export const openRuntime = Effect.fnUntraced(function* (project: Project, database: string) {
  const key = yield* openKey(database);
  const url = yield* studioAddress(project);
  return (label: RuntimeLabel, { live }: { readonly live: boolean }) =>
    deploymentCalls(
      runtimeAsker({
        who: live ? "Pakshi's Runtime" : "The new version of Pakshi's Runtime",
        url,
        version: runtimeVersionOf(label),
        headers: live ? {} : { [candidateHeaderName]: "1" },
        key,
      }),
    );
});
export type OpenRuntime = Effect.Success<ReturnType<typeof openRuntime>>;
export type RuntimeClient = ReturnType<OpenRuntime>;
