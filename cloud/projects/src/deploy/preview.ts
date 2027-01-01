import { randomBytes } from "node:crypto";

import { previewExpiry, previewParent } from "@repo/cloud-edge/names";
import { SimulationApi } from "@repo/definition/deployment-api";
import { day } from "@repo/definition/time";
import type { OutgoingEmail } from "@repo/definition/wire";
import {
  createBucket,
  needsWidget,
  deleteBucket,
  findBucket,
  openPage,
  orderHeaders,
  testRelease,
} from "@repo/deploy/shared";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schema from "effect/Schema";

import { deleteObject, jsonObject, listObjects, writeObject } from "../account/bucket.ts";
import { deleteScript, uploadScript } from "../account/scripts.ts";
import { claimKey, claimOf, environment, mostPreviews, previewIds } from "../builds/previews.ts";
import { runtimeForBuild } from "../builds/runtimes.ts";
import { folderOf, readBuild } from "../builds/store.ts";
import { checkLease, holding } from "../lease.ts";
import { Later, ProjectRefused } from "../outcome.ts";
import {
  releaseBucket,
  namesOf,
  Platform,
  type Project,
  siteAddress,
  studioAddress,
} from "../platform.ts";
import { reconcileWidgets } from "../turnstile.ts";
import { checkBuild } from "./check-build.ts";
import { orCantStart } from "./deploy-release.ts";
import type { SiteLabel } from "./labels.ts";
import { scriptsOf } from "./look.ts";
import { keyFor, openRuntime } from "./runtime-client.ts";
import { readyToUpload, runtimeSettingsOf, uploadOf } from "./runtime-script.ts";
import { siteSettingsOf, siteScript, uploadFiles, versionOf } from "./site-script.ts";

interface PreviewRequest {
  readonly build: string;
  readonly runtime: string;
  readonly until: Date;
}

export interface Preview extends PreviewRequest {
  readonly id: string;
  readonly address: string;
  readonly studio: string;
  readonly release: number;
}

export type PreviewEmail = Pick<OutgoingEmail, "id" | "to" | "subject" | "text">;

interface PreviewRecord {
  readonly claim: (id: string) => Promise<void>;
  readonly note: (preview: Preview) => Promise<void>;
}

const scriptsFor = Effect.fnUntraced(function* (preview: Project) {
  const { site, runtime } = yield* scriptsOf(preview);
  return { runtime, site: { ...site, namespace: (yield* Platform).previews } };
});

const expires = ({ name }: Project) => jsonObject(previewExpiry(name), Schema.Finite);

/** Revoke both addresses first. Leave the claim until every resource is gone. */
const dismantle = Effect.fn("dismantle")(function* (project: Project, id: string) {
  const preview = environment(id);
  yield* deleteObject(previewExpiry(preview.name));
  const { site, runtime } = yield* scriptsFor(preview);
  yield* deleteScript(site);
  yield* deleteScript(runtime);
  const { bucket } = yield* namesOf(preview);
  if ((yield* findBucket(bucket)) && !(yield* deleteBucket(bucket, "10 seconds")))
    return yield* new Later({ reason: "Cloudflare is still deleting the preview's files." });
  yield* releaseBucket(project.id, id);
  const folder = folderOf(preview);
  for (const { key } of yield* listObjects(folder)) yield* deleteObject(folder + key);
  yield* deleteObject(claimKey(project, id));
});

export const removePreview = (project: Project, id: string) =>
  holding(environment(id), dismantle(project, id));

export const endPreview = Effect.fn("endPreview")(function* (project: Project, id: string) {
  // A production deployment can hold the lease for minutes. Withdraw access without waiting.
  if (yield* claimOf(project, id).read) yield* deleteObject(previewExpiry(environment(id).name));
  return yield* holding(
    project,
    Effect.gen(function* () {
      if (yield* claimOf(project, id).read) yield* removePreview(project, id);
      return {};
    }),
  );
});

const week = 7 * day;

const reserve = Effect.fnUntraced(function* (
  project: Project,
  asked: PreviewRequest,
  record: PreviewRecord,
  bundled: string,
) {
  const { build, runtime, until } = asked;
  if (runtime !== bundled)
    return yield* new ProjectRefused({
      reason: "Use the Runtime installed with this Pakshi Cloud for a preview.",
    });
  const now = yield* Clock.currentTimeMillis;
  if (until.getTime() <= now || until.getTime() > now + week)
    return yield* new ProjectRefused({ reason: "A preview can stay for up to a week." });
  if ((yield* previewIds(project)).length >= mostPreviews)
    return yield* new ProjectRefused({
      reason: "End an existing preview before creating another.",
    });

  const manifest = yield* readBuild(project, build);
  const candidate = yield* runtimeForBuild(project, runtime, manifest);
  yield* checkBuild(manifest, candidate, null, []);
  const id = randomBytes(16).toString("hex");
  yield* Effect.promise(() => record.claim(id));
  yield* checkLease(project);
  yield* claimOf(project, id).write(build);
  return { id, manifest, candidate };
});

