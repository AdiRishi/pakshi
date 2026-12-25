import { Call, Database, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";

import type { FileStaffCalls } from "../contract/index.ts";
import { checkFile, cleanName } from "../storing/checks.ts";
import { Storage } from "../storing/storage.ts";
import { findUpload, noUpload, partsOf } from "./find.ts";
import { mostFor, mostMb, partBytes, sizeOf } from "./parts.ts";

type StartInput = Rpc.Payload<
  Rpc.ExtractTag<RpcGroup.Rpcs<typeof FileStaffCalls>, "files.start_upload">
>;

/** Starts an upload, or finds the one that the same person left with the same file. */
export const startUpload = Effect.fn("files.startUpload")(function* (input: StartInput) {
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
  const [left] = yield* sql<{ id: string }>`SELECT id FROM files_uploads
    WHERE staff_id = ${staff} AND name = ${name} AND type = ${type} AND bytes = ${bytes}
      AND modified = ${modified} AND is_image = ${Number(image)}
    ORDER BY started_at DESC LIMIT 1`;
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
  if (!body || size === 0)
    return yield* staffRefusal("invalid", {
      en: "This file has no such part.",
      fr: "Ce fichier n'a pas cette partie.",
    });
  const etag = yield* storage.putPart({ id, upload: upload.r2_upload, number, body, size }).pipe(
    Effect.catchTag("PartBroken", () =>
      Effect.fail(
        staffRefusal("condition", {
          en: "This part didn't arrive whole. Send it again.",
          fr: "Cette partie n'est pas arrivée en entier. Renvoyez-la.",
        }),
      ),
    ),
  );
  yield* sql`INSERT INTO files_upload_parts (upload_id, number, etag) VALUES (${id}, ${number}, ${etag})
    ON CONFLICT DO UPDATE SET etag = excluded.etag`;
  return null;
});
