import type { R2Object } from "@cloudflare/workers-types";
import { CloudflareError } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";

import { Bucket } from "./bucket.ts";

type Listed = {
  readonly objects: readonly Pick<R2Object, "key" | "size" | "uploaded">[];
  readonly delimitedPrefixes: readonly string[];
} & (
  | { readonly truncated: true; readonly cursor: string }
  | { readonly truncated: false; readonly cursor?: undefined }
);
/** What the engine uses of an `R2Bucket`. */
export interface BuildsBucket {
  readonly get: (
    key: string,
  ) => Promise<{ readonly etag: string; readonly arrayBuffer: () => Promise<ArrayBuffer> } | null>;
  readonly put: (
    key: string,
    body: Uint8Array | ReadableStream,
    options?: {
      readonly onlyIf?: { readonly etagMatches?: string; readonly etagDoesNotMatch?: string };
      readonly sha256?: string;
    },
  ) => Promise<object | null>;
  readonly delete: (key: string) => Promise<void>;
  readonly list: (options: {
    readonly prefix: string;
    readonly delimiter?: string;
    readonly cursor?: string;
  }) => Promise<Listed>;
}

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

export const bucketBindingLayer = (builds: BuildsBucket) => {
  /** All pages of what starts with `prefix`. */
  const listAll = Effect.fnUntraced(function* (prefix: string, delimiter?: string) {
    const pages: Listed[] = [];
    let cursor: string | undefined;
    do {
      const page = yield* askBinding(`list the files in ${prefix}`, () =>
        builds.list({ prefix, ...(delimiter && { delimiter }), ...(cursor && { cursor }) }),
      );
      pages.push(page);
      cursor = page.cursor;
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
