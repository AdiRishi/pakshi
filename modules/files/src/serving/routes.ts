import { imageWidths, signInPage } from "@repo/definition/wire";
import { Call, Database, type Modules, rowsOf, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { files } from "../contract/index.ts";
import { Files } from "../files.ts";
import { restorable } from "../storing/clean-up.ts";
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

const goTo = (address: string) =>
  HttpServerResponse.redirect(address, { status: 302, headers: { "Cache-Control": "no-store" } });

/**
 * Where somebody signs in who follows a link to a private file, such as one in an email. `null` for a
 * picture or a film inside of a page, and for somebody who is signed in and may not see it.
 */
const signInFor = Effect.fnUntraced(function* (
  file: string,
  headers: { readonly [name: string]: string | undefined },
) {
  const { visitor, release } = yield* Call;
  const { accounts, pages } = release.definition;
  const isPage = headers["sec-fetch-dest"] === "document";
  if (!accounts || !visitor || visitor.session !== null || !isPage) return null;
  const signIn = pages.signIn ?? signInPage;
  return `${signIn}?${new URLSearchParams({ returnTo: file }).toString()}`;
});

/** It needs the `Call` of each request, because a private file opens only for whoever got it. */
export const fileRoutes = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const { sql } = yield* Database;
    const storage = yield* Storage;
    const addresses = yield* Addresses;
    const { usersOf, hiddenFromStaff } = yield* Files;
    const services = yield* Effect.context<Database | Modules>();

    /** Emails and open pages can still have the address of what somebody replaced. */
    const leadOn = Effect.fnUntraced(function* (id: string, query: string | undefined) {
      const [next] = yield* readNext(sql`SELECT f.public_id, f.name
        FROM files_moved m JOIN files f ON f.id = m.file_id WHERE m.public_id = ${id}`);
      if (!next) return say(404, "There is no such file.");
      const address = addresses.makePublic(next);
      const width = new URLSearchParams(query).get("width");
      return HttpServerResponse.redirect(
        width === null ? address : `${address}?${new URLSearchParams({ width }).toString()}`,
        {
          status: 302,
          // Somebody can replace it again, so a browser has to ask each time.
          headers: { "Cache-Control": "no-cache" },
        },
      );
    });

    const hasProof = Effect.fnUntraced(function* (id: string) {
      const proof = yield* Effect.option(HttpServerRequest.schemaSearchParams(Proof));
      return Option.isSome(proof) && (yield* addresses.allows(id, proof.value, yield* Call));
    });

    const formerForStaff = Effect.fnUntraced(function* (id: string) {
      if (!(yield* Call).staff || !(yield* hasProof(id))) return;
      const [former] = yield* readStored(sql`SELECT f.file_id AS id, ${sql.literal(columnsOf("f"))}
        FROM files_former f WHERE f.public_id = ${id} AND ${yield* restorable(sql)}`);
      return former;
    });

    const mayOpen = Effect.fnUntraced(function* (id: string, former: boolean) {
      const { staff, visitor } = yield* Call;
      if (staff) {
        if (!former && !(yield* hasProof(id))) return false;
        const hidden = yield* Effect.provideContext(hiddenFromStaff([id], { former }), services);
        return !hidden.has(id);
      }
      if (yield* hasProof(id)) return true;
      if (!visitor?.session) return false;
      const owners = (yield* usersOf([id])).map(({ file, owner: { collection, id } }) => ({
        file,
        collection,
        id,
      }));
      const answers = yield* Effect.provideContext(tell(files, "opens", { owners }), services);
      return answers.some((ids) => ids.includes(id));
    });

    const serve = Effect.gen(function* () {
      const { headers, url } = yield* HttpServerRequest.HttpServerRequest;
      const { id = "" } = yield* HttpRouter.params;
      const [current] =
        yield* readStored(sql`SELECT f.id, ${sql.literal(columnsOf("f"))} FROM files f
        WHERE f.id = ${id} OR f.public_id = ${id}`);
      const file = current ?? (yield* formerForStaff(id));
      if (!file) return yield* leadOn(id, url.split("?")[1]);
      const isPublic = current?.public_id === id;
      if (!isPublic && !(yield* mayOpen(file.id, !current))) {
        const signIn = yield* signInFor(url, headers);
        if (signIn !== null) return goTo(signIn);
        return say(
          403,
          "Only somebody who may see this file can open it. Sign in, or open the page with the file again.",
        );
      }
      const asked = yield* Effect.option(HttpServerRequest.schemaSearchParams(Width));
      if (Option.isNone(asked))
        return say(400, `Use one of these widths: ${imageWidths.join(", ")}.`);
      return sendFile(storage, file, { width: asked.value.width, isPublic, headers });
    });

    yield* router.add("GET", "/pakshi/files/:id/:name", Effect.orDie(serve));
  }),
);
