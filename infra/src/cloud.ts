import { fileURLToPath } from "node:url";

import * as Cloudflare from "@alchemy.run/cloudflare";
import { ownZone, siteAddressSchema } from "@repo/domains";
import { rateLimit } from "@repo/publish-worker";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";

import { isShared } from "./state.ts";

const worker = (app: string) => ({
  main: fileURLToPath(new URL(`../../apps/${app}/src/index.ts`, import.meta.url)),
  compatibility: { date: "2026-12-01", flags: ["nodejs_compat"] },
  observability: { enabled: false },
  workersDev: false,
});

const onWorkersDev = { workersDev: { enabled: true, previewsEnabled: false } };

/** Creates the tables of the Cloud database, or the new ones after an update. */
const PrepareDatabase = Alchemy.Action(
  "PrepareDatabase",
  Effect.fn(function* (input: {
    url: string | undefined;
    token: Redacted.Redacted<string>;
    version: string | undefined;
  }) {
    const headers = { Authorization: "Bearer " + Redacted.value(input.token) };
    const initialize = async () => {
      const response = await fetch(input.url + "/cloud/initialize", { method: "POST", headers });
      if (!response.ok || (await response.text()) !== input.version)
        throw new Error(`The control Worker answered with HTTP ${response.status}.`);
    };
    // A new address, or a new version of a Worker, takes a moment to reach every location. Until
    // then, wrong answers come between right ones.
    yield* Effect.tryPromise(async () => {
      await initialize();
      await Promise.all(Array.from({ length: 10 }, initialize));
    }).pipe(Effect.retry({ times: 60, schedule: Schedule.spaced("2 seconds") }));
  }),
);

/** What the projects of a real installation can't lose. Alchemy refuses to delete it there. */
const kept = Effect.gen(function* () {
  return {
    id: yield* Alchemy.makeRandom("Installation", { bytes: 3 }),
    projectKey: yield* Alchemy.makeRandom("ProjectKey"),
    database: yield* Cloudflare.D1.Database("Database"),
    releases: yield* Cloudflare.R2.Bucket("Releases"),
    workflowCode: yield* Cloudflare.R2.Bucket("WorkflowCode"),
    sites: yield* Cloudflare.WorkersForPlatforms.DispatchNamespace("Sites"),
    runtimes: yield* Cloudflare.WorkersForPlatforms.DispatchNamespace("Runtimes"),
  };
}).pipe(Alchemy.RemovalPolicy.protect(isShared));

