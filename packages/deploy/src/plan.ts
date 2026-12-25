import { companiesOf, refuseFormat, requiredSecrets, type SiteDefinition } from "@repo/definition";
import * as Effect from "effect/Effect";

import type { SiteBuild } from "./build/read-build.ts";
import type { RuntimeBuild } from "./build/runtime-build.ts";
import { hasVectors } from "./cloudflare/vectors.ts";
import { readSchedule } from "./cloudflare/workers.ts";
import { checkSender } from "./sender.ts";
import { secretNames } from "./site/copy-version.ts";
import { LiveReleaseRefused, SecretsMissing, setCommands } from "./site/errors.ts";
import { checkOwner, type FoundSite, type FoundWorker, lookAtSite } from "./site/look.ts";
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
  /** What the account doesn't have yet, in words. */
  readonly missing: readonly string[];
  readonly uploadRuntime: boolean;
  readonly connectQueues: boolean;
  readonly setSchedule: boolean;
  readonly createWorkflow: boolean;
  /** `null` to upload the site, or its live release if nothing changed. */
  readonly unchanged: { readonly release: number; readonly activate: boolean } | null;
  readonly secrets: MissingSecrets;
}

export interface MissingSecrets {
  /** The site can't work without these, so nothing is deployed before they have a value. */
  readonly required: readonly string[];
  /** Nobody can pay with these companies yet. The site goes online all the same. */
  readonly payments: readonly {
    readonly title: string;
    readonly currencies: readonly string[];
    readonly keys: readonly string[];
  }[];
}

/** The site keeps what its own code reads, and the Runtime everything else. */
function findMissingSecrets(
  definition: SiteDefinition,
  { site, runtime }: FoundSite,
): MissingSecrets {
  const namesIn = (worker: FoundWorker | null) => (worker?.live ? secretNames(worker.live) : []);
  const ofSite = namesIn(site);
  const ofRuntime = namesIn(runtime);
  return {
    required: requiredSecrets(definition).filter(
      (name) => !(definition.secrets.includes(name) ? ofSite : ofRuntime).includes(name),
    ),
    payments: companiesOf(definition).flatMap(({ keys, ...company }) => {
      const missing = keys.filter((key) => !ofRuntime.includes(key));
      return missing.length ? [{ ...company, keys: missing }] : [];
    }),
  };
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
  // Only looked up for a site with a search, because the others need no permission for it.
  const hasSearchIndex = search !== undefined && (yield* hasVectors(names.searchIndex, names.mark));

  const bound = (name: string) => runtime?.live?.bindings?.find((binding) => binding.name === name);
  const isSearchBound =
    searchDatabase !== null &&
    bound("SEARCH")?.id === searchDatabase &&
    hasSearchIndex &&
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
    missing: [
      ...(site?.live ? [] : [`the Worker ${names.site}`]),
      ...(runtime?.live ? [] : [`the Worker ${names.runtime}`]),
      ...(database === null ? [`the database ${names.database}`] : []),
      ...(bucket === null ? [`the bucket ${names.bucket}`] : []),
      ...(jobs ? [] : [`the queue ${names.jobs}`]),
      ...(deadJobs ? [] : [`the queue ${names.deadJobs}`]),
      ...(search && searchDatabase === null ? [`the database ${names.searchDatabase}`] : []),
      ...(search && !hasSearchIndex ? [`the search index ${names.searchIndex}`] : []),
      ...(createWorkflow ? [`the workflow ${names.workflows}`] : []),
    ],
    uploadRuntime,
    connectQueues: [names.jobs, names.deadJobs].some((queue) => !runtime?.consumes.includes(queue)),
    setSchedule: !runtime || !(yield* readSchedule(names.runtime)).includes(everyMinute),
    createWorkflow,
    unchanged:
      status && release !== undefined ? { release, activate: status.live !== release } : null,
    secrets: findMissingSecrets(build.definition, found),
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

/**
 * What the owner still has to do, one text for each thing. A site goes online without all of it,
 * except for the secrets that its own code or its sign-in reads.
 */
export const findWarnings = Effect.fn("findWarnings")(function* ({ secrets, build }: Plan) {
  const sender = yield* checkSender(build.definition);
  return [
    ...(secrets.required.length ? [new SecretsMissing({ names: secrets.required }).message] : []),
    ...secrets.payments.map(
      ({ title, currencies, keys }) =>
        `Nobody can pay in ${currencies.join(" or ")} yet, because Pakshi has no keys for ${title}. The site works without them. Once you have set them, people can pay, and you don't have to deploy again:\n${setCommands(keys)}`,
    ),
    ...(sender === null ? [] : [sender]),
  ];
});
