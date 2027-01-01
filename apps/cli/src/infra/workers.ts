import * as Cloudflare from "@alchemy.run/cloudflare";
import type { Installation } from "@repo/cloud-contract/installation";
import { burstBindings } from "@repo/cloud-contract/traffic";
import { workerCompatibility } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";

import { type HostedInput, installationSettingsBinding, outboundName } from "../hosted-workers.ts";

const { DispatchNamespace, Get } = Cloudflare.WorkersForPlatforms;

const common = {
  bundle: false,
  workersDev: false,
  compatibility: {
    date: workerCompatibility.compatibilityDate,
    flags: workerCompatibility.compatibilityFlags,
  },
  observability: { enabled: false },
} satisfies Cloudflare.WorkerProps;

const bindings = (installation: Installation) => ({
  DIRECTORY: Cloudflare.KV.Namespace.lookup({ namespaceId: installation.directory }),
  BUILDS: Cloudflare.R2.Bucket.lookup({ name: installation.builds }),
  SITES: DispatchNamespace.lookup({ name: installation.sites }),
  RUNTIMES: DispatchNamespace.lookup({ name: installation.runtimes }),
  SITE_CANDIDATES: DispatchNamespace.lookup({ name: installation.siteCandidates }),
});

export const buildEngine = Effect.fnUntraced(function* (input: typeof HostedInput.Type) {
  yield* Cloudflare.Worker("Engine", {
    ...common,
    name: `${input.installation.prefix}-engine`,
    main: input.engine,
    assets: { directory: input.assets, runWorkerFirst: true },
    // Alchemy deletes secrets it managed when a later upload omits them. TOKEN stays external.
    env: {
      ...bindings(input.installation),
      USAGE: Cloudflare.DurableObject("InstallationUsage", { storage: "sqlite" }),
      INDEXES: Cloudflare.AI.SearchNamespace.lookup({ name: "default" }),
      ACCOUNT: input.account,
      INSTALLATION: input.installation,
      [installationSettingsBinding]: input.installationSettings,
    },
  });
});

export const buildEdge = Effect.fnUntraced(function* (input: typeof HostedInput.Type) {
  const { prefix, edge, sitesDomain, previews } = input.installation;
  const { email } = input.installationSettings;
  yield* Cloudflare.Worker("Edge", {
    ...common,
    name: edge,
    main: input.edge,
    env: {
      ...bindings(input.installation),
      TRAFFIC: input.installation.traffic ?? "observe",
      ...Object.fromEntries(
        burstBindings(input.installation.directory).map(({ name, ...options }) => [
          name,
          Cloudflare.RateLimit(name, options),
        ]),
      ),
      PREVIEWS: Get(DispatchNamespace.lookup({ name: previews }), {
        outbound: Cloudflare.Worker.lookup({ name: outboundName(prefix) }),
      }),
      INSTALLATION: prefix,
      SITES_DOMAIN: sitesDomain,
      EMAIL_DOMAIN: email.slice(email.lastIndexOf("@") + 1),
      EMAIL: yield* Cloudflare.Email.SendEmail("EMAIL"),
      WORKFLOW_USAGE: Cloudflare.WorkerEntrypoint(
        Cloudflare.Worker.lookup({ name: prefix + "-engine" }),
        "HostedWorkflows",
      ),
      MAIL: Cloudflare.WorkerEntrypoint(
        Cloudflare.Worker.lookup({ name: prefix + "-engine" }),
        "HostedMail",
      ),
      USAGE: Cloudflare.DurableObject("Usage", { storage: "sqlite" }),
      BACKUPS: Cloudflare.Workflow("NightlyBackup", { workflowName: `${prefix}-backups` }),
      WORKFLOWS: Cloudflare.Workflow("ProjectWorkflow", { workflowName: `${prefix}-workflows` }),
    },
  });
});