const place = Effect.fnUntraced(function* (
  project: Project,
  { id, manifest, candidate }: Effect.Success<ReturnType<typeof reserve>>,
  asked: PreviewRequest,
  record: PreviewRecord,
) {
  const { build, runtime, until } = asked;
  const preview = environment(id);
  const { bucket } = yield* namesOf(preview);
  const target = yield* scriptsFor(preview);
  const address = yield* siteAddress(preview);
  const studio = yield* studioAddress(preview);
  const turnstile = needsWidget(manifest.definition);
  if (turnstile) yield* reconcileWidgets(project, []);
  const settings = yield* runtimeSettingsOf(preview, {
    runtime: candidate.version,
    config: {
      previewOf: project.id,
      ...(turnstile && { turnstile: project.id }),
      domain: null,
      place: null,
      secretsChange: "",
    },
  });
  const site = yield* siteSettingsOf(preview, manifest, project.id);
  // The project may have changed hands before this preview got its own lease.
  if (!(yield* claimOf(project, id).read))
    return yield* new ProjectRefused({ reason: "This preview has ended." });
  yield* writeObject(previewParent(preview.name), new TextEncoder().encode(project.name));
  yield* createBucket(bucket);
  const upload = yield* readyToUpload(
    target.runtime,
    candidate,
    {
      ...settings,
      label: { ...settings.label, project: project.id },
    },
    [],
    null,
  );
  yield* checkLease(preview);
  yield* uploadScript(target.runtime, upload);
  const open = yield* openRuntime(preview);
  const worker = uploadOf(settings.label);
  const next = open(candidate.version);
  yield* next.runs({ id: worker });
  const release = yield* next.prepare(manifest.definition);
  const label: SiteLabel = {
    project: project.id,
    build,
    runtime,
    worker,
    release,
    format: manifest.definition.format,
    settings: site.settings,
  };
  const { script, rules } = yield* siteScript(project, manifest, site, label);
  const proof = yield* uploadFiles(project, target.site, manifest, null);
  yield* checkLease(preview);
  yield* orCantStart(
    uploadScript(target.site, {
      ...script,
      assets: { proof, workerFirst: false, rules },
    }),
  );
  yield* open().activate(release);
  yield* checkLease(preview);
  if (until.getTime() <= (yield* Clock.currentTimeMillis))
    return yield* new ProjectRefused({ reason: "The preview expired during deployment." });
  yield* expires(preview).write(until.getTime());
  const ready = { build, runtime, until, id, address, studio, release };
  yield* Effect.promise(() => record.note(ready));
  return { ready, label };
});

export const putPreview = Effect.fn("putPreview")(function* (
  project: Project,
  asked: PreviewRequest,
  record: PreviewRecord,
  bundled: string,
) {
  const reserved = yield* holding(project, reserve(project, asked, record, bundled), {
    contention: "wait",
  });
  const preview = environment(reserved.id);
  const { ready, label } = yield* holding(
    preview,
    place(project, reserved, asked, record).pipe(
      Effect.onError(() =>
        checkLease(preview).pipe(Effect.andThen(dismantle(project, reserved.id)), Effect.ignore),
      ),
    ),
  );
  const problem = yield* testRelease({
    version: versionOf(label),
    release: label.release,
    open: openPage(ready.address),
  }).pipe(
    Effect.as(null),
    Effect.catchTags({
      SiteCrashed: () =>
        Effect.succeed("It can't show its pages. Check whether a page needs a secret."),
      NoAnswer: () =>
        Effect.succeed("It didn't answer in time. Open the address again in a minute."),
    }),
  );
  return { ...ready, problem };
});

const reviewing = Effect.fnUntraced(function* <A, E, R>(
  project: Project,
  id: string,
  read: (preview: Project, expiresAt: number) => Effect.Effect<A, E, R>,
) {
  const preview = environment(id);
  const ended = new ProjectRefused({ reason: "This preview is no longer available." });
  if (!(yield* claimOf(project, id).read)) return yield* ended;
  const checkActive = Effect.gen(function* () {
    const until = yield* expires(preview).read;
    if (!until || until <= (yield* Clock.currentTimeMillis)) return yield* ended;
    return until;
  });
  return yield* holding(
    preview,
    Effect.gen(function* () {
      const until = yield* checkActive;
      const result = yield* read(preview, until);
      // Withdrawal closes access before cleanup can acquire the lease.
      yield* checkActive;
      return result;
    }),
    { lease: "existing", contention: "wait" },
  );
});

export const previewLink = (project: Project, id: string, email: string) =>
  reviewing(
    project,
    id,
    Effect.fnUntraced(function* (preview, expiresAt) {
      const open = yield* openRuntime(preview);
      const { url } = yield* open().previewStudio(email);
      return { url, expiresAt };
    }),
  );

export const previewEmails = (project: Project, id: string, skip: number) =>
  reviewing(
    project,
    id,
    Effect.fnUntraced(function* (preview) {
      const headers = orderHeaders(yield* keyFor(preview, "everything"));
      const client = yield* HttpApiClient.make(SimulationApi, {
        baseUrl: yield* studioAddress(preview),
        transformClient: HttpClient.mapRequest(HttpClientRequest.setHeaders(headers)),
      });
      const messages = yield* client.simulation.emails({ query: { skip } }).pipe(
        Effect.timeout("10 seconds"),
        Effect.catchTag(["HttpClientError", "TimeoutError"], () =>
          Effect.fail(new Later({ reason: "The preview's Studio didn't answer." })),
        ),
      );
      const emails: readonly PreviewEmail[] = messages.map(({ id, to, subject, text }) => ({
        id,
        to,
        subject,
        text,
      }));
      return { emails };
    }),
  );
