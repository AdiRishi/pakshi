import { FallbackOrigin } from "@alchemy.run/cloudflare/CustomHostname/FallbackOrigin";
import { Record } from "@alchemy.run/cloudflare/DNS/Record";
import { SendingSubdomain } from "@alchemy.run/cloudflare/Email/SendingSubdomain";
import { WorkerRoute } from "@alchemy.run/cloudflare/Workers/Route";
import { adopt } from "alchemy/AdoptPolicy";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";

import { networkNames } from "../hosted-workers.ts";
import type { Request } from "./contract.ts";

// Alchemy can resolve a stable zoneId before a missing record or route has been restored.
const zoneAfter = (resource: Record | FallbackOrigin | WorkerRoute) =>
  Output.map(Output.of(resource), ({ zoneId }: { zoneId: string }) => zoneId);

type Network = Omit<Extract<Request, { stack: "network" }>, "kind" | "account" | "stack">;

export function network(input: Network) {
  const { name, zoneId, sitesDomain, hostname, customerDomains } = input;
  const { wildcard, customers, sender, routes } = networkNames(
    name,
    sitesDomain,
    hostname,
    customerDomains,
  );
  const checked = (key: string) => adopt(input.existing.includes(key));
  // Alchemy otherwise replaces an absent DNS comment with its own on adoption.
  const address = { type: "AAAA", content: "100::", proxied: true, comment: "" } as const;

  return Effect.gen(function* () {
    const sites = yield* Record("SitesAddress", { ...address, zoneId, name: wildcard }).pipe(
      checked(wildcard),
    );
    let zone = zoneAfter(sites);
    if (customerDomains) {
      const origin = yield* Record("CustomerAddress", {
        ...address,
        zoneId: zone,
        name: customers,
      }).pipe(checked(customers));
      const fallback = yield* FallbackOrigin("CustomerOrigin", {
        zoneId: zoneAfter(origin),
        origin: origin.name,
      }).pipe(checked("fallback"));
      zone = zoneAfter(fallback);
    }

    // The website must bypass the edge before the wildcard starts serving traffic.
    for (const { id, ...props } of routes) {
      const connected = yield* WorkerRoute(id, { zoneId: zone, ...props }).pipe(
        checked(props.pattern),
      );
      zone = zoneAfter(connected);
    }
    yield* SendingSubdomain("Mail", { zoneId: zone, name: sender }).pipe(checked(sender));
  });
}
