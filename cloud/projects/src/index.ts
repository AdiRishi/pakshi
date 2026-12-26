import type { GitUse } from "@repo/cloud-contract";
import {
  Account,
  type BuildManifest,
  Cloudflare,
  Credentials,
  describeLeftWebhooks,
  Progress,
  RequestsForOthers,
  type RuntimeBuild,
} from "@repo/deploy/shared";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Redacted from "effect/Redacted";
import * as Scheduler from "effect/Scheduler";

import { BucketKeys } from "./account/bucket.ts";
import { exportDatabase, planBackup } from "./backup.ts";
import { offerBuild } from "./builds/offer.ts";
import { findFormats, listRuntimes, publishRuntime } from "./builds/runtimes.ts";
import { listBuilds } from "./builds/store.ts";
import { refuseUpgrade } from "./deploy/check-build.ts";
import { converge } from "./deploy/converge.ts";
import { isNameTaken, type Seen } from "./deploy/look.ts";
import { planDeployment } from "./deploy/plan.ts";
import { endPreview, findLive, type PreviewRecord, putPreview } from "./deploy/preview.ts";
import { NoteRelease, type Wanted } from "./deploy/step.ts";
import { type ClaimedDomain, domainRecords, removeDomain, setDomain } from "./domains.ts";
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
export type { Wanted, Wish } from "./deploy/step.ts";
export type { DoorPurpose } from "./live-runtime.ts";
export type { Reconciled, Seen };
export type { Outcome } from "./outcome.ts";
export { Installation, type Project } from "./platform.ts";
export type { SecretReader } from "./secrets.ts";
export type { ChangedFile };

export interface CloudSettings {
  readonly installation: Installation;
  /** The Cloudflare account of the projects. */
  readonly account: string;
  /** Lets this program change Workers, R2, KV and Artifacts there. */
  readonly token: string;
  /** For R2's S3 API. They read and write the bucket with the builds, and sign the uploads. */
  readonly bucketKeys: { readonly id: string; readonly secret: string };
  /** Instead of the global one. */
  readonly fetch?: typeof globalThis.fetch;
  /** Instead of the computer's own, for tests. */
  readonly clock?: Clock.Clock;
}

/** All projects share 1,200 requests in five minutes, and somebody has to be able to mend things. */
const requestsForOthers = 100;

/**
 * Every method that asks Cloudflare's API gives an `Outcome`, and rejects only if the platform itself
 * fails, which nobody but its operator can change. What is left of Cloudflare's limit is remembered
 * between the calls, so keep what this returns.
 */
