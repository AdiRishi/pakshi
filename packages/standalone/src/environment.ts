import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import * as Cloudflare from "@alchemy.run/cloudflare";
import { jobConsumers, jobQueues } from "@repo/provision";
import { rateLimit, releaseAssets, type checkProviders } from "@repo/publish-worker";
import type { BuildFile, ReleaseBuild } from "@repo/release-format";
import {
  workflowBindingName,
  workflowRevisions,
  type WorkflowRevision,
} from "@repo/workflow-protocol";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { attempt } from "./attempt.ts";
import type { Host } from "./host.ts";
import { buildsBucket, runtimeName } from "./target.ts";

export interface EnvironmentRelease {
  readonly name: string;
  readonly host: Host;
  /** Holds the files that Alchemy uploads. */
  readonly directory: string;
  readonly id: string;
  readonly deployment: number;
  readonly build: ReleaseBuild;
  /** The ID that the Runtime saves this release's configuration under. */
  readonly revision: string;
  readonly source: string;
  /** This release's configuration and that of each other one the Runtime still has to run. */
  readonly providers: ReturnType<typeof checkProviders>;
  readonly workflows: {
    readonly pins: readonly WorkflowRevision[];
    readonly code: ReadonlyMap<string, Uint8Array>;
  };
  /** Builds that open pages can still request scripts and styles from. */
  readonly retained: readonly ReleaseBuild[];
}

type Step = (runtime: { token: string; version: string | undefined }) => Promise<void>;

interface Steps {
  /** Runs against the new Runtime before the Site Worker changes. */
  readonly prepare: Step;
  /** Runs once the Site Worker serves the release. */
  readonly confirm: Step;
}

const uploads = {
  bundle: false,
  compatibility: { date: "2026-12-01", flags: ["nodejs_compat"] },
  observability: { enabled: false },
};
const toJson = Schema.decodeUnknownSync(Schema.Json);
const published = { enabled: true, previewsEnabled: false };

/** A Worker on this machine must keep the address that the Runtime was given. */
function address(host: Host, origin: string) {
  return host.local && { dev: { port: Number(new URL(origin).port), strictPort: true } };
}

async function writeFiles(directory: string, files: readonly BuildFile[]) {
  for (const { path, bytes } of files) {
    const file = join(directory, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes);
  }
}

/** A Runtime can only bind a Site Worker that exists, so a new site starts with this one. */
export const reservedSite = ({ name, host }: Pick<EnvironmentRelease, "name" | "host">) =>
  Cloudflare.Worker("Site", {
    ...address(host, host.site),
    name,
    script: "export default { fetch() { return new Response(null, { status: 503 }) } }",
    compatibility: uploads.compatibility,
    observability: uploads.observability,
    workersDev: published,
  });

/** The databases and buckets outlive the modules that use them. */
export const storage = Effect.fnUntraced(function* (name: string, options = {}) {
  const bucket = (id: string, bucketName: string) =>
    Cloudflare.R2.Bucket(id, { name: bucketName, publicAccess: false, ...options });
  return {
    data: yield* Cloudflare.D1.Database("Data", { name: name + "-data" }),
    builds: yield* bucket("Builds", buildsBucket(name)),
    files: yield* bucket("Files", name + "-files"),
  };
});

