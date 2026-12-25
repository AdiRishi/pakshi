import { Database, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Files } from "../files.ts";
import { cleanPicture, readPicture } from "../pictures/image.ts";
import { Storage } from "../storing/storage.ts";
import { findUpload, forgetUpload, noUpload, partsOf, type Upload } from "./find.ts";
import { countOf } from "./parts.ts";

/** Makes a file of the parts. Asking again after a lost answer gives the same file. */
export const finishUpload = Effect.fn("files.finishUpload")(function* ({
  id,
}: {
  readonly id: string;
}) {
  const { sql, batch } = yield* Database;
  const storage = yield* Storage;
  const upload = yield* findUpload(id);
  if (upload) {
    const parts = yield* partsOf(id);
    if (parts.length < countOf(upload.bytes))
      return yield* staffRefusal("condition", {
        en: "Some parts of this file are still missing. Choose it again to send the rest.",
        fr: "Il manque encore des parties de ce fichier. Choisissez-le à nouveau pour envoyer le reste.",
      });
    const { name, type, bytes } = upload;
    // First, so that the clean-up finds the file if this stops halfway.
    yield* sql`INSERT INTO files ${sql.insert({
      id,
      public_id: crypto.randomUUID(),
      name,
      type,
      bytes,
      width: 0,
      height: 0,
      unused_since: yield* Clock.currentTimeMillis,
    })} ON CONFLICT DO NOTHING`;
    yield* storage.joinParts(id, upload.r2_upload, parts);
    if (upload.is_image) yield* preparePicture(upload);
    yield* batch(yield* forgetUpload(id)).pipe(Effect.catchTag("RuleBroken", Effect.die));
  }
  const files = yield* Files;
  const found = (yield* files.describe([id], { private: true })).get(id);
  return found ?? (yield* noUpload());
});

/** Reads what the picture is, and takes the place out where a phone made it. */
const preparePicture = Effect.fnUntraced(function* ({ id }: Upload) {
  const { sql, batch } = yield* Database;
  const storage = yield* Storage;
  const object = yield* storage.read(id);
  if (!object) return yield* Effect.die(new Error(`The bucket doesn't have the file ${id}.`));
  const bytes = new Uint8Array(yield* Effect.promise(() => object.arrayBuffer()));
  const forget = yield* forgetUpload(id);
  const refuse = batch([
    ...forget,
    sql`INSERT INTO files_deleted VALUES (${id})`,
    sql`DELETE FROM files WHERE id = ${id}`,
  ]).pipe(Effect.catchTag("RuleBroken", Effect.die));
  const { picture, body } = yield* Effect.gen(function* () {
    const picture = yield* readPicture(bytes);
    return { picture, body: yield* cleanPicture(bytes, picture) };
  }).pipe(Effect.tapErrorTag("Refusal", () => refuse));
  yield* storage.put(id, body);
  const { type, width, height } = picture;
  yield* sql`UPDATE files SET type = ${type}, width = ${width}, height = ${height},
    bytes = ${body.size} WHERE id = ${id}`;
});

export const cancelUpload = Effect.fn("files.cancelUpload")(function* ({
  id,
}: {
  readonly id: string;
}) {
  const upload = yield* findUpload(id);
  if (upload) yield* dropUpload(id, upload.r2_upload);
  return null;
});

/** Throws away what has arrived. */
export const dropUpload = Effect.fnUntraced(function* (id: string, upload: string) {
  const { batch } = yield* Database;
  yield* (yield* Storage).dropParts(id, upload);
  yield* batch(yield* forgetUpload(id)).pipe(Effect.catchTag("RuleBroken", Effect.die));
});
