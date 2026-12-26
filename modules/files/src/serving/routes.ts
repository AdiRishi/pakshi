import { imageWidths } from "@repo/definition/wire";
import { Call, Database, storedBody } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Stored, storedColumns } from "../storing/library.ts";
import { Storage } from "../storing/storage.ts";
import { Addresses, Proof } from "./addresses.ts";
import { readRange } from "./range.ts";

/**
 * Whatever somebody uploaded, it can't run as a page of this site. The three sources let a browser
 * show a picture or a video that is opened by itself.
 */
const harmless = {
  "Content-Security-Policy":
    "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
  "X-Content-Type-Options": "nosniff",
};

const Width = Schema.Struct({
  width: Schema.optionalKey(
    Schema.FiniteFromString.pipe(Schema.decodeTo(Schema.Literals(imageWidths))),
  ),
});

const say = (status: number, message: string) =>
  HttpServerResponse.text(message, { status, headers: { "Cache-Control": "no-store" } });

/** RFC 8187, so that every alphabet arrives. */
const encodeName = (name: string) =>
  encodeURIComponent(name).replaceAll(/['()*]/gu, (sign) => `%${sign.charCodeAt(0).toString(16)}`);

/** A file that isn't shown is a download without a type, so nothing can use it as a script. */
function presentation({ name, type, width }: typeof Stored.Type) {
  const shown = width > 0 || /^(?:audio|video)\//u.test(type);
  return {
    "Content-Type": shown ? type : "application/octet-stream",
    "Content-Disposition": `${shown ? "inline" : "attachment"}; filename*=UTF-8''${encodeName(name)}`,
  };
}

/** It needs the `Call` of each request, because a private file opens only for whoever got it. */
export const fileRoutes = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const { sql } = yield* Database;
    const storage = yield* Storage;
    const addresses = yield* Addresses;

    const columns = sql.literal(storedColumns);
    const find = SqlSchema.findOneOption({
      Request: Schema.String,
      Result: Stored,
      // Emails and pages that a browser kept can still have the address of what somebody replaced.
      execute: (id) => sql`SELECT id, ${columns} FROM files WHERE id = ${id} OR public_id = ${id}
        UNION ALL SELECT file_id, ${columns} FROM files_former WHERE public_id = ${id}`,
    });

    /** What stands in the place of a file whose own time is over. */
    const findNext = Effect.fnUntraced(function* (id: string) {
      const [next] = yield* sql<{ public_id: string; name: string }>`
        SELECT f.public_id, f.name FROM files_moved m JOIN files f ON f.id = m.file_id
        WHERE m.public_id = ${id}`;
      return next && addresses.makePublic(next);
    });

    const serve = Effect.gen(function* () {
      const { headers, url } = yield* HttpServerRequest.HttpServerRequest;
      const { id = "" } = yield* HttpRouter.params;
      const found = yield* find(id).pipe(Effect.orDie);
      if (Option.isNone(found)) {
        const next = yield* findNext(id).pipe(Effect.orDie);
        if (next === undefined) return say(404, "There is no such file.");
        // Somebody can replace it again, so a browser has to ask each time.
        const [, query] = url.split("?");
        return HttpServerResponse.redirect(query === undefined ? next : `${next}?${query}`, {
          status: 302,
          headers: { "Cache-Control": "no-cache" },
        });
      }
      const file = found.value;

      const isPublic = file.public_id === id;
      if (!isPublic) {
        const proof = yield* Effect.option(HttpServerRequest.schemaSearchParams(Proof));
        const call = yield* Call;
        if (Option.isNone(proof) || !(yield* addresses.allows(file.id, proof.value, call)))
          return say(
            403,
            "This address works for one hour, and only in one browser. Open the page with the file again.",
          );
      }
      const asked = yield* Effect.option(HttpServerRequest.schemaSearchParams(Width));
      if (Option.isNone(asked))
        return say(400, `Use one of these widths: ${imageWidths.join(", ")}.`);
      const { width } = asked.value;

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

    yield* router.add("GET", "/pakshi/files/:id/:name", serve);
  }),
);
