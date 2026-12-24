import type { DomainChange } from "@repo/cloud-contract";
import { Argument, Command } from "effect/cli";
import * as Effect from "effect/Effect";

import { findSite, site, type SiteFlags } from "./target.js";

/** Runs one of the commands on either host, and prints the site's addresses after it. */
const change = (action: DomainChange["action"], description: string) =>
  Command.make(action, { ...site, hostname: Argument.String("hostname") }, (input) =>
    Effect.tryPromise(async () => {
      const { hostname, ...options } = input;
      const found = await findSite(options);
      if (found.host === "cloud")
        return found.client.changeDomain(found.project, { action, hostname });
      const { attachHostname, chooseMainHostname, detachHostname } =
        await import("@repo/standalone");
      const run = { attach: attachHostname, main: chooseMainHostname, detach: detachHostname };
      return run[action]({ ...found, hostname });
    }).pipe(Effect.map((addresses) => console.log(JSON.stringify(addresses)))),
  ).pipe(Command.withDescription(description));

async function readAddresses(options: SiteFlags) {
  const found = await findSite(options);
  if (found.host === "cloud") return found.client.addresses(found.project);
  const { addresses } = await import("@repo/standalone");
  return addresses(found);
}

const status = Command.make("status", site, (options) =>
  Effect.tryPromise(async () => console.log(JSON.stringify(await readAddresses(options)))),
).pipe(Command.withDescription("Show the main address and the others"));

export const domain = Command.make("domain").pipe(
  Command.withDescription("Manage the hostnames of a site"),
  Command.withSubcommands([
    change(
      "attach",
      "Connect a hostname beside the others. Run it again if it prints pending or DNS records",
    ),
    change("main", "Choose the address for payment returns and links in email"),
    change("detach", "Disconnect one hostname"),
    status,
  ]),
);
