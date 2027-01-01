import type { GitUse } from "@repo/cloud-contract";
import type { Installation } from "@repo/cloud-contract/installation";
import {
  Account,
  type BuildManifest,
  Cloudflare,
  Credentials,
  type describeLeftWebhooks,
  Progress,
  RequestsForOthers,
} from "@repo/deploy/shared";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Redacted from "effect/Redacted";
import * as Scheduler from "effect/Scheduler";

import { bucketBindingLayer, type BuildsBucket } from "./account/bucket-binding.ts";
import { directoryBindingLayer, type DirectoryNamespace } from "./account/directory.ts";
import { exportDatabase, planBackup } from "./backup.ts";
import { findUpload, offerBuild } from "./builds/offer.ts";
import { bundledVersion, withOwn, type OwnRuntime } from "./builds/own-runtime.ts";
import { findFormats } from "./builds/runtimes.ts";
import { listBuilds } from "./builds/store.ts";
import { converge } from "./deploy/converge.ts";
import { findLive, isNameTaken, type Seen } from "./deploy/look.ts";
import { planDeployment } from "./deploy/plan.ts";
import { endPreview, previewEmails, previewLink, putPreview } from "./deploy/preview.ts";
import { closeDoors } from "./deploy/runtime-client.ts";
import { NoteRelease, type Wanted } from "./deploy/step.ts";
import { type ClaimedDomain, domainRecords, removeDomain, setDomain } from "./domains.ts";
import { findFailures, findRequest } from "./failures.ts";
import { lastTime, noteTime } from "./last-time.ts";
import {
  advanceOwnership,
  type DoorPurpose,
  findGivenUp,
  findLeftBehind,
  inviteFirstOwner,
  succession,
  linkForAccount,
  openDoor,
  removePeople,
  renewKey,
} from "./live-runtime.ts";
import { type Outcome, outcomeOf } from "./outcome.ts";
import { BucketRemoved, Platform, type Project } from "./platform.ts";
import { reconcile, type Reconciled } from "./reconcile.ts";
import { findMoment, rewind } from "./rewind.ts";
import type { SearchControl } from "./search-allowances.ts";
import {
  completeSecrets,
  deleteSecret,
  describeSecrets,
  type SecretReader,
  setSecret,
} from "./secrets.ts";
import { askGit, type ChangedFile, checkSource, findChanges, openSource } from "./source.ts";
import { changeTraffic, readTraffic } from "./traffic.ts";
import type { UsageControl } from "./usage.ts";

export {
  SearchAdministrator,
  SearchSites,
  SearchRequest,
  type SearchEdit,
  type SearchChange,
  type SearchResult,
  type SearchPolicy,
  type SearchReport,
} from "./search-allowances.ts";
export {
  type SiteSearch,
  type SiteMail,
  type SiteAudio,
  type SiteWorkflow,
  type FileCapacity,
  type SearchWarning,
  UsageOwner,
  UsageChange,
  usageArguments,
  usagePageSize,
} from "./usage.ts";
export { TrafficEdit } from "./traffic.ts";
export { queryBilling, type BillingReport } from "./billing.ts";
export type LeftWebhooks = Parameters<typeof describeLeftWebhooks>[0];
export { Wanted, type Wish } from "./deploy/step.ts";
export type { DoorPurpose } from "./live-runtime.ts";
export type { Reconciled, Seen };
export type { Preview, PreviewEmail } from "./deploy/preview.ts";
export type { BuildsBucket, DirectoryNamespace, Outcome, OwnRuntime };
export type { Project } from "./platform.ts";
export type { SecretReader } from "./secrets.ts";
export type { ChangedFile };

export interface EngineSettings {
  readonly installation: Installation;
  /** The Cloudflare account of the projects. */
  readonly account: string;
  /** Lets the engine change Workers, R2, AI Search and Artifacts and read Workers Observability. */
  readonly token: string;
  /** The bucket with the builds of all projects. */
  readonly builds: BuildsBucket;
  readonly bucketRemoved?: (projectId: string, previewId: string | null) => Promise<void>;
  /** What the edge reads. */
  readonly directory: DirectoryNamespace;
  /** The Runtime that this program brings along for the projects. */
  readonly runtime: OwnRuntime;
  /** Instead of the global one. */
  readonly fetch?: typeof globalThis.fetch;
  /** Instead of the computer's own, for tests. */
  readonly clock?: Clock.Clock;
}

/** All projects share 1,200 requests in five minutes, and somebody has to be able to mend things. */
const requestsForOthers = 100;

