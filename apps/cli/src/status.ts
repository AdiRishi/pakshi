import type { Deployment } from "@repo/cloud-contract";
import type { HealthProblem } from "@repo/studio-contract/site";
import { Command } from "effect/cli";
import * as Effect from "effect/Effect";

import { findSite, site } from "./target.js";

/** Lists what needs a person. Returns whether there was anything. */
export function printProblems(problems: readonly HealthProblem[], print: (line: string) => void) {
  if (!problems.length) print("No problems.");
  for (const { module, for: reader, message = "" } of problems) {
    const text = message instanceof Object ? message.en : message;
    print(`${reader === "operator" ? "For you" : "For staff"} (${module}): ${text}`);
  }
  return problems.length > 0;
}

const age = (since: number) => {
  const seconds = Math.round((Date.now() - since) / 1000);
  return seconds < 120 ? `${seconds} s` : `${Math.round(seconds / 60)} minutes`;
};

/** Says how a deployment goes that somebody else may have started. Returns whether it failed. */
function printDeployment({ startedAt, endedAt, step, error }: Deployment) {
  if (endedAt === null) console.log(`A deployment is running, for ${age(startedAt)}. ${step}`);
  else if (error !== null) console.log(`The last deployment failed ${age(endedAt)} ago. ${error}`);
  return error !== null;
}

export const status = Command.make("status", site, (options) =>
  Effect.tryPromise(async () => {
    const found = await findSite(options);
    const { problems, deployment } =
      found.host === "cloud"
        ? await found.client.status(found.project)
        : {
            problems: await (await import("@repo/standalone")).readStatus(found),
            deployment: null,
          };
    const failed = deployment && printDeployment(deployment);
    if (printProblems(problems, console.log) || failed) process.exitCode = 1;
  }),
).pipe(
  Command.withDescription(
    "List what needs you or the staff of a live site. Exits with 1 if there is anything",
  ),
);
