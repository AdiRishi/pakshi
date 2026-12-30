import type { Installation } from "@repo/cloud-contract/installation";
import { workerCompatibility } from "@repo/definition/hosting";
import * as Schema from "effect/Schema";

import { version } from "../package.json" with { type: "json" };

export const InstallationName = Schema.String.check(Schema.isPattern(/^[a-z0-9]{1,17}$/u));

const color = Schema.TemplateLiteral(["#", Schema.String]).check(
  Schema.isPattern(/^#[0-9a-f]{6}$/iu),
);
export const Organization = Schema.Struct({
  name: Schema.NonEmptyString.check(Schema.isMaxLength(60), Schema.isPattern(/^[^<>\r\n]+$/u)),
  domains: Schema.NonEmptyArray(Schema.String),
  email: Schema.String,
  look: Schema.Struct({ accent: color, background: color, text: color }),
});
export type Organization = typeof Organization.Type;

export const outboundName = (prefix: string) => `${prefix}-outbound`;

export const namesFor = (prefix: string) => ({
  edge: `${prefix}-edge`,
  sites: `${prefix}-sites`,
  runtimes: `${prefix}-runtimes`,
  siteCandidates: `${prefix}-site-candidates`,
  previews: `${prefix}-previews`,
  builds: `${prefix}-builds`,
});

type Settings = Omit<Installation, keyof ReturnType<typeof namesFor>> & {
  readonly account: string;
};

/** Public bindings only. Cloudflare takes the value of TOKEN separately. */
export function hostedWorkers(
  {
    prefix,
    account,
    directory,
    sitesDomain,
    domainsZone,
    visitsWorker = null,
    approvedRuntimeAdditions = [],
  }: Settings,
  { name, domains, email, look: { accent, background, text: ink } }: Organization,
) {
  const installation: Installation = {
    prefix,
    approvedRuntimeAdditions,
    visitsWorker,
    directory,
    sitesDomain,
    domainsZone,
    ...namesFor(prefix),
  };
  const common = {
    ...workerCompatibility,
    workersDev: false,
    previewUrls: false,
    manifest: { type: "partial", mainModule: "index.js", modules: {} },
  };
  const namespace = (namespace: string) => ({ type: "dispatch-namespace", namespace });
  const text = (value: string) => ({ type: "text", value });
  const bindings = {
    DIRECTORY: { type: "kv", id: directory },
    BUILDS: { type: "r2", name: installation.builds },
    SITES: namespace(installation.sites),
    RUNTIMES: namespace(installation.runtimes),
    SITE_CANDIDATES: namespace(installation.siteCandidates),
  };
  const worker = installation.edge;
  const workflows = `${prefix}-workflows`;
  const backups = `${prefix}-backups`;
  return {
    config: {
      producer: { name: "pakshi", version },
      settings: { accountId: account },
      buildContext: { isPreview: false },
    },
    engine: {
      ...common,
      name: `${prefix}-engine`,
      assets: { runWorkerFirst: true },
      env: {
        ...bindings,
        ACCOUNT: text(account),
        INSTALLATION: { type: "json", value: installation },
        ORGANIZATION: {
          type: "json",
          value: { name, domains, email, look: { accent, background, text: ink } },
        },
        TOKEN: { type: "secret" },
        ASSETS: { type: "assets" },
      },
    },
    edge: {
      ...common,
      name: worker,
      env: {
        ...bindings,
        PREVIEWS: {
          ...namespace(installation.previews),
          outbound: { worker: outboundName(prefix) },
        },
        INSTALLATION: text(prefix),
        SITES_DOMAIN: text(sitesDomain),
        EMAIL_DOMAIN: text(email.slice(email.lastIndexOf("@") + 1)),
        EMAIL: { type: "send-email" },
        USAGE: { type: "durable-object", worker, exportName: "Usage" },
        BACKUPS: { type: "workflow", name: backups, worker, exportName: "NightlyBackup" },
        WORKFLOWS: { type: "workflow", name: workflows, worker, exportName: "ProjectWorkflow" },
      },
      exports: {
        Usage: { type: "durable-object", storage: "sqlite" },
        NightlyBackup: { type: "workflow", name: backups },
        ProjectWorkflow: { type: "workflow", name: workflows },
      },
    },
  };
}
