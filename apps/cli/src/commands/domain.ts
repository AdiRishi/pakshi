import type { ProjectDomain } from "@repo/cloud-contract";
import * as Site from "@repo/deploy";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { waitUntilDone } from "../cloud/wait.ts";
import { withSiteOrProject } from "../with-site.ts";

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

/** What somebody sets in their DNS. Only Pakshi Cloud asks for it, because the domain can be anywhere. */
const describeRecords = ({ hostname, state, problem, records }: ProjectDomain) =>
  [
    state === "unproven"
      ? `${hostname} isn't connected yet. Set these two records where the domain is managed, and run the same command again:`
      : `${hostname} is yours, but doesn't show the site yet. Cloudflare looks for the CNAME record, and then makes the certificate. Run the same command again in a few minutes. The records are:`,
    ...records.map(({ type, name, value }) => `  ${type}  ${name}  ${value}`),
    ...(problem === null ? [] : [`Cloudflare says: ${problem}`]),
  ].join("\n");

export const addDomain = Effect.fnUntraced(function* (input: {
  readonly hostname: string;
  readonly main: boolean;
}) {
  const hostname = yield* checkHostname(input.hostname);
  const isReady = (main: string) => `${hostname} shows the site. The main address is ${main}.`;
  return yield* withSiteOrProject(
    Effect.fnUntraced(function* ({ name }) {
      const data = yield* Site.addDomain(name, hostname, { main: input.main });
      const text = data.ready
        ? isReady(data.main)
        : `${hostname} is connected, but doesn't show the site yet. Cloudflare is still making its certificate. Run the same command again in a few minutes.`;
      return { text, data };
    }),
    Effect.fnUntraced(function* (project) {
      const domain = yield* project.cloud.domains.connect({
        params: { ...project.params, hostname },
        payload: { main: input.main },
      });
      const { address: main } = yield* waitUntilDone(project);
      const { state, problem, records } = domain;
      const ready = state === "ready";
      return {
        text: ready ? isReady(main) : describeRecords(domain),
        data: { hostname, ready, main, state, problem, records },
      };
    }),
  );
});

export const removeDomain = Effect.fnUntraced(function* (input: { readonly hostname: string }) {
  const hostname = yield* checkHostname(input.hostname);
  const { main } = yield* withSiteOrProject(
    ({ name }) => Site.removeDomain(name, hostname),
    (project) =>
      project.cloud.domains
        .remove({ params: { ...project.params, hostname } })
        .pipe(Effect.tap(waitUntilDone(project))),
  );
  return {
    text: `${hostname} is disconnected. The main address is ${main}.`,
    data: { hostname, main },
  };
});

export const listDomains = withSiteOrProject(
  ({ name }) => Site.readDomains(name),
  ({ cloud, params }) =>
    Effect.map(cloud.domains.list({ params }), ({ domains, ...found }) => ({
      ...found,
      domains: domains.map((domain) => ({ ...domain, ready: domain.state === "ready" })),
    })),
).pipe(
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
);
