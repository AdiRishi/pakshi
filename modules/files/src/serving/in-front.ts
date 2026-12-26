import { imageWidths } from "@repo/definition/wire";
import { beginWork, requestIdOf } from "@repo/module/host";
import { writeLine } from "@repo/module/log";
import { CurrentWork } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { copyKeyOf, readCopy } from "../storing/copies.ts";

/*
 * The site's object decides who gets a file, and the Worker in front of it sends the bytes. So a
 * film doesn't pass through the object, which then has nothing to do while somebody watches it, and
 * a photo is made smaller without the object's memory.
 */

/** Only an answer of the object has it. The Worker takes it away before anybody else sees it. */
const header = "Pakshi-Stored-Body";

const StoredBody = Schema.fromJsonString(
  Schema.Struct({
    key: Schema.String,
    /** A part of the file, in bytes. */
    range: Schema.optionalKey(Schema.Struct({ offset: Schema.Int, length: Schema.Int })),
    /** For an image that is sent in this width, as a copy that the Worker makes if there is none. */
    width: Schema.optionalKey(Schema.Literals(imageWidths)),
  }),
);
type StoredBody = typeof StoredBody.Type;

/** Only the files that people uploaded. Nothing else in the bucket is ever sent this way. */
const servedFolder = "files/";

/** The header with which an answer says that its body is a file of the bucket. */
export const storedBody = (body: StoredBody) => ({
  [header]: Schema.encodeSync(StoredBody)(body),
});

export const publicFile = "public, max-age=3600, stale-while-revalidate=604800";

interface Serving {
  readonly bucket: R2Bucket;
  readonly images: ImagesBinding;
  readonly ctx: Pick<ExecutionContext, "waitUntil">;
}

/** Gives the object's answer to a request the body that it names. Any other answer stays as it is. */
export async function withStoredBody(
  { bucket, images, ctx }: Serving,
  request: Request,
  answer: Response,
) {
  const named = answer.headers.get(header);
  if (named === null) return answer;
  const headers = new Headers(answer.headers);
  headers.delete(header);
  const { status } = answer;
  const { key, range, width } = Option.getOrThrow(Schema.decodeOption(StoredBody)(named));
  const work = beginWork(requestIdOf(request), { method: request.method });
  const isServed = key.startsWith(servedFolder);
  // The object decides access and the download name on every request. Only the bytes are immutable.
  const useCache =
    isServed &&
    headers.get("Cache-Control") === publicFile &&
    status === 200 &&
    request.method === "GET";
  const path = width === undefined ? key : copyKeyOf(key, width);
  const address = new URL(`/${path}`, request.url).href;
  const unavailable = () =>
    writeLine("warn", { what: "The file cache failed", request: work.request });
  const cache = useCache ? await caches.open("pakshi-files").catch(unavailable) : null;
  if (cache) {
    const cached = await cache.match(address).catch(unavailable);
    if (cached) {
      if (width !== undefined) {
        headers.set("Content-Type", "image/webp");
        const size = cached.headers.get("Content-Length");
        if (size !== null) headers.set("Content-Length", size);
      }
      return new Response(cached.body, { status, headers });
    }
  }
  const send = (body: ReadableStream | ArrayBuffer) => {
    const response = new Response(body, { status, headers });
    if (cache && headers.get("Cache-Control") === publicFile) {
      const kept = new Response(response.clone().body, {
        headers: { "Cache-Control": "public, max-age=86400" },
      });
      ctx.waitUntil(cache.put(address, kept).catch(unavailable));
    }
    return response;
  };
  if (isServed && width !== undefined) {
    const copy = await Effect.runPromise(
      Effect.provideService(readCopy({ bucket, images }, key, width), CurrentWork, work),
    );
    if (copy) {
      headers.set("Content-Type", "image/webp");
      headers.set("Content-Length", String(copy.size));
      return send(copy.body);
    }
    // The next visitor may get a copy, so nobody may keep this answer.
    headers.set("Cache-Control", "no-store");
    headers.delete("ETag");
  }
  const found = isServed ? await bucket.get(key, range && { range }) : null;
  if (found) return send(found.body);
  writeLine("error", { what: "The bucket doesn't have a file", request: work.request });
  return new Response("This file is missing.", { status: 500 });
}
