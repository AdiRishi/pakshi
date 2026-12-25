import { workerCompatibility } from "@repo/definition";
import { Account, BuildManifest, filesOf, type StoredFile } from "@repo/deploy/shared";
import { AwsClient } from "aws4fetch";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { listObjects } from "../account/objects.ts";
import { Platform, type Project } from "../platform.ts";
import { Refused } from "../refused.ts";
import { filesFolder, writeBuild } from "./store.ts";

/** Lets a computer without a Cloudflare account upload one file. R2 has these keys for its S3 API. */
export class UploadKeys extends Context.Service<
  UploadKeys,
  { readonly id: string; readonly secret: Redacted.Redacted }
>()("@repo/cloud-projects/UploadKeys") {}

/** A run of `converge` reads each new file, and Cloudflare allows so many reads in five minutes. */
const mostFiles = 1_000;
/** `converge` holds a few files at once, in the 128 MB of a Worker. */
const largestFile = 10_000_000;
const mostBytes = 500_000_000;

const minutesToUpload = 60;

/** Why the platform doesn't take a build, or `null`. */
function refuse(manifest: BuildManifest) {
  const flags = manifest.compatibility.flags.filter(
    (flag) => !workerCompatibility.compatibilityFlags.includes(flag),
  );
  if (flags.length)
    return `Pakshi Cloud doesn't allow the compatibility flag ${flags.join(", ")}. Remove it from the site's vite.config.ts.`;
  const files = [...filesOf(manifest).values()];
  if (files.length > mostFiles)
    return `The site has ${files.length} files, and Pakshi Cloud takes ${mostFiles}. Move photos into Studio.`;
  if (files.some(({ size }) => size > largestFile))
    return "The site has a file of more than 10 MB. Make it smaller, or upload it in Studio.";
  if (files.reduce((sum, { size }) => sum + size, 0) > mostBytes)
    return "The site has more than 500 MB of files. Move photos and videos into Studio.";
  return null;
}

/** An address for exactly one content: R2 refuses bytes with another hash or another size. */
const addressFor = Effect.fnUntraced(function* (project: Project, { hash, size }: StoredFile) {
  const { id: account } = yield* Account;
  const { builds } = yield* Platform;
  const { id, secret } = yield* UploadKeys;
  const client = new AwsClient({
    accessKeyId: id,
    secretAccessKey: Redacted.value(secret),
    service: "s3",
    region: "auto",
  });
  const url = new URL(
    `https://${account}.r2.cloudflarestorage.com/${builds}/${filesFolder(project)}${hash}`,
  );
  url.searchParams.set("X-Amz-Expires", String(minutesToUpload * 60));
  const headers = { "x-amz-checksum-sha256": Buffer.from(hash, "hex").toString("base64") };
  const signed = yield* Effect.promise(() =>
    client.sign(url.href, {
      method: "PUT",
      headers: { ...headers, "content-length": String(size) },
      aws: { signQuery: true, allHeaders: true },
    }),
  );
  return { hash, url: signed.url, headers };
});

/**
 * Takes the manifest of a build, and says which of its files the platform doesn't have yet. The CLI
 * uploads those with `PUT` and asks again. The build can be deployed once nothing is missing.
 */
export const offerBuild = Effect.fn("offerBuild")(function* (
  project: Project,
  offered: Schema.Json,
) {
  const manifest = yield* Schema.decodeUnknownEffect(BuildManifest)(offered).pipe(
    Effect.mapError(({ message }) => new Refused({ reason: message })),
  );
  const reason = refuse(manifest);
  if (reason !== null) return yield* new Refused({ reason });
  const known = yield* listObjects(filesFolder(project));
  const missing = yield* Effect.forEach(
    [...filesOf(manifest).values()].filter(({ hash, size }) => known.get(hash) !== size),
    (file) => addressFor(project, file),
    { concurrency: 16 },
  );
  return { build: yield* writeBuild(project, manifest), missing };
});
