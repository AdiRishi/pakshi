import type { organization } from "@repo/cloud-contract/organization";
import { workerCompatibility } from "@repo/definition/hosting";

import { version } from "../package.json" with { type: "json" };

export interface Organization {
  readonly name: string;
  readonly domains: readonly [string, ...string[]];
  readonly email: string;
  readonly look: { readonly [Key in keyof typeof organization.look]: `#${string}` };
}

interface Settings {
  readonly prefix: string;
  readonly account: string;
  readonly directory: string;
  readonly sitesDomain: string;
  readonly studioDomain: string;
  readonly domainsZone: string | null;
}

/** Public bindings only. Cloudflare takes the value of TOKEN separately. */
export function hostedWorkers(
  { prefix, account, directory, sitesDomain, studioDomain, domainsZone }: Settings,
  { name, domains, email, look: { accent, background, text: ink } }: Organization,
) {
  const installation = {
    prefix,
    directory,
    sitesDomain,
    studioDomain,
    domainsZone,
    edge: `${prefix}-edge`,
    sites: `${prefix}-sites`,
    runtimes: `${prefix}-runtimes`,
    siteCandidates: `${prefix}-site-candidates`,
    previews: `${prefix}-previews`,
    builds: `${prefix}-builds`,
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
    PREVIEWS: namespace(installation.previews),
  };
  const worker = installation.edge;
  const workflows = `${prefix}-workflows`;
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
        INSTALLATION: text(prefix),
        SITES_DOMAIN: text(sitesDomain),
        STUDIO_DOMAIN: text(studioDomain),
        EMAIL_DOMAIN: text(email.slice(email.lastIndexOf("@") + 1)),
        EMAIL: { type: "send-email" },
        USAGE: { type: "durable-object", worker, exportName: "Usage" },
        WORKFLOWS: { type: "workflow", name: workflows, worker, exportName: "ProjectWorkflow" },
      },
      exports: {
        Usage: { type: "durable-object", storage: "sqlite" },
        ProjectWorkflow: { type: "workflow", name: workflows },
      },
    },
  };
}
