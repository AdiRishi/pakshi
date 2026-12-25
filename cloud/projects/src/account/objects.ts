import { Account, call, Cloudflare, orNull } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Platform } from "../platform.ts";

const permission = "Workers R2 Storage: Edit";

const objectsPath = Effect.gen(function* () {
  const { id } = yield* Account;
  const { builds } = yield* Platform;
  return `/accounts/${id}/r2/buckets/${builds}/objects`;
});

/** A file of the bucket with all builds, or `null`. */
export const readObject = Effect.fn("readObject")(function* (key: string) {
  const { download } = yield* Cloudflare;
  const path = `${yield* objectsPath}/${key}`;
  return yield* orNull(download({ doing: `read ${key}`, permission, method: "GET", path }));
});

export const writeObject = Effect.fn("writeObject")(function* (key: string, bytes: Uint8Array) {
  yield* call({
    doing: `keep ${key}`,
    permission,
    method: "PUT",
    path: `${yield* objectsPath}/${key}`,
    body: bytes,
    answer: Schema.Unknown,
  });
});

/** The size of each file whose key starts with `prefix`, by the rest of its key. */
export const listObjects = Effect.fn("listObjects")(function* (prefix: string) {
  const { list } = yield* Cloudflare;
  const found = yield* list({
    doing: `list the files in ${prefix}`,
    permission,
    method: "GET",
    path: yield* objectsPath,
    query: { prefix, per_page: "1000" },
    answer: Schema.Array(Schema.Struct({ key: Schema.String, size: Schema.Int })),
  });
  return new Map(found.map(({ key, size }) => [key.slice(prefix.length), size]));
});