const layerOf = ({
  installation,
  account,
  token,
  builds,
  directory,
  ...settings
}: EngineSettings) =>
  Cloudflare.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        bucketBindingLayer(builds),
        settings.bucketRemoved ? Layer.succeed(BucketRemoved, settings.bucketRemoved) : Layer.empty,
        directoryBindingLayer(directory),
        Layer.succeed(RequestsForOthers, requestsForOthers),
        Layer.succeed(Platform, installation),
        Layer.succeed(Account, { id: account }),
        Layer.succeed(Credentials, { token: Effect.succeed(Redacted.make(token)) }),
        // One isolate answers many requests, and work for one must never wait in the queue of another.
        Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync")),
        settings.clock ? Layer.succeed(Clock.Clock, settings.clock) : Layer.empty,
        FetchHttpClient.layer.pipe(
          Layer.provideMerge(
            Layer.succeed(
              FetchHttpClient.Fetch,
              // Looked up for each request, because this lives longer than what a test puts there.
              settings.fetch ?? ((input, init) => globalThis.fetch(input, init)),
            ),
          ),
        ),
      ),
    ),
  );

/** The functions of `calls` for a program without Effect. */
type Promised<Calls> = {
  readonly [Name in keyof Calls]: Calls[Name] extends (
    ...args: infer Args
  ) => Effect.Effect<infer Found, infer _E, infer _R>
    ? (...args: Args) => Promise<Found>
    : never;
};

/**
 * What the Cloud site can ask. What asks Cloudflare's API gives an `Outcome`, and fails only if the
 * platform itself does, which nobody but its operator can change.
 */
const callsWith = (runtime: OwnRuntime) => ({
  /** See `converge.ts`. `wanted` reads the project's record, and `report` hears each step. */
  converge: (
    project: Project,
    {
      wanted,
      noteRelease = async () => {},
      report = async () => {},
    }: {
      readonly wanted: () => Promise<Wanted | null>;
      /** Has to write the release into the project's record, as the `known` of what is wanted. */
      readonly noteRelease?: (release: number) => Promise<void>;
      readonly report?: (step: string) => Promise<void>;
    },
  ) =>
    outcomeOf(
      // Without the signal that Effect would pass, which can't go to another Worker.
      converge(
        project,
        Effect.promise(() => wanted()),
      ).pipe(
        Effect.provideService(NoteRelease, (release) => Effect.promise(() => noteRelease(release))),
        Effect.provideService(Progress, (step) => Effect.promise(() => report(step))),
      ),
    ),
  /** What a project is now, whatever was wanted. */
  findLive: (project: Project) => outcomeOf(findLive(project)),
  /** What a deployment of this build with this Runtime would do. See `plan.ts`. */
  planDeployment: (project: Project, manifest: BuildManifest, runtime: string) =>
    outcomeOf(planDeployment(project, manifest, runtime)),
  findLeftBehind: (project: Project, build: string) => outcomeOf(findLeftBehind(project, build)),
  /** See `builds/store.ts`. */
  listBuilds: (project: Project) => outcomeOf(listBuilds(project)),
  previewRuntime: () => Effect.map(withOwn(runtime), ({ version }) => version),
  putPreview: (
    project: Project,
    asked: Parameters<typeof putPreview>[1],
    record: Parameters<typeof putPreview>[2],
  ) =>
    outcomeOf(
      Effect.flatMap(bundledVersion(runtime), (version) =>
        putPreview(project, asked, record, version),
      ),
    ),
  endPreview: (project: Project, id: string) => outcomeOf(endPreview(project, id)),
  previewLink: (project: Project, id: string, email: string) =>
    outcomeOf(previewLink(project, id, email)),
  previewEmails: (project: Project, id: string, skip: number) =>
    outcomeOf(previewEmails(project, id, skip)),
  isNameTaken: (name: string) =>
    outcomeOf(Effect.map(isNameTaken(name), (isTaken) => ({ isTaken }))),
  setSecret: (
    project: Project,
    secret: { readonly name: string; readonly value: string; readonly reader: SecretReader },
  ) => outcomeOf(setSecret(project, { ...secret, value: Redacted.make(secret.value) })),
  completeSecrets: (
    project: Project,
    build: string,
    secrets: readonly {
      readonly name: string;
      readonly value: string;
      readonly reader: SecretReader;
    }[],
  ) =>
    outcomeOf(
      completeSecrets(
        project,
        build,
        secrets.map((secret) => ({ ...secret, value: Redacted.make(secret.value) })),
      ),
    ),
  listSecrets: (project: Project, build: string | null = null) =>
    outcomeOf(describeSecrets(project, build)),
  deleteSecret: (project: Project, name: string) => outcomeOf(deleteSecret(project, name)),
  /** See `domains.ts`. This one changes nothing and asks nobody. */
  domainRecords: (project: Project, domain: ClaimedDomain) =>
    outcomeOf(Effect.map(domainRecords(project, domain), (records) => ({ records }))),
  setDomain: (project: Project, domain: ClaimedDomain) => outcomeOf(setDomain(project, domain)),
  removeDomain: (project: Project, hostname: string) => outcomeOf(removeDomain(project, hostname)),
  /** See `live-runtime.ts`. */
  advanceOwnership: (project: Project, ownership: number, reserve: () => Promise<boolean>) =>
    outcomeOf(advanceOwnership(project, ownership, reserve)),
  succession: (
    project: Project,
    request: Parameters<typeof succession>[1],
    authorize: () => Promise<boolean>,
  ) => outcomeOf(succession(project, request, authorize)),
  inviteFirstOwner: (
    project: Project,
    input: Parameters<typeof inviteFirstOwner>[1],
    authorize: () => Promise<boolean>,
  ) => outcomeOf(inviteFirstOwner(project, input, authorize)),
  openDoor: (project: Project, purpose: DoorPurpose, holders: readonly string[]) =>
    outcomeOf(openDoor(project, purpose, holders)),
  closeDoors: (project: Project, id: string) => outcomeOf(Effect.as(closeDoors(project, [id]), {})),
  findGivenUp: (project: Project) => outcomeOf(findGivenUp(project)),
  linkForAccount: (project: Project, email: string) => outcomeOf(linkForAccount(project, email)),
  removePeople: (project: Project, people: Parameters<typeof removePeople>[1]) =>
    outcomeOf(removePeople(project, people)),
  /** Gives the project's site another key, which signs everybody out there. */
  renewKey: (project: Project) => outcomeOf(renewKey(project)),
  /** See `failures.ts`. */
  findFailures: (project: Project, most: number) => outcomeOf(findFailures(project, most)),
  findRequest: (project: Project, request: string) => outcomeOf(findRequest(project, request)),
  readTraffic: (names: readonly string[]) => outcomeOf(readTraffic(names)),
  changeTraffic: (...args: Parameters<typeof changeTraffic>) => outcomeOf(changeTraffic(...args)),

  /** See `backup.ts`. */
  planBackup: (project: Project) => outcomeOf(planBackup(project)),
  exportDatabase: (project: Project, bookmark: string) =>
    outcomeOf(exportDatabase(project, bookmark)),
  /** See `rewind.ts`. */
  findMoment: (project: Project, at: Date) => outcomeOf(findMoment(project, at)),
  rewind: (
    project: Project,
    {
      note,
      report,
      ...to
    }: Omit<Parameters<typeof rewind>[1], "note"> & {
      readonly note: (wayBack: string) => Promise<void>;
      readonly report: (step: string) => Promise<void>;
    },
  ) =>
    outcomeOf(
      rewind(project, { ...to, note: (wayBack) => Effect.promise(() => note(wayBack)) }).pipe(
        Effect.provideService(Progress, (step) => Effect.promise(() => report(step))),
      ),
    ),
  /** See `source.ts`. */
  checkSource: (project: Project, source: Parameters<typeof checkSource>[1]) =>
    outcomeOf(checkSource(project, source)),
  openSource: (project: Project) => outcomeOf(openSource(project)),
  findChanges: (project: Project, commits: Parameters<typeof findChanges>[1]) =>
    outcomeOf(findChanges(project, commits)),
  askGit: (project: Project, use: GitUse, request: Request) =>
    outcomeOf(askGit(project, use, request)),
  reconcile: (projects: readonly (Project & { readonly wanted: Wanted })[]) =>
    outcomeOf(reconcile(projects)),
  /** These ask only R2. */
  findFormats,
  /** See `last-time.ts`. */
  lastTime: () => lastTime,
  noteTime,
  /** See `builds/offer.ts`. */
  offerBuild: (project: Project, manifest: BuildManifest, needed: readonly string[]) =>
    outcomeOf(offerBuild(project, manifest, needed)),
  findUpload: (project: Project, build: string, hash: string) =>
    outcomeOf(findUpload(project, build, hash)),
  /** See `builds/own-runtime.ts`. */
  listRuntimes: () => Effect.map(withOwn(runtime), ({ stored }) => stored),
});

