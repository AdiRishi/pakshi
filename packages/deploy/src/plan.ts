import { needsSearchIndex, hasStaffScope, type LeftBehind, refuseFormat } from "@repo/definition";
import { nameOfPlace, type Place, placeOf } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";

import { fingerprint } from "./build/fingerprint.ts";
import type { SiteBuild } from "./build/read-build.ts";
import { type RuntimeBuild, withModules } from "./build/runtime-build.ts";
import { listDomains } from "./cloudflare/domains.ts";
import { hasSearchInstance } from "./cloudflare/search.ts";
import { needsWidget, readWidget, widgetPlan } from "./cloudflare/turnstile.ts";
import { findWorker } from "./cloudflare/workers.ts";
import { checkSender } from "./sender.ts";
import { openRuntime, releaseStatus } from "./site/asking/runtime-client.ts";
import {
  describeNoPayments,
  LiveReleaseRefused,
  NameUsedTwice,
  OldDatabase,
  SecretsMissing,
  ServiceMissing,
} from "./site/errors.ts";
import {
  checkOwner,
  refuseOwnTool,
  type FoundSite,
  type FoundWorker,
  lookAtSite,
} from "./site/finding/look.ts";
import { findMissingSecrets, type MissingSecrets } from "./site/finding/missing-secrets.ts";
import { hasSiteObject, readPlace, type Services } from "./site/versions/bindings.ts";
import { secretNames } from "./site/versions/copy-version.ts";
import { runtimeFingerprint } from "./site/versions/runtime-version.ts";
import {
  checkScopePin,
  checkScopeReplacement,
  checkScopeSupport,
} from "./site/versions/staff-scope.ts";

export interface Deployment {
  readonly name: string;
  /** Where most of its visitors are, or `null` if pakshi.json doesn't say. */
  readonly visitors: Place | null;
  readonly build: SiteBuild;
  readonly runtime: RuntimeBuild;
  /** Other Workers that the site can call, as pakshi.json names them. */
  readonly services: Services;
  /** A private, operator-managed service bound only to the Runtime. */
  readonly visitsWorker?: string | null;
}

/** What a deployment would change. Nothing has been changed when it exists. */
export interface Plan extends Deployment {
  readonly found: FoundSite;
  /** Where the site's object is made, or was made. Nothing moves it later. */
  readonly place: Place | null;
  /** Whether this deployment makes the site's object, with its database. */
  readonly isNew: boolean;
  /** What the account doesn't have yet, in words. */
  readonly missing: readonly string[];
  readonly widgetHosts: readonly string[] | null;
  readonly uploadRuntime: boolean;
  readonly createWorkflow: boolean;
  /** `null` to upload the site, or its live release if nothing changed. */
  readonly unchanged: { readonly release: number; readonly activate: boolean } | null;
  readonly secrets: MissingSecrets;
  /** Saved values that the release doesn't use, or `null` if the live Runtime can't say. */
  readonly leftBehind: LeftBehind | null;
}

/** The same code with other services is another version of the site. */
const withServices = (build: SiteBuild, services: Services): SiteBuild =>
  Object.keys(services).length
    ? { ...build, fingerprint: fingerprint([build.fingerprint, JSON.stringify(services)]) }
    : build;

/** Cloudflare would refuse the site only after its database is made fit for the new release. */
const checkServices = Effect.fnUntraced(function* (services: Services, secrets: readonly string[]) {
  const twice = secrets.find((name) => Object.hasOwn(services, name));
  if (twice !== undefined) return yield* new NameUsedTwice({ secret: twice });
  yield* Effect.forEach(
    Object.entries(services),
    ([binding, worker]) =>
      Effect.flatMap(findWorker(worker), (found) =>
        found ? Effect.void : new ServiceMissing({ binding, worker }),
      ),
    { concurrency: "unbounded", discard: true },
  );
});

const namesIn = (worker: FoundWorker | null) => (worker?.live ? secretNames(worker.live) : []);

