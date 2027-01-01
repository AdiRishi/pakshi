import { hour } from "@repo/definition/time";
import type { InputOf } from "@repo/module/contract";
import { Call, Database, staffRefusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { files } from "../contract/index.ts";
import { Files } from "../files.ts";
import { cleanPicture, readPicture } from "../pictures/image.ts";
import { saveFile } from "../storing/save.ts";
import { Storage } from "../storing/storage.ts";
import { forStaff } from "../texts/staff/index.ts";
import { findUpload, keepUploads, noUpload, partsOf } from "./find.ts";
import { countOf } from "./parts.ts";

const preparePicture = Effect.fnUntraced(function* (id: string, declared: number) {
  const storage = yield* Storage;
  const object = yield* storage.read(id);
  if (!object) return yield* Effect.die(new Error(`The bucket doesn't have the file ${id}.`));
  const bytes = new Uint8Array(yield* Effect.promise(() => object.arrayBuffer()));
  const picture = yield* readPicture(bytes);
  const body = yield* cleanPicture(bytes, picture);
  if (body.size > declared)
    return yield* staffRefusal("invalid", forStaff.said("upload.brokenPart"));
  const stored = yield* storage.put(id, body);
  const { type, width, height } = picture;
  return { type, width, height, bytes: stored };
});

const discard = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const removed = yield* sql`DELETE FROM files_uploads WHERE id = ${id} RETURNING id`;
  if (!removed.length) return false;
  // R2 may still be completing the upload when cancellation wins.
  yield* sql`INSERT INTO files_deleted VALUES (${id}, ${(yield* Clock.currentTimeMillis) + hour})`;
  return true;
}, transaction);

export const finishUpload = Effect.fn("files.finishUpload")(function* ({
  id,
}: InputOf<typeof files, "finish_upload">) {
  const { sql } = yield* Database;
  const upload = yield* findUpload(id);
  if (upload) {
    const parts = yield* partsOf(id);
    if (parts.length !== countOf(upload.bytes))
      return yield* staffRefusal("condition", forStaff.said("upload.unfinished"));
    const { name, type, bytes } = upload;
    const storage = yield* Storage;
    const size = yield* storage.joinParts(id, upload.r2_upload, parts);
    if (size > bytes || (!upload.is_image && size !== bytes)) {
      yield* discard(id);
      return yield* staffRefusal("condition", forStaff.said("upload.brokenPart"));
    }
    const metadata = upload.is_image
      ? yield* preparePicture(id, bytes).pipe(Effect.tapErrorTag("Refusal", () => discard(id)))
      : { type, bytes, width: 0, height: 0 };
    yield* storage.retain(id, metadata.bytes);
    yield* transaction(
      Effect.gen(function* () {
        const pending =
          yield* sql`DELETE FROM files_uploads WHERE id = ${id} AND state = 'ready' RETURNING id`;
        if (!pending.length) return;
        yield* saveFile(sql, { id, name, ...metadata }, null);
        yield* sql`INSERT INTO files_upload_receipts VALUES (
          ${id}, ${upload.staff_id}, ${(yield* Clock.currentTimeMillis) + keepUploads})`;
      }),
    );
  }
  // A retry can issue a new private link only to the uploader, and only for those bytes.
  const { staff } = yield* Call;
  const receipt = yield* sql`SELECT file_id FROM files_upload_receipts JOIN files ON id = file_id
    WHERE file_id = ${id} AND object = file_id AND staff_id = ${staff?.id ?? null}
      AND expires_at > ${yield* Clock.currentTimeMillis}`;
  if (!receipt.length) return yield* noUpload();
  const found = (yield* (yield* Files).describe([id], { private: true })).get(id);
  return found ?? (yield* noUpload());
});

export const cancelUpload = Effect.fn("files.cancelUpload")(function* ({
  id,
}: InputOf<typeof files, "cancel_upload">) {
  const upload = yield* findUpload(id, true);
  if (upload) yield* dropUpload(id, upload.r2_upload);
  return null;
});

export const dropUpload = Effect.fnUntraced(function* (id: string, upload: string) {
  const { sql } = yield* Database;
  const marked =
    yield* sql`UPDATE files_uploads SET state = 'aborting' WHERE id = ${id} RETURNING id`;
  if (!marked.length) return;
  const storage = yield* Storage;
  if (upload) yield* storage.dropParts(id, upload);
  else yield* storage.release(id);
  yield* discard(id);
});
