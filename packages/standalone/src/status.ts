import { HealthProblem } from "@repo/studio-contract";
import type * as Studio from "@repo/studio-contract/site";
import * as Schema from "effect/Schema";

import type { Target } from "./ledger.ts";
import { openRuntime, workerHost } from "./workers.ts";

const decode = Schema.decodeUnknownSync(Schema.Array(HealthProblem));

/** Asks the live Runtime what needs a person, with the messages meant for the operator. */
export async function readStatus(
  target: Target,
  host = workerHost,
): Promise<readonly Studio.HealthProblem[]> {
  using resources = new DisposableStack();
  const { staff, headers } = await openRuntime(resources, target, host);
  const response = await host.fetch(new URL("/api/jobs/health", staff), {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: "null",
    redirect: "error",
  });
  if (!response.ok)
    throw new Error(`The Runtime could not report its health (HTTP ${response.status}).`);
  return decode(await response.json());
}