/** What is left of Cloudflare's limit is remembered between the calls, so keep what this returns. */
const promised = <
  R,
  Calls extends {
    readonly [name: string]: (...args: never[]) => Effect.Effect<unknown, Error, R>;
  },
>(
  layer: Layer.Layer<R>,
  all: Calls,
) => {
  const runtime = ManagedRuntime.make(layer);
  // SAFETY: Each function takes what it took, and its promise has what its Effect finds.
  return Object.fromEntries(
    Object.entries(all).map(([name, call]) => [
      name,
      (...args: never[]) => runtime.runPromise(call(...args)),
    ]),
  ) as Promised<Calls>;
};

export { previewExpiry } from "@repo/cloud-edge/names";
export { buildFolders } from "./builds/store.ts";
export { domainKey } from "./claims.ts";
export { widgetFile, Widgets } from "./turnstile.ts";

/** The engine, for whoever has its token and its bindings. The Cloud site asks the one in `cloud/engine`. */
export const openEngine = (settings: EngineSettings) =>
  promised(layerOf(settings), callsWith(settings.runtime));

/** What the Cloud site's binding to the engine can do. */
export type Engine = Omit<ReturnType<typeof openEngine>, "findUpload"> &
  SearchControl &
  UsageControl & {
    /** Takes one file of a build that was offered, if it is what the build says. */
    readonly uploadFile: (
      project: Project,
      build: string,
      file: { readonly hash: string; readonly body: ReadableStream },
    ) => Promise<Outcome>;
  };
