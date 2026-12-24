import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import * as Cloudflare from "@alchemy.run/cloudflare";
import { rateLimit, releaseAssets } from "@repo/publish-worker";
import { type BuildFile, type ReleaseBuild, withContentTypes } from "@repo/release-format";
import type { Providers } from "@repo/runtime-assembly";
import type { WorkflowRevision } from "@repo/workflow-protocol";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";

import { attempt } from "./attempt.ts";
import type { Host } from "./host.ts";
import type { Output } from "./session.ts";
import type { OperatorSettings, OwnSettings } from "./settings.ts";
import { storageNames } from "./storage.ts";

export interface EnvironmentRelease {
  readonly name: string;
  /** Holds the files that Alchemy uploads. */
  readonly directory: string;
  readonly id: string;
  readonly deployment: number;
  readonly build: ReleaseBuild;
  /** The ID that the Runtime saves this release's configuration under. */
  readonly revision: string;
  readonly source: string;
  /** This release's configuration and that of each other one the Runtime still has to run. */
  readonly providers: Providers;
  readonly own: OwnSettings;
  /** The names of the settings that only the Runtime may read. The host has their values. */
  readonly runtimeOnly: readonly string[];
  readonly workflows: {
    readonly pins: readonly WorkflowRevision[];
    readonly code: ReadonlyMap<string, Uint8Array>;
  };
  /** Builds that open pages can still request scripts and styles from. */
  readonly retained: readonly ReleaseBuild[];
}

type Step = (created: Output, site?: string) => Promise<void>;

export interface Steps {
  /** Runs against the new Runtime before the Site Worker changes. */
  readonly prepare: Step;
  /** Runs once the Site Worker of the release is up. */
  readonly confirm: Step;
}

export const uploads = {
  bundle: false,
  compatibility: { date: "2026-12-01", flags: ["nodejs_compat"] },
  observability: { enabled: false },
};

export const secrets = (settings: OperatorSettings) =>
  Record.map(settings, (value) => Redacted.make(value));

export async function writeFiles(directory: string, files: readonly BuildFile[]) {
  for (const { path, bytes } of files) {
    const file = join(directory, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes);
  }
}

/** The database and the bucket outlive the modules that use them. */
export const storage = Effect.fnUntraced(function* (name: string, options = {}) {
  const names = storageNames(name);
  return {
    data: yield* Cloudflare.D1.Database("Data", { name: names.database }),
    files: yield* Cloudflare.R2.Bucket("Files", {
      name: names.files,
      publicAccess: false,
      ...options,
    }),
  };
});

/** The Runtime's code with everything it binds on every host. */
const runtimeProps = Effect.fnUntraced(function* (
  { site, publicUrl, environment, staffToken: given }: Host,
  release: EnvironmentRelease,
) {
  const { data, files } = yield* storage(release.name).pipe(Alchemy.RemovalPolicy.protect());
  const staffToken = given ?? (yield* Alchemy.makeRandom("StaffToken"));
  const moduleSecret = yield* Alchemy.makeRandom("ModuleSecret");
  const { mode, settings } = release.providers;
  const directory = join(release.directory, "runtime");
  yield* attempt(() =>
    writeFiles(directory, [{ path: "worker.mjs", bytes: Buffer.from(release.source) }]),
  );
  return {
    ...uploads,
    main: join(directory, "worker.mjs"),
    env: {
      DB: data,
      FILES: files,
      IMAGES: Cloudflare.Images.Images("IMAGES"),
      LIMITER: Cloudflare.Workers.RateLimit("LIMITER", rateLimit),
      MODE: mode,
      RUN_ID: environment,
      SITE_ORIGIN: site,
      PUBLIC_URL: publicUrl,
      STAFF_TOKEN: staffToken,
      MODULE_SECRET: moduleSecret,
      // Each deployment uploads the Runtime again, which undoes a rollback made in the dashboard.
      PAKSHI_DEPLOYMENT: String(release.deployment),
      WORKFLOW_ENVIRONMENT: environment,
      ...(mode === "production" && { EMAIL: yield* Cloudflare.Email.SendEmail("EMAIL") }),
      ...secrets(settings),
    },
  };
});
export type RuntimeProps = Effect.Success<ReturnType<typeof runtimeProps>>;

/** The Site Worker's code and files. `release` is only known once the release is prepared. */
const siteProps = Effect.fnUntraced(function* (
  { id, build, own, retained, directory: root }: EnvironmentRelease,
  release: Alchemy.Input<string>,
) {
  const directory = join(root, "site");
  yield* attempt(async () => {
    await writeFiles(join(directory, "modules"), build.modules);
    await writeFiles(
      join(directory, "assets"),
      withContentTypes(
        releaseAssets(
          build.assets,
          retained.flatMap(({ assets }) => assets),
        ),
      ),
    );
  });
  return {
    release,
    worker: {
      ...uploads,
      compatibility: { ...uploads.compatibility, date: build.compatibilityDate },
      main: join(directory, "modules", build.mainModule),
      assets: {
        directory: join(directory, "assets"),
        ...(build.workerFirst && { runWorkerFirst: [...build.workerFirst] }),
      },
      env: { PAKSHI_BUILD_ID: build.id, PAKSHI_RELEASE: id, ...secrets(own.site) },
    },
  };
});
/** A host has to use `release`, so that its Site Worker waits for the release to be prepared. */
export type SiteProps = Effect.Success<ReturnType<typeof siteProps>>;

const step = (type: "Prepare" | "Confirm", run: Step) =>
  Alchemy.Action(
    type,
    Effect.fnUntraced(function* (input: {
      /** Alchemy skips a step whose input has not changed since the last deployment. */
      release: string;
      /** The Site Worker. Alchemy starts a step once the outputs it reads are ready. */
      site?: string | undefined;
      created: Output;
    }) {
      yield* attempt(() => run(input.created, input.site));
      return { id: input.release };
    }),
  );

export const environment = Effect.fnUntraced(function* (
  host: Host,
  release: EnvironmentRelease,
  steps: Steps,
) {
  const props = yield* runtimeProps(host, release);
  const { STAFF_TOKEN: staffToken, DB: data, FILES: files } = props.env;
  const { id: runtime, site: siteWorker } = yield* host.runtimeWorker(release, props);
  const created = {
    staffToken,
    runtime,
    databaseId: data.databaseId,
    filesBucketName: files.bucketName,
  };

  // The Site Worker's binding depends on this step, so it cannot change if the step fails.
  const prepared = yield* step("Prepare", steps.prepare)({ release: release.id, created });
  const site = yield* siteWorker(yield* siteProps(release, prepared.id));
  yield* step("Confirm", steps.confirm)({ release: release.id, created, site: site.id });
  return created;
});
