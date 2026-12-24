import { Command } from "effect/cli";
import * as Effect from "effect/Effect";

import { target } from "./target.js";

/** Lists what needs a person. Returns whether there was anything. */
export async function printStatus(
  { accountId, name }: { accountId: string; name: string },
  print: (line: string) => void,
) {
  const { readStatus } = await import("@repo/standalone");
  const problems = await readStatus({ accountId, name });
  if (!problems.length) print("No problems.");
  for (const { module, for: reader, message = "" } of problems) {
    const text = message instanceof Object ? message.en : message;
    print(`${reader === "operator" ? "For you" : "For staff"} (${module}): ${text}`);
  }
  return problems.length > 0;
}

export const status = Command.make("status", target, (site) =>
  Effect.tryPromise(async () => {
    if (await printStatus(site, console.log)) process.exitCode = 1;
  }),
).pipe(
  Command.withDescription(
    "List what needs you or the staff of a live standalone site. Exits with 1 if there is anything",
  ),
);
