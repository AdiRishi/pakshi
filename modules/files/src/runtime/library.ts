import { Call, Database, Refusal } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Files } from "../files.ts";
import { Addresses } from "./addresses.ts";
import { cleanPicture, readPicture } from "./image.ts";
import { Storage } from "./storage.ts";

export const Stored = Schema.Struct({
  id: Schema.String,
  public_id: Schema.String,
  name: Schema.String,
  type: Schema.String,
  bytes: Schema.Int,
  width: Schema.Int,
  height: Schema.Int,
});

/** Cloudflare Images reads no larger image, and an upload is in memory while it is saved. */
const usualMb = 20;
const megabyte = 1024 * 1024;

const refused = (message: string, fix?: string) =>
  new Refusal(fix === undefined ? { code: "invalid", message } : { code: "invalid", message, fix });

/** Some systems allow names that a download can't have, such as one with a line break. */
function cleanName(name: string) {
  const cleaned = name
    .toWellFormed()
    .replaceAll(/[/\\\p{Cc}]+/gu, " ")
    .trim()
    .slice(-200);
  return /^\.*$/u.test(cleaned) ? "file" : cleaned;
}

/** The browser says what a file is, and anybody can write anything there. */
function cleanType(type: string) {
  const [plain = ""] = type.toLowerCase().split(";");
  return /^[a-z]+\/[a-z0-9.+-]+$/u.test(plain) ? plain : "application/octet-stream";
}

const make = Effect.gen(function* () {
  const { sql } = yield* Database;
  const storage = yield* Storage;
  const addresses = yield* Addresses;

  const readStored = SqlSchema.findAll({
    Request: Schema.fromJsonString(Schema.Array(Schema.String)),
    Result: Stored,
    execute: (ids) => sql`SELECT id, public_id, name, type, bytes, width, height FROM files
      WHERE id IN (SELECT value FROM json_each(${ids}))`,
  });

  return Files.of({
    save: Effect.fn("Files.save")(function* (file, { image, types, maxMb = usualMb }) {
      if (!file.size) return yield* refused("This file is empty.");
      if (file.size > maxMb * megabyte)
        return yield* refused(
          `This file is larger than ${maxMb} MB.`,
          image ? undefined : "Allow larger files with maxMb in the field.",
        );
      const claimed = cleanType(file.type);
      if (types && !types.includes(claimed))
        return yield* refused(`This file is ${claimed}. Use ${types.join(" or ")}.`);

      let body: Blob = file;
      let found = { type: claimed, width: 0, height: 0 };
      if (image) {
        const bytes = new Uint8Array(yield* Effect.promise(() => file.arrayBuffer()));
        const picture = yield* readPicture(bytes);
        body = yield* cleanPicture(bytes, picture);
        found = picture;
      }
      const id = crypto.randomUUID();
      const { type, width, height } = found;
      // First, so that the clean-up finds the file if this stops halfway.
      yield* sql`INSERT INTO files ${sql.insert({
        id,
        public_id: crypto.randomUUID(),
        name: cleanName(file.name),
        type,
        bytes: body.size,
        width,
        height,
        unused_since: yield* Clock.currentTimeMillis,
      })}`.pipe(Effect.orDie);
      yield* storage.put(id, body);
      return id;
    }),

    use: ({ collection, id: owner }, ids) => {
      const list = JSON.stringify(ids);
      const release = sql`DELETE FROM files_used WHERE collection = ${collection}
        AND owner_id = ${owner} AND file_id NOT IN (SELECT value FROM json_each(${list}))`;
      if (!ids.length) return [release];
      return [
        release,
        sql`INSERT INTO files_used (file_id, collection, owner_id)
          SELECT value, ${collection}, ${owner} FROM json_each(${list}) WHERE true
          ON CONFLICT DO NOTHING`,
      ];
    },

    describe: Effect.fn("Files.describe")(function* (ids, options) {
      const call = yield* Call;
      if (!ids.length) return new Map();
      const rows = yield* readStored(ids).pipe(Effect.catchTag("SchemaError", Effect.die));
      const described = yield* Effect.forEach(rows, (row) => {
        const { id, name, type, bytes, width, height } = row;
        const url = options.private
          ? addresses.makePrivate(row, call)
          : Effect.succeed(addresses.makePublic(row));
        return Effect.map(url, (url) => ({ id, url, name, type, bytes, width, height }));
      });
      return new Map(described.map((file) => [file.id, file]));
    }),
  });
});

export const libraryLayer = Layer.effect(Files, make);
