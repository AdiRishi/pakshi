import { NotNow, type ProjectStatus, Refused } from "@repo/cloud-contract";
import {
  BuildManifest,
  describeLeftBehind,
  packBuild,
  report,
  secretWarnings,
  type SiteBuild,
} from "@repo/deploy";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Schema from "effect/Schema";

import { confirmLeftBehind } from "../confirm.ts";
import { describeDeployed, describeSteps } from "../describe-deployment.ts";
import type { Answer } from "../output.ts";
import { isSpreading } from "../spreading.ts";
import { describeMissingKeys } from "./missing-keys.ts";
import type { CloudProject } from "./site.ts";
import { saveSource } from "./source/save.ts";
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
export const upload = Effect.fnUntraced(function* (
  { cloud, params }: CloudProject,
  { manifest, files }: Effect.Success<ReturnType<typeof pack>>,
) {
  const offer = cloud.project.offer({ params, payload: { manifest } });
  const { build, missing } = yield* offer;
  if (!missing.length) return build;
  yield* report(missing.length === 1 ? "Uploading a file" : `Uploading ${missing.length} files`);
  yield* Effect.forEach(
    missing,
    ({ hash, url, headers }) =>
      HttpClientRequest.put(url).pipe(
        HttpClientRequest.setHeaders(headers),
        HttpClientRequest.bodyUint8Array(files.get(hash) ?? new Uint8Array()),
        HttpClient.execute,
        Effect.flatMap(HttpClientResponse.filterStatusOk),
      ),
    { concurrency: 8, discard: true },
  ).pipe(Effect.mapError(() => notArrived));
  if ((yield* offer).missing.length) return yield* notArrived;
  return build;
});

/** Whoever puts a project online for the first time also needs a way into its Studio. */
const openStudio = ({ cloud, params }: CloudProject, studio: string) =>
  cloud.account.me().pipe(
    Effect.flatMap(({ email }) => cloud.project.ownerLink({ params, payload: { email } })),
    Effect.map(({ url }) => ({
      text: `Become the owner of its Studio with this link, which works once:\n${url}`,
      ownerLink: url,
    })),
    // The site is live whatever happens here, and the command that is named says what is wrong.
    Effect.catch(({ _tag }) =>
      Effect.succeed({
        text: `Studio is at ${studio}. ${_tag === "LeadNeeded" || _tag === "DeployKeyRefused" ? "For a lead of the team, " : ""}\`npx pakshi owner <email>\` makes the link with which somebody becomes its owner.`,
        ownerLink: null,
      }),
    ),
  );

/** What somebody reads once a build is live: with the first one also the way into Studio. */
export const describeLive = Effect.fnUntraced(function* (
  project: CloudProject,
  before: ProjectStatus,
  { address, studio, missingKeys }: ProjectStatus,
  release: number,
) {
  const way = before.live ? null : yield* openStudio(project, studio);
  return {
    texts: [...(way ? [way.text] : []), ...describeMissingKeys(missingKeys)],
    data: {
      release,
      address,
      changed: before.live?.release !== release,
      missingSecrets: missingKeys.map(({ name }) => name),
      ...(way && { ownerLink: way.ownerLink }),
    },
  };
});

/** What somebody reads about the source, once in every detail and later in a few words. */
function describeSource(
  { commit, problem }: Effect.Success<ReturnType<typeof saveSource>>,
  { name, isFirst }: { readonly name: string; readonly isFirst: boolean },
) {
  if (commit === null)
    return {
      short: "Its source isn't saved.",
      texts: [
        `Pakshi Cloud has no copy of the source of this release. ${problem} The site is online all the same, and the next deployment tries again.`,
      ],
    };
  const texts = [
    `The source is on Pakshi Cloud for every developer of ${name}. On another computer, \`npx @pakshi/cli pull ${name}\` gets it. These stay on this computer: ${whatStaysHere}, and what \`.gitignore\` names. The list is also in node_modules/pakshi/docs/deploy.md.`,
  ];
  return { short: "Its source is saved.", texts: isFirst ? texts : [] };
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
  const build = yield* upload(project, site);
  yield* report("Saving the source");
  const source = yield* saveSource(project, build);
  const { commit } = source;
  yield* cloud.project.deploy({ params, payload: { build, ...(commit !== null && { commit }) } });
  const { release, ...after } = yield* waitUntilLive(project, build);
  const seconds = ((yield* Clock.currentTimeMillis) - started) / 1000;
  const { texts, data } = yield* describeLive(project, before, after, release);
  const { short, texts: about } = describeSource(source, { name, isFirst: before.live === null });
  const { address, changed } = data;
  const text = describeDeployed({ name, release, address, changed, seconds });
  return {
    text: [
      // Before the first release, Pakshi Cloud waits until the site is there everywhere.
      `${text} ${changed && before.live !== null ? `${isSpreading} ` : ""}${short}`,
      ...texts,
      ...about,
    ].join("\n\n"),
    data: { ...data, seconds, commit, sourceProblem: source.problem },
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
