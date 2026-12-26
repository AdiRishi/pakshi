import type { InputOf } from "@repo/module/contract";
import { Database, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { files } from "../contract/index.ts";
import { Files } from "../files.ts";
import { cleanPicture, readPicture } from "../pictures/image.ts";
import { Storage } from "../storing/storage.ts";
import { forStaff } from "../texts/staff/index.ts";
import { findUpload, forgetUpload, noUpload, partsOf } from "./find.ts";
import { countOf } from "./parts.ts";

/** Makes a file of the parts. Asking again after a lost answer gives the same file. */
export const finishUpload = Effect.fn("files.finishUpload")(function* ({
  id,
}: InputOf<typeof files, "finish_upload">) {
  const { sql } = yield* Database;
  const storage = yield* Storage;
  const upload = yield* findUpload(id);
  if (upload) {
    const parts = yield* partsOf(id);
    if (parts.length < countOf(upload.bytes))
      return yield* staffRefusal("condition", forStaff.said("upload.unfinished"));
    const { name, type, bytes } = upload;
    const now = yield* Clock.currentTimeMillis;
    // First, so that the clean-up finds the file if this stops halfway.
    yield* sql`INSERT INTO files ${sql.insert({
      id,
      public_id: crypto.randomUUID(),
      name,
      type,
      bytes,
      width: 0,
      height: 0,
      object: id,
      added_at: now,
      uploaded_at: now,
      unused_since: now,
    })} ON CONFLICT DO NOTHING`;
    yield* storage.joinParts(id, upload.r2_upload, parts);
    if (upload.is_image) yield* preparePicture(id);
    yield* transaction(forgetUpload(id));
  }
  const found = (yield* (yield* Files).describe([id], { private: true })).get(id);
  return found ?? (yield* noUpload());
});

/** Reads what the picture is, and takes the place out where a phone made it. */
const preparePicture = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const storage = yield* Storage;
  const object = yield* storage.read(id);
  if (!object) return yield* Effect.die(new Error(`The bucket doesn't have the file ${id}.`));
  const bytes = new Uint8Array(yield* Effect.promise(() => object.arrayBuffer()));
  const { picture, body } = yield* Effect.gen(function* () {
    const picture = yield* readPicture(bytes);
    return { picture, body: yield* cleanPicture(bytes, picture) };
  }).pipe(Effect.tapErrorTag("Refusal", () => transaction(forgetWhole(id))));
  yield* storage.put(id, body);
  const { type, width, height } = picture;
  yield* sql`UPDATE files SET type = ${type}, width = ${width}, height = ${height},
    bytes = ${body.size} WHERE id = ${id}`;
});

/** Forgets an upload together with the file that it had become. */
const forgetWhole = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  yield* forgetUpload(id);
  yield* sql`INSERT INTO files_deleted (id) VALUES (${id})`;
  yield* sql`DELETE FROM files WHERE id = ${id}`;
});

export const cancelUpload = Effect.fn("files.cancelUpload")(function* ({
  id,
}: InputOf<typeof files, "cancel_upload">) {
  const upload = yield* findUpload(id);
  if (upload) yield* dropUpload(id, upload.r2_upload);
  return null;
});

/** Throws away what has arrived. */
export const dropUpload = Effect.fnUntraced(function* (id: string, upload: string) {
  yield* (yield* Storage).dropParts(id, upload);
  yield* transaction(forgetUpload(id));
});
