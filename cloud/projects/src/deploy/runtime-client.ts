import { candidateHeaderName } from "@repo/cloud-edge/names";
import {
  aboutRuntime,
  deploymentCalls,
  openKey,
  orderHeaders,
  runtimeAsker,
} from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

import { type Project, studioAddress } from "../platform.ts";
import type { RuntimeLabel } from "./labels.ts";
import { runtimeVersionOf } from "./runtime-script.ts";

/** What leads a request to one Runtime of a project, the live one or the candidate, and opens it. */
export const headersOf = (
  key: Redacted.Redacted,
  label: RuntimeLabel,
  { live }: { readonly live: boolean },
) => ({
  ...orderHeaders(key, runtimeVersionOf(label)),
  ...(!live && { [candidateHeaderName]: "1" }),
});

/** Opens the deployment API of a project's Runtime, the live one or the candidate. */
export const openRuntime = Effect.fnUntraced(function* (project: Project, database: string) {
  const key = yield* openKey(database);
  const url = yield* studioAddress(project);
  return (label: RuntimeLabel, { live }: { readonly live: boolean }) => {
    const asker = runtimeAsker({
      who: live ? "Pakshi's Runtime" : "The new version of Pakshi's Runtime",
      url,
      headers: Effect.map(key, (current) => headersOf(current, label, { live })),
    });
    return { ...deploymentCalls(asker), about: aboutRuntime(asker) };
  };
});
export type OpenRuntime = Effect.Success<ReturnType<typeof openRuntime>>;
export type RuntimeClient = ReturnType<OpenRuntime>;
