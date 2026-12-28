import type { InputOf } from "@repo/module/contract";
import { Call, Database, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { files } from "../contract/index.ts";
import { checkFile, cleanName } from "../storing/checks.ts";
import { Storage } from "../storing/storage.ts";
import { forStaff } from "../texts/staff/index.ts";
import { findUpload, keepUploads, noUpload, partsOf } from "./find.ts";
import { mostFor, mostMb, partBytes, sizeOf } from "./parts.ts";

const readLeft = rowsOf(Schema.Struct({ id: Schema.String }));

/** Starts an upload, or finds the one that the same person left with the same file. */
export const startUpload = Effect.fn("files.startUpload")(function* (
  input: InputOf<typeof files, "start_upload">,
) {
  const { sql } = yield* Database;
  const storage = yield* Storage;
  const { bytes, modified, accepts } = input;
  const { image, types, maxMb } = accepts;
  const type = yield* checkFile(
    { size: bytes, type: input.type },
    types ? { image, types } : { image },
    mostFor({ image, maxMb: maxMb ?? mostMb }),
  );
  const name = cleanName(input.name);
  const staff = (yield* Call).staff?.id ?? null;
  const [left] = yield* readLeft(sql`SELECT id FROM files_uploads
    WHERE staff_id = ${staff} AND name = ${name} AND type = ${type} AND bytes = ${bytes}
      AND modified = ${modified} AND is_image = ${Number(image)}
      AND started_at > ${(yield* Clock.currentTimeMillis) - keepUploads}
    ORDER BY started_at DESC LIMIT 1`);
  if (left) {
    const arrived = yield* partsOf(left.id);
    return { id: left.id, partBytes, arrived: arrived.map(({ partNumber }) => partNumber) };
  }
  const id = crypto.randomUUID();
  const upload = yield* storage.startParts(id);
  // If this fails, R2 forgets the empty upload by itself after a week.
  yield* sql`INSERT INTO files_uploads ${sql.insert({
    id,
    staff_id: staff,
    name,
    type,
    bytes,
    modified,
    is_image: Number(image),
    r2_upload: upload,
    started_at: yield* Clock.currentTimeMillis,
  })}`;
  return { id, partBytes, arrived: [] };
});

/** Passes one part on to the bucket while it arrives, so that no part is ever in memory. */
export const sendPart = Effect.fn("files.sendPart")(function* (
  id: string,
  number: number,
  body: ReadableStream | null,
) {
  const { sql } = yield* Database;
  const storage = yield* Storage;
  const upload = yield* findUpload(id);
  if (!upload) return yield* noUpload();
  const size = sizeOf(upload.bytes, number);
  if (!body || size === 0) return yield* staffRefusal("invalid", forStaff.said("upload.noPart"));
  const etag = yield* storage
    .putPart({ id, upload: upload.r2_upload, number, body, size })
    .pipe(
      Effect.catchTag("PartBroken", () =>
        Effect.fail(staffRefusal("condition", forStaff.said("upload.brokenPart"))),
      ),
    );
  const saved = yield* sql`INSERT INTO files_upload_parts (upload_id, number, etag)
    SELECT id, ${number}, ${etag} FROM files_uploads WHERE id = ${id}
    ON CONFLICT DO UPDATE SET etag = excluded.etag RETURNING number`;
  if (!saved.length) return yield* noUpload();
  return null;
});
