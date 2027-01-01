import { day } from "@repo/definition/time";
import { Call, Database, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Storage } from "../storing/storage.ts";
import { forStaff } from "../texts/staff/index.ts";

// R2 expires unfinished uploads after seven days.
export const keepUploads = 6 * day;

const Upload = Schema.Struct({
  id: Schema.String,
  staff_id: Schema.String,
  name: Schema.String,
  type: Schema.String,
  bytes: Schema.Int,
  is_image: Schema.BooleanFromBit,
  state: Schema.Literals(["ready", "prior", "aborting"]),
  /** What R2 calls it until all parts are there. */
  r2_upload: Schema.String,
});

const readUpload = rowsOf(Upload);
const readParts = rowsOf(Schema.Struct({ partNumber: Schema.Int, etag: Schema.String }));

/** Nobody can go on with, or see, the upload of a colleague. */
export const findUpload = Effect.fnUntraced(function* (id: string, cancel = false) {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const [upload] =
    yield* readUpload(sql`SELECT id, staff_id, name, type, bytes, is_image, r2_upload, state FROM files_uploads
      WHERE id = ${id} AND staff_id = ${staff?.id ?? null}
        AND (state IN ('ready', 'prior') OR (${Number(cancel)} AND state = 'aborting'))
        AND started_at > ${(yield* Clock.currentTimeMillis) - keepUploads}`);
  if (!cancel && upload?.state === "prior") {
    yield* (yield* Storage).reserve(id, upload.bytes);
    yield* sql`UPDATE files_uploads SET state = 'ready' WHERE id = ${id} AND state = 'prior'`;
  }
  return upload;
});

export const noUpload = () => staffRefusal("not_found", forStaff.said("upload.gone"));

export const partsOf = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  return yield* readParts(sql`SELECT number AS "partNumber", etag FROM files_upload_parts
    WHERE upload_id = ${id} ORDER BY number`);
});
