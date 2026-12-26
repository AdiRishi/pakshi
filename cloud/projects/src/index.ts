import type { KVNamespace, R2Bucket } from "@cloudflare/workers-types";
import type { GitUse } from "@repo/cloud-contract";
import type { Limits } from "@repo/cloud-contract/limits";
import {
  Account,
  type BuildManifest,
  Cloudflare,
  Credentials,
  describeLeftWebhooks,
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

import { bucketBindingLayer } from "./account/bucket-binding.ts";
import { BucketKeys, bucketWithKeysLayer } from "./account/bucket-with-keys.ts";
import { directoryBindingLayer, directoryOverApiLayer, tellLimits } from "./account/directory.ts";
import { exportDatabase, planBackup } from "./backup.ts";
import { findUpload, offerBuild, offerWithAddresses } from "./builds/offer.ts";
import { listWithOwn, type OwnRuntime } from "./builds/own-runtime.ts";
import { findFormats, listRuntimes, publishRuntime } from "./builds/runtimes.ts";
import { listBuilds } from "./builds/store.ts";
import { refuseUpgrade } from "./deploy/check-build.ts";
import { converge } from "./deploy/converge.ts";
import { isNameTaken, type Seen } from "./deploy/look.ts";
import { planDeployment } from "./deploy/plan.ts";
import { endPreview, findLive, type PreviewRecord, putPreview } from "./deploy/preview.ts";
import { NoteRelease, type Wanted } from "./deploy/step.ts";
import { type ClaimedDomain, domainRecords, removeDomain, setDomain } from "./domains.ts";
import { findFailures, findRequest } from "./failures.ts";
import { lastTime, noteTime } from "./last-time.ts";
import {
  type DoorPurpose,
  findGivenUp,
  findLeftBehind,
  linkForAccount,
  linkForOwner,
  openDoor,
  removePeople,
  renewKey,
} from "./live-runtime.ts";
import { outcomeOf } from "./outcome.ts";
import { type Installation, Platform, type Project } from "./platform.ts";
import { reconcile, type Reconciled } from "./reconcile.ts";
import { findMoment, rewind } from "./rewind.ts";
import { deleteSecret, describeSecrets, type SecretReader, setSecret } from "./secrets.ts";
import { askGit, type ChangedFile, findChanges, openSource } from "./source.ts";

export { describeLeftWebhooks, refuseUpgrade };
export type LeftWebhooks = Parameters<typeof describeLeftWebhooks>[0];
export { Wanted, type Wish } from "./deploy/step.ts";
export type { DoorPurpose } from "./live-runtime.ts";
export type { Reconciled, Seen };
export type { Outcome } from "./outcome.ts";
export { Installation, type Project } from "./platform.ts";
export { packRuntime } from "./builds/runtimes.ts";
export type { SecretReader } from "./secrets.ts";
export type { ChangedFile };

interface Common {
  readonly installation: Installation;
  /** The Cloudflare account of the projects. */
  readonly account: string;
  /** Lets this program change Workers, R2, KV and Artifacts there. */
  readonly token: string;
  /** Instead of the global one. */
  readonly fetch?: typeof globalThis.fetch;
  /** Instead of the computer's own, for tests. */
  readonly clock?: Clock.Clock;
}
export interface CloudSettings extends Common {
  /** For R2's S3 API. They read and write the bucket with the builds, and sign the uploads. */
  readonly bucketKeys: { readonly id: string; readonly secret: string };
}
export interface EngineSettings extends Common {
  readonly builds: R2Bucket;
  readonly directory: KVNamespace;
  /** What the Worker brings along for the projects. */
  readonly runtime: OwnRuntime;
}

/** All projects share 1,200 requests in five minutes, and somebody has to be able to mend things. */
const requestsForOthers = 100;

const commonLayer = ({ installation, account, token, ...settings }: Common) =>
  Cloudflare.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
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
 * What a program can ask. What asks Cloudflare's API gives an `Outcome`, and fails only if the
 * platform itself does, which nobody but its operator can change.
 */
const calls = {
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
  /** See `preview.ts`. Taking the project offline ends its preview too. */
  putPreview: (project: Project, build: string, record: PreviewRecord) =>
    outcomeOf(putPreview(project, build, record)),
  endPreview: (project: Project, isOver = async () => true) =>
    outcomeOf(endPreview(project, isOver)),
  isNameTaken: (name: string) =>
    outcomeOf(Effect.map(isNameTaken(name), (isTaken) => ({ isTaken }))),
  setSecret: (
    project: Project,
    secret: { readonly name: string; readonly value: string; readonly reader: SecretReader },
  ) => outcomeOf(setSecret(project, { ...secret, value: Redacted.make(secret.value) })),
  listSecrets: (project: Project, build: string | null = null) =>
    outcomeOf(describeSecrets(project, build)),
  deleteSecret: (project: Project, name: string) => outcomeOf(deleteSecret(project, name)),
  /** See `domains.ts`. This one changes nothing and asks nobody. */
  domainRecords: (project: Project, domain: ClaimedDomain) =>
    outcomeOf(Effect.map(domainRecords(project, domain), (records) => ({ records }))),
  setDomain: (project: Project, domain: ClaimedDomain) => outcomeOf(setDomain(project, domain)),
  removeDomain: (project: Project, hostname: string) => outcomeOf(removeDomain(project, hostname)),
  /** See `live-runtime.ts`. */
  openDoor: (project: Project, purpose: DoorPurpose, holder: string) =>
    outcomeOf(openDoor(project, purpose, holder)),
  linkForOwner: (project: Project, asked: Parameters<typeof linkForOwner>[1]) =>
    outcomeOf(linkForOwner(project, asked)),
  findGivenUp: (project: Project) => outcomeOf(findGivenUp(project)),
  linkForAccount: (project: Project, email: string) => outcomeOf(linkForAccount(project, email)),
  removePeople: (project: Project, people: Parameters<typeof removePeople>[1]) =>
    outcomeOf(removePeople(project, people)),
  /** Gives the project's site another key, which signs everybody out there. */
  renewKey: (project: Project) => outcomeOf(renewKey(project)),
  /** See `failures.ts`. */
  findFailures: (project: Project, most: number) => outcomeOf(findFailures(project, most)),
  findRequest: (project: Project, request: string) => outcomeOf(findRequest(project, request)),
  /** For all projects at once. What this doesn't name has no number of its own any more. */
  setLimits: (limits: Limits) => outcomeOf(Effect.as(tellLimits(limits), {})),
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
};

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

/** For a program outside of Cloudflare, or one without a binding to the bucket and the directory. */
export const openCloud = ({ bucketKeys, ...settings }: CloudSettings) =>
  promised(
    Layer.mergeAll(bucketWithKeysLayer, directoryOverApiLayer).pipe(
      Layer.provideMerge(
        Layer.succeed(BucketKeys, {
          id: bucketKeys.id,
          secret: Redacted.make(bucketKeys.secret),
        }),
      ),
      Layer.provideMerge(commonLayer(settings)),
    ),
    {
      ...calls,
      /** See `offer.ts`. */
      offerBuild: (project: Project, manifest: BuildManifest, needed: readonly string[]) =>
        outcomeOf(offerWithAddresses(project, manifest, needed)),
      publishRuntime,
      listRuntimes: () => listRuntimes,
    },
  );
export type Cloud = ReturnType<typeof openCloud>;

/** For the engine, which has both as bindings and brings the Runtime along. */
export const openEngine = ({ builds, directory, runtime, ...settings }: EngineSettings) =>
  promised(
    Layer.mergeAll(bucketBindingLayer(builds), directoryBindingLayer(directory)).pipe(
      Layer.provideMerge(commonLayer(settings)),
    ),
    {
      ...calls,
      /** See `offer.ts`. */
      offerBuild: (project: Project, manifest: BuildManifest, needed: readonly string[]) =>
        outcomeOf(offerBuild(project, manifest, needed)),
      findUpload: (project: Project, build: string, hash: string) =>
        outcomeOf(findUpload(project, build, hash)),
      listRuntimes: () => listWithOwn(runtime),
    },
  );
export type Engine = ReturnType<typeof openEngine>;
