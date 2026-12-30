import {
  createCustomHostname,
  deleteCustomHostname,
  editCustomHostname,
  listCustomHostnames,
} from "@distilled.cloud/cloudflare/custom-hostnames";
import { call, orNull } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

// Cloudflare for SaaS: hostnames of customers whose DNS leads into the zone of the platform.
// https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/

const permission = "SSL and Certificates: Edit";

const CustomHostname = Schema.Struct({
  id: Schema.String,
  hostname: Schema.String,
  status: Schema.String,
  verification_errors: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
  ssl: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        status: Schema.String,
        validation_errors: Schema.optional(
          Schema.NullOr(Schema.Array(Schema.Struct({ message: Schema.String }))),
        ),
      }).pipe(Schema.encodeKeys({ validation_errors: "validationErrors" })),
    ),
  ),
}).pipe(Schema.encodeKeys({ verification_errors: "verificationErrors" }));
export type CustomHostname = typeof CustomHostname.Type;

/** Cloudflare proves to the certificate authority over HTTP that the hostname leads here. */
const ssl = { method: "http", type: "dv", settings: { minTlsVersion: "1.2" } };

export const findHostname = Effect.fn("findHostname")(function* (zone: string, hostname: string) {
  const [found] = yield* call({
    doing: `look for the domain ${hostname}`,
    permission,
    operation: Effect.map(
      listCustomHostnames({ zoneId: zone, hostname: { exact: hostname } }),
      (page) => page.result,
    ),
    answer: Schema.Array(CustomHostname),
  });
  return found ?? null;
});

const hostnamesAtOnce = 50;

/** All hostnames of customers in the zone. Cloudflare gives them by numbered pages. */
export const listHostnames = Effect.fn("listHostnames")(function* (zone: string) {
  const all: string[] = [];
  for (let page = 1; ; page += 1) {
    const found = yield* call({
      doing: "list the domains of customers",
      permission,
      operation: Effect.map(
        listCustomHostnames({ zoneId: zone, page, perPage: hostnamesAtOnce }),
        (response) => response.result,
      ),
      answer: Schema.Array(CustomHostname),
    });
    all.push(...found.map(({ hostname }) => hostname));
    if (found.length < hostnamesAtOnce) return all;
  }
});

export const createHostname = (zone: string, hostname: string) =>
  call({
    doing: `add the domain ${hostname}`,
    permission,
    operation: createCustomHostname({ zoneId: zone, hostname, ssl }),
    answer: CustomHostname,
  });

/** Lets Cloudflare look again. It gives up by itself after a week. */
export const checkHostnameAgain = (zone: string, { id, hostname }: CustomHostname) =>
  call({
    doing: `look at the domain ${hostname} again`,
    permission,
    operation: editCustomHostname({ zoneId: zone, customHostnameId: id, ssl }),
    answer: CustomHostname,
  });

export const deleteHostname = (zone: string, { id, hostname }: CustomHostname) =>
  orNull(
    call({
      doing: `delete the domain ${hostname}`,
      permission,
      operation: deleteCustomHostname({ zoneId: zone, customHostnameId: id }),
      answer: Schema.Unknown,
    }),
  );