export function openCloud(settings: CloudSettings) {
  const { installation, account, token, bucketKeys } = settings;
  const layer = Cloudflare.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(RequestsForOthers, requestsForOthers),
        Layer.succeed(Platform, installation),
        Layer.succeed(Account, { id: account }),
        Layer.succeed(Credentials, { token: Effect.succeed(Redacted.make(token)) }),
        Layer.succeed(BucketKeys, {
          id: bucketKeys.id,
          secret: Redacted.make(bucketKeys.secret),
        }),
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
  const runtime = ManagedRuntime.make(layer);
  const answer = <Found extends object, E extends { readonly message: string }>(
    work: Effect.Effect<Found, E, Layer.Success<typeof layer>>,
  ) => runtime.runPromise(outcomeOf(work));

  return {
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
      answer(
        converge(project, Effect.promise(wanted)).pipe(
          Effect.provideService(NoteRelease, (release) =>
            Effect.promise(() => noteRelease(release)),
          ),
          Effect.provideService(Progress, (step) => Effect.promise(() => report(step))),
        ),
      ),
    /** What a project is now, whatever was wanted. */
    findLive: (project: Project) => answer(findLive(project)),
    /** What a deployment of this build with this Runtime would do. See `plan.ts`. */
    planDeployment: (project: Project, manifest: BuildManifest, runtime: string) =>
      answer(planDeployment(project, manifest, runtime)),
    findLeftBehind: (project: Project, build: string) => answer(findLeftBehind(project, build)),
    /** See `offer.ts`. */
    offerBuild: (project: Project, manifest: BuildManifest, needed: readonly string[]) =>
      answer(offerBuild(project, manifest, needed)),
    /** See `builds/store.ts`. */
    listBuilds: (project: Project) => answer(listBuilds(project)),
    /** See `preview.ts`. Taking the project offline ends its preview too. */
    putPreview: (project: Project, build: string, record: PreviewRecord) =>
      answer(putPreview(project, build, record)),
    endPreview: (project: Project, isOver = async () => true) =>
      answer(endPreview(project, isOver)),
    isNameTaken: (name: string) =>
      answer(Effect.map(isNameTaken(name), (isTaken) => ({ isTaken }))),
    setSecret: (
      project: Project,
      secret: { readonly name: string; readonly value: string; readonly reader: SecretReader },
    ) => answer(setSecret(project, { ...secret, value: Redacted.make(secret.value) })),
    listSecrets: (project: Project, build: string | null = null) =>
      answer(describeSecrets(project, build)),
    deleteSecret: (project: Project, name: string) => answer(deleteSecret(project, name)),
    /** See `domains.ts`. This one changes nothing and asks nobody. */
    domainRecords: (project: Project, domain: ClaimedDomain) =>
      answer(Effect.map(domainRecords(project, domain), (records) => ({ records }))),
    setDomain: (project: Project, domain: ClaimedDomain) => answer(setDomain(project, domain)),
    removeDomain: (project: Project, hostname: string) => answer(removeDomain(project, hostname)),
    /** See `live-runtime.ts`. */
    openDoor: (project: Project, purpose: DoorPurpose, holder: string) =>
      answer(openDoor(project, purpose, holder)),
    linkForOwner: (project: Project, asked: Parameters<typeof linkForOwner>[1]) =>
      answer(linkForOwner(project, asked)),
    findGivenUp: (project: Project) => answer(findGivenUp(project)),
    linkForAccount: (project: Project, email: string) => answer(linkForAccount(project, email)),
    removePeople: (project: Project, people: Parameters<typeof removePeople>[1]) =>
      answer(removePeople(project, people)),
    /** Gives the project's site another key, which signs everybody out there. */
    renewKey: (project: Project) => answer(renewKey(project)),
    /** See `backup.ts`. */
    planBackup: (project: Project) => answer(planBackup(project)),
    exportDatabase: (project: Project, bookmark: string) =>
      answer(exportDatabase(project, bookmark)),
    /** See `rewind.ts`. */
    findMoment: (project: Project, at: Date) => answer(findMoment(project, at)),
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
      answer(
        rewind(project, { ...to, note: (wayBack) => Effect.promise(() => note(wayBack)) }).pipe(
          Effect.provideService(Progress, (step) => Effect.promise(() => report(step))),
        ),
      ),
    /** See `source.ts`. */
    openSource: (project: Project) => answer(openSource(project)),
    findChanges: (project: Project, commits: Parameters<typeof findChanges>[1]) =>
      answer(findChanges(project, commits)),
    askGit: (project: Project, use: GitUse, request: Request) =>
      answer(askGit(project, use, request)),
    reconcile: (projects: readonly (Project & { readonly wanted: Wanted })[]) =>
      answer(reconcile(projects)),
    /** These ask only R2, and reject if that fails. */
    publishRuntime: (build: RuntimeBuild) => runtime.runPromise(publishRuntime(build)),
    listRuntimes: () => runtime.runPromise(listRuntimes()),
    findFormats: (version: string) => runtime.runPromise(findFormats(version)),
    /** See `last-time.ts`. */
    lastTime: () => runtime.runPromise(lastTime()),
    noteTime: (time: Date) => runtime.runPromise(noteTime(time)),
  };
}
export type Cloud = ReturnType<typeof openCloud>;
