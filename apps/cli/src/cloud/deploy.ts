import { NotNow, Refused } from "@repo/cloud-contract";
import { BuildManifest, packBuild, Progress, type SiteBuild } from "@repo/deploy";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Schema from "effect/Schema";

import type { Answer } from "../output.ts";
import type { CloudProject } from "./site.ts";
import { waitUntilLive } from "./wait.ts";

const notArrived = new NotNow({ reason: "Some files didn't arrive. Deploy again." });

/** Sends the files that the platform doesn't have yet, and gives the ID of the build. */
const upload = Effect.fnUntraced(function* ({ cloud, params }: CloudProject, site: SiteBuild) {
  const { manifest: packed, files } = packBuild(site);
  // Something that is wrong here is wrong in the site, and not in an answer of Pakshi Cloud.
  const manifest = yield* Schema.decodeEffect(BuildManifest)(packed).pipe(
    Effect.mapError(({ message }) => new Refused({ reason: message })),
  );
  const offer = cloud.project.offer({ params, payload: { manifest } });
  const { build, missing } = yield* offer;
  if (!missing.length) return build;
  yield* (yield* Progress)(
    missing.length === 1 ? "Uploading a file" : `Uploading ${missing.length} files`,
  );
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
    Effect.catchTag("AdminNeeded", () =>
      Effect.succeed({
        text: `Studio is at ${studio}. An admin of the organization gets in with \`npx pakshi owner <email>\`.`,
        ownerLink: null,
      }),
    ),
  );

export const deployOnCloud = Effect.fnUntraced(function* (project: CloudProject, site: SiteBuild) {
  const { cloud, params, name } = project;
  const started = yield* Clock.currentTimeMillis;
  const before = yield* cloud.project.status({ params });
  const build = yield* upload(project, site);
  yield* cloud.project.deploy({ params, payload: { build } });
  const { address, studio, release } = yield* waitUntilLive(project, build);
  const seconds = ((yield* Clock.currentTimeMillis) - started) / 1000;
  const changed = before.live?.release !== release;
  const data = { release, address, changed, seconds };
  if (!changed)
    return {
      text: `Nothing has changed. Release ${release} of ${name} is live at ${address}.`,
      data,
    } satisfies Answer;
  const text = `Release ${release} is live at ${address} after ${seconds.toFixed(1)} seconds.`;
  if (before.live) return { text, data } satisfies Answer;
  const way = yield* openStudio(project, studio);
  return {
    text: `${text}\n\n${way.text}`,
    data: { ...data, ownerLink: way.ownerLink },
  } satisfies Answer;
});
