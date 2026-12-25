import * as Site from "@repo/deploy";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { withSite } from "../with-site.ts";

export class HostnameRefused extends Schema.TaggedError<
  HostnameRefused,
  { readonly brand: unique symbol }
>("@pakshi/cli/HostnameRefused")("HostnameRefused", { message: Schema.String }) {}

const checkHostname = (hostname: string) =>
  Schema.decodeEffect(Site.Hostname)(hostname.toLowerCase()).pipe(
    Effect.mapError(
      ({ message }) =>
        new HostnameRefused({ message: `${hostname} can't be connected. ${message}.` }),
    ),
  );

export const addDomain = (input: { readonly hostname: string; readonly main: boolean }) =>
  withSite(({ name }) =>
    Effect.gen(function* () {
      const hostname = yield* checkHostname(input.hostname);
      const data = yield* Site.addDomain(name, hostname, { main: input.main });
      const text = data.ready
        ? `${hostname} shows the site. The main address is ${data.main}.`
        : `${hostname} is connected, but doesn't show the site yet. Cloudflare is still making its certificate. Run the same command again in a few minutes.`;
      return { text, data };
    }),
  );

export const removeDomain = (input: { readonly hostname: string }) =>
  withSite(({ name }) =>
    Effect.gen(function* () {
      const data = yield* Site.removeDomain(name, yield* checkHostname(input.hostname));
      const text = `${data.hostname} is disconnected. The main address is ${data.main}.`;
      return { text, data };
    }),
  );

export const listDomains = withSite(({ name }) =>
  Site.readDomains(name).pipe(
    Effect.map((data) => ({
      text: [
        `${data.address}${data.main === data.address ? " (main)" : ""}`,
        ...data.domains.map(
          ({ hostname, main, ready }) =>
            `https://${hostname}${main ? " (main)" : ""}${ready ? "" : " (doesn't show the site yet)"}`,
        ),
      ].join("\n"),
      data,
    })),
  ),
);
