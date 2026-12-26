import { Call, Database, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { forStaff } from "../texts/staff/index.ts";

const Upload = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  type: Schema.String,
  bytes: Schema.Int,
  is_image: Schema.BooleanFromBit,
  /** What R2 calls it until all parts are there. */
  r2_upload: Schema.String,
});

const readUpload = rowsOf(Upload);
const readParts = rowsOf(Schema.Struct({ partNumber: Schema.Int, etag: Schema.String }));

/** Nobody can go on with, or see, the upload of a colleague. */
export const findUpload = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const [upload] =
    yield* readUpload(sql`SELECT id, name, type, bytes, is_image, r2_upload FROM files_uploads
      WHERE id = ${id} AND staff_id = ${staff?.id ?? null}`);
  return upload;
});

export const noUpload = () => staffRefusal("not_found", forStaff.said("upload.gone"));

export const partsOf = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  return yield* readParts(sql`SELECT number AS "partNumber", etag FROM files_upload_parts
    WHERE upload_id = ${id} ORDER BY number`);
});

/** For the transaction in which an upload ends. */
export const forgetUpload = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM files_upload_parts WHERE upload_id = ${id}`;
  yield* sql`DELETE FROM files_uploads WHERE id = ${id}`;
});
