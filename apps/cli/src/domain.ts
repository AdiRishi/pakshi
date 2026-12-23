import type { manageDomain } from "@repo/standalone";
import { Argument, Command, Flag } from "effect/cli";
import * as Effect from "effect/Effect";

import { target } from "./release.js";

const options = { ...target, hostname: Argument.String("hostname") };

function run(input: Parameters<typeof manageDomain>[0]) {
  return Effect.tryPromise(async () => {
    const { manageDomain } = await import("@repo/standalone");
    console.log(JSON.stringify(await manageDomain(input)));
  });
}

const attach = Command.make(
  "attach",
  { ...options, zoneId: Flag.String("zone-id").pipe(Flag.withDescription("Cloudflare zone ID")) },
  (input) => run({ ...input, action: "attach" }),
).pipe(Command.withDescription("Connect an unused subdomain in the site's Cloudflare account"));

const status = Command.make("status", options, (input) => run({ ...input, action: "status" })).pipe(
  Command.withDescription("Check the hostname and certificate"),
);

const detach = Command.make("detach", options, (input) => run({ ...input, action: "detach" })).pipe(
  Command.withDescription("Disconnect the custom hostname and keep the workers.dev site"),
);

export const domain = Command.make("domain").pipe(
  Command.withDescription("Manage the standalone site's custom hostname"),
  Command.withSubcommands([attach, status, detach]),
);
