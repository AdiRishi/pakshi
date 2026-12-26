import { addressAt } from "@repo/cloud-contract/project-name";
import { listSendingDomains } from "@repo/deploy";
import { at, call, orNull } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { occupied, type zonesOfToken } from "./account.ts";
import { HostError } from "./questions.ts";

const Route = Schema.Struct({ pattern: Schema.String, script: Schema.NullishOr(Schema.String) });
const Record = Schema.Struct({
  type: Schema.String,
  content: Schema.String,
  proxied: Schema.Boolean,
});

export const checkDomain = Effect.fnUntraced(function* (
  zones: Effect.Success<typeof zonesOfToken>["zones"],
  sitesDomain: string,
  prefix: string,
  updating: boolean,
) {
  const zone = zones
    .filter(({ name }) => `.${sitesDomain}`.endsWith(`.${name}`))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (!zone)
    return yield* new HostError({
      message: `The token has no active zone for ${sitesDomain}. Check the domain and the account.`,
    });
  const root = at`/zones/${zone.id}`;
  const routes = at`${root}/workers/routes`;
  const records = at`${root}/dns_records`;
  const fallback = at`${root}/custom_hostnames/fallback_origin`;
  const hostname = new URL(addressAt("pakshi", sitesDomain)).hostname;
  const sender = `mail.${sitesDomain}`;
  const wildcard = `*.${sitesDomain}`;
  const edge = `${prefix}-edge`;
  const customers = `customers--domains.${sitesDomain}`;
  const dedicated = zone.name === sitesDomain;

  const recordsAt = (name: string) =>
    call({
      doing: `check the DNS records for ${name}`,
      permission: "DNS: Edit",
      method: "GET",
      path: records,
      query: { name },
      answer: Schema.Array(Record),
    });
  const { known, mail, origin } = yield* Effect.all(
    {
      known: call({
        doing: "check which Workers answer on this domain",
        permission: "Workers Routes: Edit",
        method: "GET",
        path: routes,
        answer: Schema.Array(Route),
      }),
      mail: listSendingDomains(zone.id),
      origin: dedicated
        ? orNull(
            call({
              doing: "check Cloudflare for SaaS",
              permission: "SSL and Certificates: Edit",
              method: "GET",
              path: fallback,
              answer: Schema.NullOr(Schema.Struct({ origin: Schema.String })),
            }),
          ).pipe(
            Effect.catchTag("SignInNeeded", () =>
              Effect.fail(
                new HostError({
                  message:
                    "Enable Cloudflare for SaaS on this zone and give the token SSL and Certificates edit access.",
                }),
              ),
            ),
          )
        : Effect.succeed(null),
    },
    { concurrency: 3 },
  );
  if (origin && (!updating || origin.origin !== customers)) return yield* occupied(origin.origin);
  if (!updating && ((yield* recordsAt(hostname)).length || mail.includes(sender)))
    return yield* occupied(sitesDomain);

  const record = Effect.fnUntraced(function* (name: string) {
    const found = yield* recordsAt(name);
    if (found.length) {
      if (
        !updating ||
        found.some((entry) => entry.type !== "AAAA" || entry.content !== "100::" || !entry.proxied)
      )
        return yield* occupied(name);
      return Effect.void;
    }
    return call({
      doing: `add a DNS record for ${name}`,
      permission: "DNS: Edit",
      method: "POST",
      path: records,
      body: { name, type: "AAAA", content: "100::", proxied: true },
      answer: Schema.Unknown,
    });
  });
  const addresses = yield* Effect.forEach(dedicated ? [wildcard, customers] : [wildcard], record);
  const missing: { pattern: string; script?: string }[] = [];
  for (const pattern of [`${hostname}/*`, `${wildcard}/*`, ...(dedicated ? ["*/*"] : [])]) {
    const script = pattern === `${hostname}/*` ? null : edge;
    const existing = known.find((route) => route.pattern === pattern);
    if (existing) {
      if (!updating || (existing.script ?? null) !== script) return yield* occupied(pattern);
    } else missing.push({ pattern, ...(script && { script }) });
  }

  const connect = Effect.gen(function* () {
    for (const address of addresses) yield* address;
    if (dedicated && !origin)
      yield* call({
        doing: "set the destination for customer domains",
        permission: "SSL and Certificates: Edit",
        method: "PUT",
        path: fallback,
        body: { origin: customers },
        answer: Schema.Unknown,
      });
    // A route without a Worker gives the website's custom domain priority over the wildcard.
    for (const route of missing)
      yield* call({
        doing: `connect ${route.pattern}`,
        permission: "Workers Routes: Edit",
        method: "POST",
        path: routes,
        body: route,
        answer: Schema.Unknown,
      });
    if (!mail.includes(sender))
      yield* call({
        doing: `allow email from ${sender}`,
        permission: "Email Sending: Edit",
        method: "POST",
        path: at`${root}/email/sending/subdomains`,
        body: { name: sender },
        answer: Schema.Unknown,
      });
  });
  return { hostname, domainsZone: dedicated ? zone.id : null, connect };
});