/** The Runtime with everything it binds. */
const runtimeWorker = Effect.fnUntraced(function* (release: EnvironmentRelease) {
  const { name, host, providers, workflows } = release;
  const queues = yield* jobQueues(name);
  const { data, builds, files } = yield* storage(name).pipe(Alchemy.RemovalPolicy.protect());
  const staffToken = yield* Alchemy.makeRandom("StaffToken");
  const staffSecret = yield* Alchemy.makeRandom("StaffSecret");
  const siteAuthSecret = yield* Alchemy.makeRandom("SiteAuthSecret");
  const { mode, authEmailFrom, settings } = providers;
  const environment = runtimeName(name);
  const directory = join(release.directory, "runtime");
  yield* attempt(() =>
    writeFiles(directory, [{ path: "worker.mjs", bytes: Buffer.from(release.source) }]),
  );

  const worker = yield* Cloudflare.Worker("Runtime", {
    ...uploads,
    ...address(host, host.staff),
    name: environment,
    main: join(directory, "worker.mjs"),
    workersDev: published,
    // The first version goes live at once. The Prepare step promotes each later one.
    ...(!host.local && { version: { traffic: 0 } }),
    // Every site can have saved jobs, held jobs or workflow runs to recover.
    crons: ["* * * * *"],
    env: {
      DB: data,
      JOBS: queues.jobs,
      FILES: files,
      IMAGES: Cloudflare.Images.Images("IMAGES"),
      LIMITER: Cloudflare.Workers.RateLimit("LIMITER", rateLimit),
      CONFIG: toJson(release.build.config),
      MODE: mode,
      RUN_ID: environment,
      SITE_ORIGIN: host.site,
      STAFF_ORIGIN: host.staff,
      STAFF_PROJECT: name,
      STAFF_TOKEN: staffToken,
      STAFF_SECRET: staffSecret,
      SITE_AUTH_SECRET: siteAuthSecret,
      PUBLIC_URL: host.staff + "/",
      PAKSHI_VERSION: Cloudflare.Workers.VersionMetadata(),
      // Each deployment uploads the Runtime again, which undoes a rollback made in the dashboard.
      PAKSHI_DEPLOYMENT: String(release.deployment),
      WORKFLOW_ENVIRONMENT: environment,
      WORKFLOW_REVISIONS: workflowRevisions(workflows.pins),
      ...(authEmailFrom && {
        AUTH_EMAIL: yield* Cloudflare.Email.SendEmail("AUTH_EMAIL", {
          allowedSenderAddresses: [authEmailFrom],
        }),
        AUTH_EMAIL_FROM: Redacted.make(authEmailFrom),
      }),
      ...(mode === "production" && { EMAIL: yield* Cloudflare.Email.SendEmail("EMAIL") }),
      ...Record.map(settings, (value) => Redacted.make(value)),
    },
  });
  yield* worker.bind("SITE", { bindings: [{ type: "service", name: "SITE", service: name }] });
  // If someone deletes the Runtime, Cloudflare drops its consumers and never restores a binding
  // to it. Alchemy's record can't show that. Each deployment uploads a new version, so whatever
  // depends on this value is renewed after the upload.
  const uploaded = Output.map(worker.versionId, (version) => version ?? "local");
  yield* jobConsumers(
    queues,
    Output.map(uploaded, () => environment),
  );

  for (const [revision, bytes] of workflows.code) {
    const code = join(release.directory, "workflows", revision);
    yield* attempt(() => writeFiles(code, [{ path: "worker.mjs", bytes }]));
    const { env } = yield* Cloudflare.Worker("Workflow-" + revision, {
      ...uploads,
      main: join(code, "worker.mjs"),
      workersDev: false,
      env: {
        RUNTIME: Cloudflare.WorkerEntrypoint(worker, {
          entrypoint: "WorkflowOperations",
          props: { revision },
        }),
        // Alchemy registers a Workflow through a binding on the Worker that defines it.
        RUNS: Cloudflare.Workflows.Workflow("Runs-" + revision, { className: "SiteWorkflow" }),
        RUNTIME_VERSION: uploaded,
      },
    });
    const { className, scriptName, workflowName } = env.RUNS;
    const name = workflowBindingName({ revision });
    yield* worker.bind(name, {
      bindings: [{ type: "workflow", name, workflowName, className, scriptName }],
    });
  }
  return { worker, staffToken, data, builds, files };
});

const step = (type: "Prepare" | "Confirm", run: Step) =>
  Alchemy.Action(
    type,
    Effect.fnUntraced(function* (input: {
      /** Alchemy skips a step whose input has not changed since the last deployment. */
      release: string;
      /** Alchemy starts a step once the outputs it reads are ready. */
      after?: string | undefined;
      token: Redacted.Redacted<string>;
      version: string | undefined;
    }) {
      const { release, token, version } = input;
      yield* attempt(() => run({ token: Redacted.value(token), version }));
      return { id: release };
    }),
  );

export const environment = Effect.fnUntraced(function* (release: EnvironmentRelease, steps: Steps) {
  const { name, build, id, revision } = release;
  const { worker, staffToken, data, builds, files } = yield* runtimeWorker(release);
  const runtime = { release: id, token: staffToken, version: worker.versionId };

  // The Site Worker's binding depends on this step, so it cannot change if the step fails.
  const prepared = yield* step("Prepare", steps.prepare)({ ...runtime, after: builds.bucketName });
  const directory = join(release.directory, "site");
  yield* attempt(async () => {
    await writeFiles(join(directory, "modules"), build.modules);
    await writeFiles(
      join(directory, "assets"),
      releaseAssets(
        build.assets,
        release.retained.flatMap(({ assets }) => assets),
      ),
    );
  });
  const site = yield* Cloudflare.Worker("Site", {
    ...uploads,
    ...address(release.host, release.host.site),
    name,
    main: join(directory, "modules", build.mainModule),
    assets: { directory: join(directory, "assets") },
    workersDev: published,
    env: {
      PAKSHI: Cloudflare.WorkerEntrypoint(worker, {
        entrypoint: "SiteApi",
        props: { release: prepared.id, schema: revision, deployment: release.deployment },
      }),
      PAKSHI_BUILD_ID: build.id,
      PAKSHI_RELEASE: id,
    },
  });
  yield* step("Confirm", steps.confirm)({ ...runtime, after: site.versionId });
  return {
    staffToken,
    runtimeVersion: worker.versionId,
    databaseId: data.databaseId,
    filesBucketName: files.bucketName,
  };
});
