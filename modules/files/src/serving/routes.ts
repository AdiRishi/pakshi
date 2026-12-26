import { imageWidths } from "@repo/definition/wire";
import { Call, Database, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Storage } from "../storing/storage.ts";
import { columnsOf, Stored } from "../storing/stored.ts";
import { Addresses, Proof } from "./addresses.ts";
import { sendFile } from "./send.ts";

const Width = Schema.Struct({
  width: Schema.optionalKey(
    Schema.FiniteFromString.pipe(Schema.decodeTo(Schema.Literals(imageWidths))),
  ),
});

const readStored = rowsOf(Stored);
const readNext = rowsOf(Schema.Struct({ public_id: Schema.String, name: Schema.String }));

const say = (status: number, message: string) =>
  HttpServerResponse.text(message, { status, headers: { "Cache-Control": "no-store" } });

/** It needs the `Call` of each request, because a private file opens only for whoever got it. */
export const fileRoutes = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const { sql } = yield* Database;
    const storage = yield* Storage;
    const addresses = yield* Addresses;

    // Emails and pages that a browser kept can still have the address of what somebody replaced.
    const find = (id: string) =>
      readStored(sql`SELECT f.id, ${sql.literal(columnsOf("f"))} FROM files f
          WHERE f.id = ${id} OR f.public_id = ${id}
        UNION ALL SELECT f.file_id, ${sql.literal(columnsOf("f"))} FROM files_former f
          WHERE f.public_id = ${id}`);

    /** Leads to what stands in the place of a file whose own time is over. */
    const leadOn = Effect.fnUntraced(function* (id: string, query: string | undefined) {
      const [next] = yield* readNext(sql`SELECT f.public_id, f.name
        FROM files_moved m JOIN files f ON f.id = m.file_id WHERE m.public_id = ${id}`);
      if (!next) return say(404, "There is no such file.");
      const address = addresses.makePublic(next);
      return HttpServerResponse.redirect(query === undefined ? address : `${address}?${query}`, {
        status: 302,
        // Somebody can replace it again, so a browser has to ask each time.
        headers: { "Cache-Control": "no-cache" },
      });
    });

    const mayOpen = Effect.fnUntraced(function* (id: string) {
      const proof = yield* Effect.option(HttpServerRequest.schemaSearchParams(Proof));
      return Option.isSome(proof) && (yield* addresses.allows(id, proof.value, yield* Call));
    });

    const serve = Effect.gen(function* () {
      const { headers, url } = yield* HttpServerRequest.HttpServerRequest;
      const { id = "" } = yield* HttpRouter.params;
      const [file] = yield* find(id);
      if (!file) return yield* leadOn(id, url.split("?")[1]);
      const isPublic = file.public_id === id;
      if (!isPublic && !(yield* mayOpen(file.id)))
        return say(
          403,
          "This address works for one hour, and only in one browser. Open the page with the file again.",
        );
      const asked = yield* Effect.option(HttpServerRequest.schemaSearchParams(Width));
      if (Option.isNone(asked))
        return say(400, `Use one of these widths: ${imageWidths.join(", ")}.`);
      return yield* sendFile(storage, file, { width: asked.value.width, isPublic, headers });
    });

    yield* router.add("GET", "/pakshi/files/:id/:name", Effect.orDie(serve));
  }),
);
