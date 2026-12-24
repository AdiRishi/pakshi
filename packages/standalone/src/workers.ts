import { join } from "node:path";

import * as Cloudflare from "@alchemy.run/cloudflare";
import {
  attempt,
  secrets,
  taken,
  uploads,
  type EnvironmentRelease,
  type Host,
  type RuntimeProps,
  type SiteProps,
  writeFiles,
} from "@repo/deploy";
import { jobConsumers, jobQueues } from "@repo/provision";
import {
  workflowBindingName,
  workflowCompatibilityDate,
  workflowRevisions,
} from "@repo/workflow-protocol";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";

export function runtimeName(name: string) {
  return name + "-runtime";
}

export function buildsBucket(name: string) {
  return name + "-builds";
}

export const builds = (name: string, options = {}) =>
  Cloudflare.R2.Bucket("Builds", { name: buildsBucket(name), publicAccess: false, ...options });

export const placeholderScript =
  "export default { fetch() { return new Response(null, { status: 503 }) } }";

const published = { enabled: true, previewsEnabled: false };

interface Addresses extends Pick<Host, "site" | "staff" | "local"> {
  readonly name: string;
  readonly workerExists: (worker: string) => Promise<boolean>;
  /** Binds a Runtime-only setting. Workers on this machine cannot inherit one. */
  readonly bindSetting?: (name: string) => SettingBinding;
}
type SettingBinding =
  | { readonly type: "inherit"; readonly name: string }
  | { readonly type: "secret_text"; readonly name: string; readonly text: string };

/** The Workers of a standalone site. They keep their names, so a release replaces them in place. */
export function standaloneWorkers({
  name,
  site,
  staff,
  local,
  workerExists,
  bindSetting = (name) => ({ type: "inherit", name }),
}: Addresses): Pick<Host, "environment" | "claim" | "runtimeWorker"> {
  const environment = runtimeName(name);

  /** A Worker on this machine must keep the address that the Runtime was given. */
  const address = (origin: string) =>
    local && { dev: { port: Number(new URL(origin).port), strictPort: true } };

  const workers = [
    { id: "Site", worker: name, origin: site },
    { id: "Runtime", worker: environment, origin: staff },
  ] as const;

  /**
   * Holds the place of a Worker that is missing. The Runtime can only bind a Site Worker that
   * exists, and only a Worker that exists can take an upload without traffic.
   */
  const placeholder = ({ id, worker, origin }: (typeof workers)[number]) =>
    Cloudflare.Worker(id, {
      ...address(origin),
      name: worker,
      script: placeholderScript,
      compatibility: uploads.compatibility,
      observability: uploads.observability,
      workersDev: published,
    });

  const claim: NonNullable<Host["claim"]> = Effect.fnUntraced(function* (stack, resources, first) {
    if (first) {
      const mine = yield* stack.created;
      for (const { id, worker } of workers)
        if (!mine.includes(id) && (yield* attempt(() => workerExists(worker))))
          return yield* taken(name, "a Worker");
      yield* stack.check(resources);
    }
    for (const missing of workers)
      if (!(yield* attempt(() => workerExists(missing.worker))))
        yield* stack.apply(placeholder(missing), [missing.id]);
  });

  const runtimeWorker = Effect.fnUntraced(function* (
    { workflows, own, deployment, revision, directory, runtimeOnly }: EnvironmentRelease,
    props: RuntimeProps,
  ) {
    const queues = yield* jobQueues(name);
    const { bucketName } = yield* builds(name).pipe(Alchemy.RemovalPolicy.protect());
    const staffSecret = yield* Alchemy.makeRandom("StaffSecret");
    const worker = yield* Cloudflare.Worker("Runtime", {
      ...props,
      ...address(staff),
      name: environment,
      workersDev: published,
      // The Prepare step checks the new version and then promotes it.
      ...(!local && { version: { traffic: 0 } }),
      // Every site can have saved jobs, held jobs or workflow runs to recover.
      crons: ["* * * * *"],
      env: {
        ...props.env,
        JOBS: queues.jobs,
        STAFF_ORIGIN: staff,
        STAFF_PROJECT: name,
        STAFF_SECRET: staffSecret,
        PAKSHI_VERSION: Cloudflare.Workers.VersionMetadata(),
        WORKFLOW_REVISIONS: workflowRevisions(workflows.pins),
      },
    });
    for (const setting of runtimeOnly)
      yield* worker.bind(setting, { bindings: [bindSetting(setting)] });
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
      const code = join(directory, "workflows", revision);
      yield* attempt(() => writeFiles(code, [{ path: "worker.mjs", bytes }]));
      const { env } = yield* Cloudflare.Worker("Workflow-" + revision, {
        ...uploads,
        compatibility: { ...uploads.compatibility, date: workflowCompatibilityDate },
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
          ...secrets(own.workflows),
        },
      });
      const { className, scriptName, workflowName } = env.RUNS;
      const binding = workflowBindingName({ revision });
      yield* worker.bind(binding, {
        bindings: [{ type: "workflow", name: binding, workflowName, className, scriptName }],
      });
    }

    return {
      id: Output.map(Output.all(worker.versionId, bucketName), ([version]) => version),
      site: Effect.fnUntraced(function* ({ release, worker: props }: SiteProps) {
        const { versionId: id } = yield* Cloudflare.Worker("Site", {
          ...props,
          ...address(site),
          name,
          workersDev: published,
          env: {
            ...props.env,
            PAKSHI: Cloudflare.WorkerEntrypoint(worker, {
              entrypoint: "SiteApi",
              props: { release, schema: revision, deployment },
            }),
          },
        });
        return { id };
      }),
    };
  });

  return { environment, claim, runtimeWorker };
}
