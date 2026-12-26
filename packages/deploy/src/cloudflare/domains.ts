import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { at, call, orNull } from "./client.ts";
import { CloudflareError } from "./errors.ts";

const permission = "Workers Scripts: Edit";
const Domain = Schema.Struct({
  id: Schema.String,
  hostname: Schema.String,
  service: Schema.String,
  zone_name: Schema.String,
});
export type Domain = typeof Domain.Type;

/** The hostnames of a Worker, also those that somebody connected in the dashboard. */
export const listDomains = Effect.fn("listDomains")(function* (worker: string) {
  const { id } = yield* Account;
  return yield* call({
    doing: "list the domains",
    permission,
    method: "GET",
    path: at`/accounts/${id}/workers/domains`,
    query: { service: worker },
    answer: Schema.Array(Domain),
  });
});

const zoneUnknown = 10082;

/** Cloudflare makes the DNS record and the certificate. It refuses a hostname that is in use. */
export const connectDomain = Effect.fn("connectDomain")(function* (
  hostname: string,
  worker: string,
) {
  const { id } = yield* Account;
  return yield* call({
    doing: `connect ${hostname}`,
    permission,
    method: "PUT",
    path: at`/accounts/${id}/workers/domains`,
    body: { hostname, service: worker, environment: "production" },
    answer: Domain,
  }).pipe(
    Effect.mapError((error) =>
      error._tag === "CloudflareError" && error.codes.includes(zoneUnknown)
        ? new CloudflareError({
            doing: error.doing,
            status: error.status,
            codes: error.codes,
            detail:
              "This account doesn't have its domain. Add the domain to the account in the Cloudflare dashboard first.",
          })
        : error,
    ),
  );
});

export const disconnectDomain = Effect.fn("disconnectDomain")(function* (domain: Domain) {
  const { id } = yield* Account;
  yield* orNull(
    call({
      doing: `disconnect ${domain.hostname}`,
      permission,
      method: "DELETE",
      path: at`/accounts/${id}/workers/domains/${domain.id}`,
      answer: Schema.Unknown,
    }),
  );
});

export const findNameServers = Effect.fn("findNameServers")(function* (zone: string) {
  const { id } = yield* Account;
  const [found] = yield* call({
    doing: `look up the zone ${zone}`,
    permission: "Zone: Read",
    method: "GET",
    path: at`/zones`,
    query: { name: zone, "account.id": id },
    answer: Schema.Array(
      Schema.Struct({ name_servers: Schema.optionalKey(Schema.Array(Schema.String)) }),
    ),
  });
  return found?.name_servers ?? [];
});
