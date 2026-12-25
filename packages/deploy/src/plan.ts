import { refuseFormat } from "@repo/definition";
import * as Effect from "effect/Effect";

import type { SiteBuild } from "./build/read-build.ts";
import type { RuntimeBuild } from "./build/runtime-build.ts";
import { findVectors } from "./cloudflare/vectors.ts";
import { readSchedule } from "./cloudflare/workers.ts";
import { secretNames } from "./site/copy-version.ts";
import { LiveReleaseRefused, SecretsMissing } from "./site/errors.ts";
import { checkOwner, type FoundSite, lookAtSite } from "./site/look.ts";
import { openRuntime } from "./site/runtime-client.ts";
import { runtimeFingerprint } from "./site/runtime-version.ts";

/** Pakshi sends mail, retries jobs and publishes by the clock. */
export const everyMinute = "* * * * *";

export interface Deployment {
  readonly name: string;
  readonly build: SiteBuild;
  readonly runtime: RuntimeBuild;
}

/** What a deployment would change. Nothing has been changed when it exists. */
export interface Plan extends Deployment {
  readonly found: FoundSite;
  /** Only looked up for a site with a search, because the others need no permission for it. */
  readonly searchIndexes: readonly string[];
  /** What the account doesn't have yet, in words. */
  readonly missing: readonly string[];
  readonly uploadRuntime: boolean;
  readonly connectQueues: boolean;
  readonly setSchedule: boolean;
  readonly createWorkflow: boolean;
  /** `null` to upload the site, or its live release if nothing changed. */
  readonly unchanged: { readonly release: number; readonly activate: boolean } | null;
}

/** The two Workers trust each other with a secret, and both must have the same one. */
export const isPaired = ({ site, runtime }: FoundSite) =>
  !!site?.label && site.label.pair === runtime?.label?.pair;

export const planDeployment = Effect.fn("planDeployment")(function* (deployment: Deployment) {
  const { name, build } = deployment;
  const found = yield* lookAtSite(name);
  yield* checkOwner(found);
  const { names, site, runtime, database, bucket, jobs, deadJobs, searchDatabase, workflows } =
    found;
  const { search } = build.definition;
  const searchIndexes = search ? yield* findVectors(names.mark) : [];

  const stored = new Set(site?.live ? secretNames(site.live) : []);
  const unset = build.definition.secrets.filter((secret) => !stored.has(secret));
  if (unset.length) return yield* new SecretsMissing({ names: unset });

  const bound = (name: string) => runtime?.live?.bindings?.find((binding) => binding.name === name);
  const isSearchBound =
    searchDatabase !== null &&
    bound("SEARCH")?.id === searchDatabase &&
    searchIndexes.includes(names.searchIndex) &&
    bound("VECTORS")?.index_name === names.searchIndex;
  const uploadRuntime =
    !isPaired(found) ||
    runtime?.label?.build !== runtimeFingerprint(deployment.runtime) ||
    database === null ||
    bound("DB")?.id !== database ||
    (search !== undefined && !isSearchBound);

  // The live release runs with the new Runtime until visitors get the next one.
  const liveFormat = site?.label?.format;
  if (liveFormat !== undefined && refuseFormat(liveFormat, deployment.runtime.accepts) !== null)
    return yield* new LiveReleaseRefused({ site: name });

  const release = site?.label?.release;
  // A new Runtime can need new tables, and it only makes them for a new release.
  const same = !uploadRuntime && site?.label?.build === build.fingerprint;
  const status =
    same && runtime?.live
      ? yield* (yield* openRuntime(runtime, database))(runtime.live).status
      : null;

  const createWorkflow = build.definition.handlers.workflows.length > 0 && !workflows;
  const plan: Plan = {
    ...deployment,
    found,
    searchIndexes,
    missing: [
      ...(site?.live ? [] : [`the Worker ${names.site}`]),
      ...(runtime?.live ? [] : [`the Worker ${names.runtime}`]),
      ...(database === null ? [`the database ${names.database}`] : []),
      ...(bucket === null ? [`the bucket ${names.bucket}`] : []),
      ...(jobs ? [] : [`the queue ${names.jobs}`]),
      ...(deadJobs ? [] : [`the queue ${names.deadJobs}`]),
      ...(search && searchDatabase === null ? [`the database ${names.searchDatabase}`] : []),
      ...(search && !searchIndexes.includes(names.searchIndex)
        ? [`the search index ${names.searchIndex}`]
        : []),
      ...(createWorkflow ? [`the workflow ${names.workflows}`] : []),
    ],
    uploadRuntime,
    connectQueues: [names.jobs, names.deadJobs].some((queue) => !runtime?.consumes.includes(queue)),
    setSchedule: !runtime || !(yield* readSchedule(names.runtime)).includes(everyMinute),
    createWorkflow,
    unchanged:
      status && release !== undefined ? { release, activate: status.live !== release } : null,
  };
  return plan;
});

/** The steps of a plan in words, for a person who wants to know before it happens. */
export function describePlan({
  name,
  found,
  missing,
  runtime,
  uploadRuntime,
  connectQueues,
  setSchedule,
  unchanged,
}: Plan) {
  const steps = missing.map((what) => `Create ${what}`);
  if (uploadRuntime) steps.push(`Upload Pakshi's Runtime, version ${runtime.version}`);
  if (!unchanged) steps.push("Make the database fit the site's definition");
  if (connectQueues) steps.push("Connect the queues to the Runtime");
  if (setSchedule) steps.push("Let the Runtime work every minute");
  if (!unchanged)
    steps.push(
      "Upload the site, and test it while no visitor gets it",
      found.site?.label?.release === undefined
        ? `Put ${name} online`
        : `Switch visitors from release ${found.site.label.release} to the new one`,
    );
  else if (unchanged.activate)
    steps.push(`Tell the Runtime that release ${unchanged.release} is live`);
  return steps;
}