/** Everything that the projects of one Pakshi Cloud share. */
export const cloud = Effect.gen(function* () {
  const accountId = yield* Config.String("CLOUDFLARE_ACCOUNT_ID");
  const { accountId: signedIn } = yield* yield* Cloudflare.CloudflareEnvironment;
  if (signedIn !== accountId)
    return yield* Effect.die(
      new Error(`The Cloudflare login is for account ${signedIn}, not for ${accountId}.`),
    );
  const address = siteAddressSchema.parse(yield* Config.String("SITE_ADDRESS"));
  const { id, projectKey, database, releases, workflowCode, sites, runtimes } = yield* kept;
  // An operator can replace these two.
  const operatorToken = yield* Alchemy.makeRandom("OperatorToken");
  const staffSecret = yield* Alchemy.makeRandom("StaffSecret");
  // A project's own resources start with this name, and Cloudflare limits their length.
  const name = Output.map(id, (text) => "cloud-" + Redacted.value(text));

  const gateway = yield* Cloudflare.Worker("Gateway", {
    ...worker("sdk-gateway"),
    env: { RUNTIMES: runtimes, SITES: sites },
  });
  const workflows = yield* Cloudflare.Worker("Workflows", {
    ...worker("workflow-host"),
    env: {
      RUNTIMES: runtimes,
      ROUTES: releases,
      LOADER: Cloudflare.WorkerLoader("LOADER"),
      WORKFLOWS: Cloudflare.Workflow("DynamicWorkflow"),
      WORKFLOW_CODE: workflowCode,
    },
  });
  const ownedZone = ownZone(address);
  const dispatcher = yield* Cloudflare.Worker("Dispatcher", {
    ...worker("dispatch"),
    // Requests for a customer's own domain arrive under its name, so they need the wider route.
    routes: [ownedZone ? { pattern: "*/*", zoneName: ownedZone } : { pattern: address + "/*" }],
    env: { SITE_ADDRESS: address, ROUTES: releases, SITES: sites },
  });
  if (ownedZone) {
    const { zoneId } = Cloudflare.Zone.Zone.lookup({ name: ownedZone });
    // Cloudflare only runs a route for a name that has a proxied record. Nothing answers at these.
    const unused = { zoneId, type: "AAAA", content: "100::", proxied: true } as const;
    yield* Cloudflare.DNS.Record("Address", { ...unused, name: address });
    // Cloudflare for SaaS only takes in other domains once the zone has a fallback for them.
    const fallback = yield* Cloudflare.DNS.Record("Fallback", {
      ...unused,
      name: "fallback." + ownedZone,
    });
    yield* Cloudflare.CustomHostname.FallbackOrigin("CustomerDomains", {
      zoneId,
      origin: fallback.name,
    });
  }
  const checks = yield* Cloudflare.Queues.Queue("Checks", {
    name: Output.map(name, (prefix) => prefix + "-checks"),
    // The next check replaces one that failed.
    messageRetentionPeriod: 300,
  });
  const background = yield* Cloudflare.Worker("Background", {
    ...worker("background"),
    ...onWorkersDev,
    crons: ["* * * * *"],
    env: {
      INSTALLATION: name,
      STAFF_DB: database,
      ROUTES: releases,
      CHECKS: checks,
      SITES: sites,
      RUNTIMES: runtimes,
    },
  });
  const shared = {
    accountId,
    name,
    address,
    releases: releases.bucketName,
    workflowCode: workflowCode.bucketName,
    sites: sites.name,
    runtimes: runtimes.name,
    gateway: gateway.workerName,
    workflowHost: workflows.workerName,
    background: { worker: background.workerName, url: Output.interpolate`${background.url}` },
  };
  const deployments = yield* Cloudflare.Worker("Deployments", {
    ...worker("cloud-releases"),
    // It logs why a container did not start.
    observability: { enabled: true },
    env: {
      CLOUDFLARE_API_TOKEN: Config.Redacted("PROJECTS_API_TOKEN"),
      INSTALLATION: shared,
      OPERATOR_TOKEN: operatorToken,
      PROJECT_KEY: projectKey,
      PROJECTS: Cloudflare.DurableObject("ProjectReleases", {
        containers: [
          Cloudflare.Container("ReleaseService", {
            schedulingPolicy: "durable_object",
            observability: { logs: { enabled: true } },
            context: fileURLToPath(new URL("../../apps/cloud-releases/image", import.meta.url)),
            dockerfile: fileURLToPath(
              new URL("../../apps/cloud-releases/Dockerfile", import.meta.url),
            ),
          }),
        ],
      }),
    },
  });
  const control = yield* Cloudflare.Worker("Control", {
    ...worker("cloud-api"),
    ...onWorkersDev,
    env: {
      INSTALLATION: name,
      SITE_ADDRESS: address,
      STAFF_ORIGIN: Cloudflare.Worker.URL,
      STAFF_DB: database,
      STAFF_SECRET: staffSecret,
      OPERATOR_TOKEN: operatorToken,
      PROJECT_KEY: projectKey,
      RELEASES: releases,
      SITES: sites,
      RUNTIMES: runtimes,
      DEPLOYMENTS: deployments,
      WORKFLOWS: Cloudflare.Workflow("DynamicWorkflow", { scriptName: workflows.workerName }),
      LIMITER: Cloudflare.Workers.RateLimit("LIMITER", rateLimit),
      VERSION: Cloudflare.Workers.VersionMetadata("VERSION"),
    },
  });
  yield* Cloudflare.Queues.Consumer("Check", {
    queueId: checks.queueId,
    scriptName: background.workerName,
    settings: { batchSize: 100, maxWaitTimeMs: 1000, maxRetries: 0 },
  });
  yield* PrepareDatabase({ url: control.url, token: operatorToken, version: control.versionId });
  return {
    ...shared,
    url: control.url,
    dispatcher: dispatcher.workerName,
    operatorToken,
    projectKey,
  };
});
