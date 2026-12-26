import type { R2Bucket, R2Objects } from "@cloudflare/workers-types";
import { CloudflareError } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";

import { Bucket } from "./bucket.ts";

/** R2 and KV can have a moment in which they don't answer. All that is asked here can be asked twice. */
export const askBinding = <A>(doing: string, ask: () => Promise<A>) =>
  Effect.tryPromise({
    try: ask,
    catch: (error) =>
      new CloudflareError({
        doing,
        status: 500,
        codes: [],
        detail: error instanceof Error ? error.message : String(error),
      }),
  }).pipe(
    Effect.retry({
      times: 4,
      schedule: Schedule.exponential("200 millis").pipe(Schedule.jittered),
    }),
  );

/** Reaches the bucket through the binding of a Worker. */
export const bucketBindingLayer = (builds: R2Bucket) => {
  /** All pages of what starts with `prefix`. */
  const listAll = Effect.fnUntraced(function* (prefix: string, delimiter?: string) {
    const pages: R2Objects[] = [];
    let cursor: string | undefined;
    do {
      const page = yield* askBinding(`list the files in ${prefix}`, () =>
        builds.list({ prefix, ...(delimiter && { delimiter }), ...(cursor && { cursor }) }),
      );
      pages.push(page);
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return pages;
  });
  return Layer.succeed(Bucket, {
    read: (key) =>
      askBinding(`read ${key}`, async () => {
        const found = await builds.get(key);
        return found && { bytes: new Uint8Array(await found.arrayBuffer()), etag: found.etag };
      }),
    write: (key, body) => Effect.asVoid(askBinding(`keep ${key}`, () => builds.put(key, body))),
    replace: (key, body, etag) =>
      Effect.map(
        askBinding(`keep ${key}`, () =>
          builds.put(key, body, {
            onlyIf: etag === null ? { etagDoesNotMatch: "*" } : { etagMatches: etag },
          }),
        ),
        (written) => written !== null,
      ),
    delete: (key) => askBinding(`delete ${key}`, () => builds.delete(key)),
    list: (prefix) =>
      Effect.map(listAll(prefix), (pages) =>
        pages.flatMap(({ objects }) =>
          objects.map(({ key, size, uploaded }) => ({
            key: key.slice(prefix.length),
            size,
            writtenAt: uploaded.getTime(),
          })),
        ),
      ),
    listFolders: (folder) =>
      Effect.map(listAll(folder, "/"), (pages) =>
        pages.flatMap(({ delimitedPrefixes }) =>
          delimitedPrefixes.map((found) => found.slice(folder.length, -1)),
        ),
      ),
  });
};
