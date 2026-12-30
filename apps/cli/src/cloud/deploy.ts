import { NotNow, type ProjectStatus, Refused } from "@repo/cloud-contract";
import {
  BuildManifest,
  describeLeftBehind,
  packBuild,
  report,
  secretWarnings,
  type SiteBuild,
} from "@repo/deploy";
import { encodeBuild } from "@repo/deploy/shared";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { confirmLeftBehind } from "../confirm.ts";
import { describeDeployed, describeSteps } from "../describe-deployment.ts";
import type { Answer } from "../output.ts";
import { isSpreading } from "../spreading.ts";
import { describeMissingKeys } from "./missing-keys.ts";
import type { CloudProject } from "./site.ts";
import { readSnapshot, saveSource } from "./source/save.ts";
import { whatStaysHere } from "./source/stays-here.ts";
import { waitUntilLive } from "./wait.ts";

const notArrived = new NotNow({ reason: "Some files didn't arrive. Run the command again." });

/** A build as Pakshi Cloud takes it. */
export const pack = Effect.fnUntraced(function* (site: SiteBuild) {
  const { manifest: packed, files } = packBuild(site);
  // Something that is wrong here is wrong in the site, and not in an answer of Pakshi Cloud.
  const manifest = yield* Schema.decodeEffect(BuildManifest)(packed).pipe(
    Effect.mapError(({ message }) => new Refused({ reason: message })),
  );
  return { manifest, files };
});

/** Sends the files that the platform doesn't have yet, and gives the ID of the build. */
const uploadFiles = Effect.fnUntraced(function* (
  { cloud, params }: CloudProject,
  { manifest, files }: Effect.Success<ReturnType<typeof pack>>,
) {
  const offer = cloud.project.offer({ params, payload: { manifest } });
  const { build, missing } = yield* offer;
  if (!missing.length) return build;
  yield* report(missing.length === 1 ? "Uploading a file" : `Uploading ${missing.length} files`);
  yield* Effect.forEach(
    missing,
    (hash) =>
      cloud.project.upload({
        params: { ...params, build, hash },
        payload: Stream.make(files.get(hash) ?? new Uint8Array()),
      }),
    { concurrency: 8, discard: true },
  );
  if ((yield* offer).missing.length) return yield* notArrived;
  return build;
});

export const upload = Effect.fnUntraced(function* (
  project: CloudProject,
  site: Effect.Success<ReturnType<typeof pack>>,
) {
  const { build: expected } = yield* encodeBuild(site.manifest);
  const snapshot = yield* Effect.result(readSnapshot(project, expected));
  if (Result.isFailure(snapshot) && snapshot.failure._tag === "Refused")
    return yield* snapshot.failure;
  const build = yield* uploadFiles(project, site);
  if (build !== expected) return yield* notArrived;
  if (Result.isFailure(snapshot))
    return { build, source: { commit: null, problem: snapshot.failure.message } };
  yield* report("Saving the source");
  return { build, source: yield* saveSource(project, build, snapshot.success) };
}, Effect.scoped);

export const uploadRelease = Effect.fnUntraced(function* (
  project: CloudProject,
  site: Effect.Success<ReturnType<typeof pack>>,
) {
  const { build, source } = yield* upload(project, site);
  if (source.commit === null)
    return yield* new Refused({
      reason: `Pakshi Cloud couldn't confirm the source. ${source.problem} No release was requested. Rebuild if the snapshot is missing or out of date, then run the command again.`,
    });
  return { build, commit: source.commit };
});

export function describeLive(
  before: ProjectStatus,
  { address, studio, missingKeys }: ProjectStatus,
  release: number,
) {
  return {
    texts: [
      ...(before.live
        ? []
        : [`Studio is at ${studio}. Ask a Studio owner for a staff invitation.`]),
      ...describeMissingKeys(missingKeys),
    ],
    data: {
      release,
      address,
      studio,
      changed: before.live?.release !== release,
      missingSecrets: missingKeys.map(({ name }) => name),
    },
  };
}

export const deployOnCloud = Effect.fnUntraced(function* <E, R>(
  project: CloudProject,
  buildSite: Effect.Effect<SiteBuild, E, R>,
  given: { readonly confirm: string | null; readonly prebuilt: boolean },
) {
  const { cloud, params, name } = project;
  // Before the build, which takes long, so that a wrong name or an old login shows at once.
  const before = yield* cloud.project.status({ params });
  const site = yield* Effect.flatMap(buildSite, pack);
  const { leftBehind } = yield* cloud.project.plan({
    params,
    payload: { manifest: site.manifest },
  });
  yield* confirmLeftBehind(given, name, describeLeftBehind(leftBehind));
  const started = yield* Clock.currentTimeMillis;
  const payload = yield* uploadRelease(project, site);
  yield* cloud.project.deploy({ params, payload });
  const { release, ...after } = yield* waitUntilLive(project, payload);
  const seconds = ((yield* Clock.currentTimeMillis) - started) / 1000;
  const { texts, data } = describeLive(before, after, release);
  const { address, changed } = data;
  const text = describeDeployed({ name, release, address, changed, seconds });
  return {
    text: [
      // Before the first release, Pakshi Cloud waits until the site is there everywhere.
      `${text} ${changed && before.live !== null ? `${isSpreading} ` : ""}Its source is saved.`,
      ...texts,
      ...(before.live
        ? []
        : [
            `Anyone with permission to read the source of ${name} can run \`npx @pakshi/cli pull ${name}\` on another computer. These stay on this computer: ${whatStaysHere}, and what \`.gitignore\` names.`,
          ]),
    ].join("\n\n"),
    data: { ...data, seconds, commit: payload.commit, sourceProblem: null },
  } satisfies Answer;
});

/** Says what `deployOnCloud` would do, and changes nothing. */
export const planOnCloud = Effect.fnUntraced(function* <E, R>(
  { cloud, params, name }: CloudProject,
  buildSite: Effect.Effect<SiteBuild, E, R>,
) {
  // Before the build, as for a deployment.
  yield* cloud.project.status({ params });
  const { manifest } = yield* pack(yield* buildSite);
  const { live, steps, required, payments, leftBehind } = yield* cloud.project.plan({
    params,
    payload: { manifest },
  });
  const warnings = secretWarnings({ required, payments });
  const left = describeLeftBehind(leftBehind);
  const text = describeSteps(name, steps, live);
  return {
    text: [text, ...(left === null ? [] : [left]), ...warnings].join("\n\n"),
    data: {
      steps,
      leftBehind: leftBehind?.values.map((value) => ({ ...value })) ?? null,
      warnings,
      missingSecrets: [...required, ...payments.flatMap(({ keys }) => keys)],
    },
  } satisfies Answer;
});