export const planDeployment = Effect.fn("planDeployment")(function* (asked: Deployment) {
  const { name, services } = asked;
  const build = withServices(asked.build, services);
  const deployment = { ...asked, build, runtime: withModules(asked.runtime, build.added) };
  yield* checkScopeSupport(deployment.runtime, hasStaffScope(build.definition));
  const found = yield* lookAtSite(name);
  yield* refuseOwnTool(found);
  yield* checkOwner(found);
  yield* checkServices(services, build.definition.secrets);
  if (asked.visitsWorker && !(yield* findWorker(asked.visitsWorker)))
    return yield* new ServiceMissing({ binding: "VISITS", worker: asked.visitsWorker });
  const { names, site, runtime, bucket, workflows } = found;
  const { timeZone } = build.definition;
  const search = needsSearchIndex(build.definition);
  // Only looked up for a site with semantic search, because the others need no permission for it.
  const hasSearchIndex = search && (yield* hasSearchInstance(names.searchIndex, names.mark));

  const bound = (name: string) => runtime?.live?.bindings?.find((binding) => binding.name === name);
  const isSearchBound = hasSearchIndex && bound("AI_SEARCH")?.instance_name === names.searchIndex;
  const isNew = !runtime?.live || !hasSiteObject(runtime.live);
  // Without a label, a first deployment stopped before the Runtime was there.
  if (isNew && runtime?.label) return yield* new OldDatabase({ site: name });
  const key = bound("PAKSHI_WIDGET")?.text;
  const widgetHosts =
    needsWidget(build.definition) || key
      ? (yield* listDomains(name)).map(({ hostname }) => hostname)
      : null;
  const widget = key ? yield* readWidget(key) : null;
  const hosts = site?.url && widgetHosts ? [...widgetHosts, new URL(site.url).hostname].sort() : [];
  const uploadRuntime =
    (widgetHosts !== null &&
      (!widget ||
        widget.mode !== "managed" ||
        widget.clearanceLevel !== "no_clearance" ||
        widget.domains.toSorted().join(",") !== hosts.join(",") ||
        widget.modifiedOn !== bound("PAKSHI_WIDGET_VERSION")?.text ||
        !bound("PAKSHI_WIDGET_SECRET") ||
        hosts.join(",") !== bound("PAKSHI_WIDGET_HOSTS")?.text)) ||
    runtime?.label?.build !== runtimeFingerprint(deployment.runtime, asked.visitsWorker) ||
    isNew ||
    (search && !isSearchBound);

  // The live release runs with the new Runtime until visitors get the next one.
  const liveFormat = site?.label?.format;
  if (liveFormat !== undefined && refuseFormat(liveFormat, deployment.runtime.accepts) !== null)
    return yield* new LiveReleaseRefused({ site: name });

  const release = site?.label?.release;
  // A new Runtime can need new tables, and it only makes them for a new release.
  const same = !uploadRuntime && site?.label?.build === build.fingerprint;
  const client = runtime?.label && bucket !== null ? yield* openRuntime(runtime, bucket) : null;
  const status = !client ? null : same ? yield* client.status : yield* client.liveStatus;
  if (client)
    yield* checkScopeReplacement(deployment.runtime, build.definition, status, {
      site: site?.label,
      runtime: runtime?.label,
    });
  const current = same && status && release !== undefined ? releaseStatus(status, release) : null;
  if (status && current && hasStaffScope(build.definition))
    yield* checkScopePin(status, current.release, true);
  const unchanged =
    current?.version === deployment.runtime.version
      ? { release: current.release, activate: !current.active }
      : null;

  const createWorkflow = build.definition.handlers.workflows.length > 0 && !workflows;
  const plan: Plan = {
    ...deployment,
    found,
    isNew,
    place: isNew ? (deployment.visitors ?? placeOf(timeZone)) : readPlace(runtime.live),
    missing: [
      ...(site?.live ? [] : [`the Worker ${names.site}`]),
      ...(runtime?.live ? [] : [`the Worker ${names.runtime}`]),
      ...(bucket === null ? [`the bucket ${names.bucket}`] : []),
      ...(search && !hasSearchIndex ? [`the search index ${names.searchIndex}`] : []),
      ...(found.backups ? [] : [`the workflow ${names.backups}`]),
      ...(createWorkflow ? [`the workflow ${names.workflows}`] : []),
    ],
    widgetHosts,
    uploadRuntime,
    createWorkflow,
    unchanged,
    secrets: findMissingSecrets(build.definition, {
      site: namesIn(site),
      runtime: namesIn(runtime),
    }),
    // Before the first release is live, the Runtime is only a placeholder.
    leftBehind:
      client && site?.label && !unchanged
        ? yield* client.leftBehind(build.definition)
        : { values: [], remarks: [], keptUntil: 0 },
  };
  return plan;
});

/** The steps of a plan in words, for a person who wants to know before it happens. */
export function describePlan({
  name,
  build,
  widgetHosts,
  found,
  isNew,
  place,
  missing,
  runtime,
  uploadRuntime,
  unchanged,
}: Plan) {
  const steps = missing.map((what) => `Create ${what}`);
  if (isNew)
    steps.push(
      place === null
        ? "Make the database near this computer"
        : `Make the database near visitors in ${nameOfPlace(place)}`,
    );
  if (widgetHosts && !unchanged)
    steps.push(
      ...widgetPlan(build.definition, [
        found.site?.url || name + " on workers.dev",
        ...widgetHosts,
      ]),
    );
  if (uploadRuntime) steps.push(`Upload Pakshi's Runtime, version ${runtime.version}`);
  if (!unchanged) steps.push("Make the database fit the site's definition");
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

/** Which secrets have no value yet, one text for each reason. */
export const secretWarnings = ({
  required,
  payments,
}: {
  readonly required: MissingSecrets["required"];
  readonly payments: readonly { readonly title: string; readonly keys: readonly string[] }[];
}) => [
  ...(required.length ? [new SecretsMissing({ names: required }).message] : []),
  ...payments.map(({ title, keys }) => describeNoPayments(title, keys)),
];

/** What is only asked before a site's first deployment. `null` if the database is where it should be. */
function describePlace({ name, build, visitors, place, isNew }: Plan) {
  if (visitors === null)
    return isNew
      ? `pakshi.json doesn't say where most visitors of ${name} are, so its database is made ${place === null ? "near this computer" : `near visitors in ${nameOfPlace(place)}, by the site's time zone ${build.definition.timeZone}`}. If they are somewhere else, set "visitors" there before the first deployment, such as "visitors": "western-europe". Later, only a move into a new site changes it.`
      : null;
  if (visitors === place) return null;
  return `The database of ${name} stays ${place === null ? "where it was made" : `near visitors in ${nameOfPlace(place)}`}, although pakshi.json says "visitors": "${visitors}" now. To move it, make a backup and restore it into a site with a new name.`;
}

/**
 * What the owner still has to do, one text for each thing. A site goes online without all of it,
 * except for the secrets that its own code or its sign-in reads.
 */
export const findWarnings = Effect.fn("findWarnings")(function* (plan: Plan) {
  const about = [describePlace(plan), yield* checkSender(plan.build.definition)];
  return [...secretWarnings(plan.secrets), ...about.filter((text) => text !== null)];
});
