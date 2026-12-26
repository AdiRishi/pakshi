import type { ImageWidth } from "@repo/definition/wire";
import { storedBody } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import type { Storage } from "../storing/storage.ts";
import type { Stored } from "../storing/stored.ts";
import { readRange } from "./range.ts";

type File = typeof Stored.Type;

/**
 * Whatever somebody uploaded, it can't run as a page of this site. The three sources let a browser
 * show a picture or a video that is opened by itself.
 */
const harmless = {
  "Content-Security-Policy":
    "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
  "X-Content-Type-Options": "nosniff",
};

/** RFC 8187, so that every alphabet arrives. */
const encodeName = (name: string) =>
  encodeURIComponent(name).replaceAll(/['()*]/gu, (sign) => `%${sign.charCodeAt(0).toString(16)}`);

/** A file that isn't shown is a download without a type, so nothing can use it as a script. */
function presentation({ name, type, width }: File) {
  const shown = width > 0 || /^(?:audio|video)\//u.test(type);
  return {
    "Content-Type": shown ? type : "application/octet-stream",
    "Content-Disposition": `${shown ? "inline" : "attachment"}; filename*=UTF-8''${encodeName(name)}`,
  };
}

interface Kept extends Pick<Storage["Service"], "keyOf" | "findCopy"> {}
interface Asked {
  readonly width: ImageWidth | undefined;
  readonly isPublic: boolean;
  readonly headers: Readonly<Record<string, string | undefined>>;
}

/** Answers with a file, or with the part or the smaller copy of it that a browser asks for. */
export const sendFile = Effect.fnUntraced(function* (
  storage: Kept,
  file: File,
  { width, isPublic, headers }: Asked,
) {
  const lasting = isPublic ? "public, max-age=31536000, immutable" : "private, no-cache";
  /** The Worker in front of the site's object sends the bytes that `more` names. */
  const respond = (status: number, more: Record<string, string>) =>
    HttpServerResponse.raw(
      new Response(null, {
        status,
        headers: { ...harmless, ...presentation(file), "Cache-Control": lasting, ...more },
      }),
    );

  // A small image isn't made larger, and a copy of a GIF could lose its movement.
  const smaller = width !== undefined && width < file.width && file.type !== "image/gif";
  // An object in the bucket never changes, so its name and the width say everything.
  const tag = `"${file.object}${smaller ? `-${width}` : ""}"`;
  if (headers["if-none-match"]?.includes(tag)) return respond(304, { ETag: tag });

  const original = storage.keyOf(file.object);
  if (smaller) {
    const copy = yield* storage.findCopy(file.object, width);
    if (copy)
      return respond(200, {
        ...storedBody({ key: copy.key }),
        "Content-Type": "image/webp",
        "Content-Length": String(copy.size),
        ETag: tag,
      });
    // The copy failed. The next visitor may get one, so nobody may keep this answer.
    return respond(200, {
      ...storedBody({ key: original }),
      "Cache-Control": "no-store",
      "Content-Length": String(file.bytes),
    });
  }

  const fresh = headers["if-range"] === undefined || headers["if-range"] === tag;
  const part = fresh ? readRange(headers["range"], file.bytes) : null;
  if (part === "outside")
    return respond(416, {
      "Cache-Control": "no-store",
      "Content-Range": `bytes */${file.bytes}`,
    });
  return respond(part ? 206 : 200, {
    ...storedBody({ key: original, ...(part && { range: part }) }),
    "Accept-Ranges": "bytes",
    "Content-Length": String(part?.length ?? file.bytes),
    ETag: tag,
    ...(part && {
      "Content-Range": `bytes ${part.offset}-${part.offset + part.length - 1}/${file.bytes}`,
    }),
  });
});
