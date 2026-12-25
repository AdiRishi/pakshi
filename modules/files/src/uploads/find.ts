import { Call, Database, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

const Upload = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  type: Schema.String,
  bytes: Schema.Int,
  is_image: Schema.BooleanFromBit,
  /** What R2 calls it until all parts are there. */
  r2_upload: Schema.String,
});
export type Upload = typeof Upload.Type;

/** Nobody can go on with, or see, the upload of a colleague. */
export const findUpload = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const [upload] = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Upload,
    execute: () => sql`SELECT id, name, type, bytes, is_image, r2_upload FROM files_uploads
      WHERE id = ${id} AND staff_id = ${staff?.id ?? null}`,
  })().pipe(Effect.catchTag("SchemaError", Effect.die));
  return upload;
});

export const noUpload = () =>
  staffRefusal("not_found", {
    en: "This upload was cancelled or took too long. Choose the file again.",
    fr: "Cet envoi a été annulé ou a duré trop longtemps. Choisissez le fichier à nouveau.",
  });

export const partsOf = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  return yield* sql<{ partNumber: number; etag: string }>`
    SELECT number AS "partNumber", etag FROM files_upload_parts
    WHERE upload_id = ${id} ORDER BY number`;
});

/** The statements that forget an upload, for the batch in which it ends. */
export const forgetUpload = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  return [
    sql<object>`DELETE FROM files_upload_parts WHERE upload_id = ${id}`,
    sql<object>`DELETE FROM files_uploads WHERE id = ${id}`,
  ] as const;
});
