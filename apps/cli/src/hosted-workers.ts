import { Installation } from "@repo/cloud-contract/installation";
import * as Schema from "effect/Schema";

export const InstallationName = Schema.String.check(Schema.isPattern(/^[a-z0-9]{1,17}$/u));

// Keep the binding name used by installed engines so the CLI can read their settings.
export const installationSettingsBinding = "ORGANIZATION";

const color = Schema.TemplateLiteral(["#", Schema.String]).check(
  Schema.isPattern(/^#[0-9a-f]{6}$/iu),
);
export const InstallationSettings = Schema.Struct({
  turnstile: Schema.optionalKey(Schema.Boolean),
  name: Schema.NonEmptyString.check(Schema.isMaxLength(60), Schema.isPattern(/^[^<>\r\n]+$/u)),
  domains: Schema.Union([Schema.NonEmptyArray(Schema.String), Schema.Literal("anyone")]),
  email: Schema.String,
  look: Schema.Struct({ accent: color, background: color, text: color }),
});
export type InstallationSettings = typeof InstallationSettings.Type;

export const outboundName = (prefix: string) => `${prefix}-outbound`;

export const namesFor = (prefix: string) => ({
  edge: `${prefix}-edge`,
  sites: `${prefix}-sites`,
  runtimes: `${prefix}-runtimes`,
  siteCandidates: `${prefix}-site-candidates`,
  previews: `${prefix}-previews`,
  builds: `${prefix}-builds`,
});

export function networkNames(
  prefix: string,
  sitesDomain: string,
  hostname: string,
  customerDomains: boolean,
) {
  const wildcard = `*.${sitesDomain}`;
  const { edge } = namesFor(prefix);
  return {
    sender: `mail.${sitesDomain}`,
    customers: `customers--domains.${sitesDomain}`,
    wildcard,
    routes: [
      { id: "WebsiteBypass", pattern: `${hostname}/*` },
      { id: "SitesRoute", pattern: `${wildcard}/*`, script: edge },
      ...(customerDomains ? [{ id: "CustomerRoute", pattern: "*/*", script: edge }] : []),
    ],
  };
}

export const HostedInput = Schema.Struct({
  account: Schema.String,
  installation: Installation,
  installationSettings: InstallationSettings,
  engine: Schema.String,
  edge: Schema.String,
  assets: Schema.String,
});
