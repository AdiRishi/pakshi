import { listSubdomains } from "@distilled.cloud/cloudflare/email-sending";
import { listZones } from "@distilled.cloud/cloudflare/zones";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { call } from "./client.ts";

/** The zone of the account that has this name, or `null`. A subdomain is in the zone of its parent. */
export const findZone = Effect.fn("findZone")(function* (name: string) {
  const { id } = yield* Account;
  const [found] = yield* call({
    doing: `look up the domain ${name}`,
    permission: "Zone: Read",
    operation: Effect.map(listZones({ name, account: { id } }), (page) => page.result),
    answer: Schema.Array(Schema.Struct({ id: Schema.String })),
  });
  return found?.id ?? null;
});

/** The domains in a zone that Email Service sends from. The zone's own is among them, if it does. */
export const listSendingDomains = Effect.fn("listSendingDomains")(function* (zone: string) {
  const domains = yield* call({
    doing: "say which domains can send email",
    permission: "Email Sending: Read",
    operation: Effect.map(listSubdomains({ zoneId: zone }), (page) => page.result),
    answer: Schema.Array(Schema.Struct({ name: Schema.String, enabled: Schema.Boolean })),
  });
  return domains.flatMap(({ name, enabled }) => (enabled ? [name] : []));
});
