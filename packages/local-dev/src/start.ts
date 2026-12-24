import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** The last line that `pakshi dev` prints once the site is ready. */
const readReady = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      site: Schema.NonEmptyString,
      staff: Schema.NonEmptyString,
      headerFile: Schema.NonEmptyString,
      inviteFile: Schema.optionalKey(Schema.NonEmptyString),
    }),
  ),
);

/** Runs `pakshi dev`, or a script that does, in a process of its own until the site is ready. */
export async function start(
  command: string,
  args: readonly string[],
  options: { readonly cwd?: string; readonly env?: NodeJS.ProcessEnv } = {},
) {
  // The site stops when this channel closes, so it never outlives a process that was killed.
  const cli = spawn(command, args, { ...options, stdio: ["ignore", "pipe", "inherit", "ipc"] });
  const closed = once(cli, "close");
  const output: string[] = [];
  if (cli.stdout)
    for await (const line of createInterface({ input: cli.stdout })) {
      const ready = readReady(line);
      if (Option.isNone(ready)) {
        output.push(line);
        continue;
      }
      // The site would wait for a reader once the pipe is full.
      cli.stdout.resume();
      const header = await readFile(ready.value.headerFile, "utf8");
      return {
        ...ready.value,
        /** The operator's `Authorization` header for the staff API. */
        authorization: header.replace("Authorization: ", "").trim(),
        stop: async () => {
          cli.kill("SIGINT");
          await closed;
        },
      };
    }
  throw new Error(`The site did not start.\n${output.join("\n")}`);
}
