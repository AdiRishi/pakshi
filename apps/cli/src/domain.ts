import { Argument, Command } from "effect/cli";
import * as Effect from "effect/Effect";

import { target } from "./target.js";

const site = { ...target, hostname: Argument.String("hostname") };
const print = (addresses: { readonly main: string; readonly others: readonly string[] }) =>
  console.log(JSON.stringify(addresses));

const attach = Command.make("attach", site, (input) =>
  Effect.tryPromise(async () => {
    const { attachHostname } = await import("@repo/standalone");
    print(await attachHostname(input));
  }),
).pipe(Command.withDescription("Connect a hostname in the site's account beside the others"));

const main = Command.make("main", site, (input) =>
  Effect.tryPromise(async () => {
    const { chooseMainHostname } = await import("@repo/standalone");
    print(await chooseMainHostname(input));
  }),
).pipe(Command.withDescription("Choose the address for payment returns and links in email"));

const detach = Command.make("detach", site, (input) =>
  Effect.tryPromise(async () => {
    const { detachHostname } = await import("@repo/standalone");
    print(await detachHostname(input));
  }),
).pipe(Command.withDescription("Disconnect one hostname"));

const status = Command.make("status", target, (input) =>
  Effect.tryPromise(async () => {
    const { addresses } = await import("@repo/standalone");
    print(await addresses(input));
  }),
).pipe(Command.withDescription("Show the main address and the others"));

export const domain = Command.make("domain").pipe(
  Command.withDescription("Manage the standalone site's hostnames"),
  Command.withSubcommands([attach, main, detach, status]),
);
