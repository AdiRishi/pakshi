import { getFallbackOrigin } from "@distilled.cloud/cloudflare/custom-hostnames";
import { listRecords } from "@distilled.cloud/cloudflare/dns";
import { listRoutes } from "@distilled.cloud/cloudflare/workers";
import { addressAt } from "@repo/cloud-contract/project-name";
import { listSendingDomains } from "@repo/deploy";
import { call, orNull } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { networkNames } from "../hosted-workers.ts";
import { occupied, type zonesOfToken } from "./account.ts";
import { HostError } from "./questions.ts";

const Route = Schema.Struct({
  pattern: Schema.String,
  script: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
const Record = Schema.Struct({
  type: Schema.String,
  content: Schema.String,
  proxied: Schema.Boolean,
});

export const hostingDomain = Effect.fnUntraced(function* (
  zones: Effect.Success<ReturnType<typeof zonesOfToken>>["zones"],
  sitesDomain: string,
  withoutCustomerDomains: boolean,
) {
  const zone = zones
    .filter(({ name }) => `.${sitesDomain}`.endsWith(`.${name}`))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (!zone)
    return yield* new HostError({
      message: `Your Cloudflare sign-in has no active zone for ${sitesDomain}. Check the domain and the account.`,
    });
  return {
    zone,
    hostname: new URL(addressAt("pakshi", sitesDomain)).hostname,
    domainsZone: zone.name === sitesDomain && !withoutCustomerDomains ? zone.id : null,
    sitesDomain,
  };
});

export const checkDomain = Effect.fnUntraced(function* (
  { zone, hostname, sitesDomain, domainsZone }: Effect.Success<ReturnType<typeof hostingDomain>>,
  prefix: string,
  updating: boolean,
) {
  const zoneId = zone.id;
  const customerDomains = domainsZone !== null;
  const { sender, wildcard, customers, routes } = networkNames(
    prefix,
    sitesDomain,
    hostname,
    customerDomains,
  );

  const recordsAt = (name: string) =>
    call({
      doing: `check the DNS records for ${name}`,
      permission: "DNS: Edit",
      operation: Effect.map(listRecords({ zoneId, name: { exact: name } }), (page) => page.result),
      answer: Schema.Array(Record),
    });
  const { known, mail, origin } = yield* Effect.all(
    {
      known: call({
        doing: "check which Workers answer on this domain",
        permission: "Workers Routes: Edit",
        operation: Effect.map(listRoutes({ zoneId }), (page) => page.result),
        answer: Schema.Array(Route),
      }),
      mail: listSendingDomains(zoneId),
      origin: customerDomains
        ? orNull(
            call({
              doing: "check Cloudflare for SaaS",
              permission: "SSL and Certificates: Edit",
              operation: getFallbackOrigin({ zoneId }),
              answer: Schema.NullOr(Schema.Struct({ origin: Schema.String })),
            }),
          ).pipe(
            Effect.mapError((error) =>
              error._tag === "SignInNeeded"
                ? new HostError({
                    message:
                      "Enable Cloudflare for SaaS on this zone and give the token SSL and Certificates edit access.",
                  })
                : error,
            ),
          )
        : Effect.succeed(null),
    },
    { concurrency: 3 },
  );
  if (origin && (!updating || origin.origin !== customers)) return yield* occupied(origin.origin);
  if (!updating && ((yield* recordsAt(hostname)).length || mail.includes(sender)))
    return yield* occupied(sitesDomain);

  const existing: string[] = [];
  if (origin) existing.push("fallback");
  if (mail.includes(sender)) existing.push(sender);
  for (const name of customerDomains ? [wildcard, customers] : [wildcard]) {
    const found = yield* recordsAt(name);
    if (!found.length) continue;
    if (
      !updating ||
      found.some((entry) => entry.type !== "AAAA" || entry.content !== "100::" || !entry.proxied)
    )
      return yield* occupied(name);
    existing.push(name);
  }
  for (const { pattern, script } of routes) {
    const route = known.find((item) => item.pattern === pattern);
    if (!route) continue;
    if (!updating || (route.script ?? undefined) !== script) return yield* occupied(pattern);
    existing.push(pattern);
  }
  return { zoneId, sitesDomain, hostname, customerDomains, existing };
});
