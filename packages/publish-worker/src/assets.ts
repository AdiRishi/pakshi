import { createHash } from "node:crypto";
import { extname } from "node:path";

import type { BuildFile } from "@repo/release-format";
import * as Schema from "effect/Schema";
import mime from "mime";

import { cloudflare, type CloudflareAuth, json } from "./api.ts";

const isSession = Schema.is(
  Schema.Struct({
    jwt: Schema.NonEmptyString,
    buckets: Schema.Array(Schema.Array(Schema.String)),
  }),
);
const isCompletion = Schema.is(Schema.Struct({ jwt: Schema.NonEmptyString }));

/** Adds the content-hashed files that pages from earlier releases can still request. */
export function releaseAssets(current: readonly BuildFile[], previous: readonly BuildFile[]) {
  const files = new Map<string, BuildFile>();
  for (const file of previous) {
    if (/^assets\/.+-[\w-]{8}\.[a-z0-9]+$/iu.test(file.path)) files.set(file.path, file);
  }
  for (const file of current) files.set(file.path, file);
  return [...files.values()];
}

export async function uploadAssets(
  auth: CloudflareAuth,
  target: string,
  current: readonly BuildFile[],
  previous: readonly BuildFile[] = [],
) {
  const files = releaseAssets(current, previous);
  if (!files.length) return;

  const byHash = new Map<string, BuildFile>();
  const manifest: Record<string, { hash: string; size: number }> = {};
  for (const file of files) {
    const { path } = file;
    // Cloudflare stores the content type with each hash, even when two extensions share bytes.
    const hash = createHash("sha256")
      .update(file.bytes)
      .update(extname(path))
      .digest("hex")
      .slice(0, 32);
    manifest[`/${path}`] = { hash, size: file.bytes.byteLength };
    byHash.set(hash, file);
  }

  const session = await cloudflare(
    auth,
    `${target}/assets-upload-session`,
    json("POST", { manifest }),
  );
  if (!isSession(session)) throw new Error("Invalid Cloudflare assets session.");
  if (!session.buckets.length) return { jwt: session.jwt };

  for (const bucket of session.buckets) {
    const body = new FormData();
    for (const hash of bucket) {
      const file = byHash.get(hash);
      if (!file) throw new Error("Cloudflare requested an asset outside this release.");
      const type = mime.getType(file.path) ?? "application/octet-stream";
      body.set(hash, new Blob([file.bytes.toBase64()], { type }), hash);
    }
    const result = await cloudflare(
      { accountId: auth.accountId, token: session.jwt },
      "/workers/assets/upload?base64=true",
      { method: "POST", body },
    );
    if (isCompletion(result)) return { jwt: result.jwt };
  }
  throw new Error("Cloudflare did not confirm the assets upload.");
}
