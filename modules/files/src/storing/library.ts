import { Call, Database, Jobs } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

import { Files } from "../files.ts";
import { cleanPicture, readPicture } from "../pictures/image.ts";
import { Addresses } from "../serving/addresses.ts";
import { checkFile, cleanName, megabyte, mostImageMb } from "./checks.ts";
import { cleanUpJob } from "./clean-up.ts";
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

/** The subtitles of a day-long film are smaller than this. */
const mostTextBytes = 5 * megabyte;

const make = Effect.gen(function* () {
  const { sql } = yield* Database;
  const storage = yield* Storage;
  const addresses = yield* Addresses;
  const jobs = yield* Jobs;

  /** Finds these owners and their parts. "0" is the character after "/". */
  const usedBy = (collection: string, ids: Statement<{ id: string }>) =>
    sql`collection = ${collection} AND owner_id IN (
      SELECT u.owner_id FROM (${ids}) gone CROSS JOIN files_used u
      ON u.collection = ${collection} AND (u.owner_id = gone.id
        OR (u.owner_id >= gone.id || '/' AND u.owner_id < gone.id || '0')))`;

  const readStored = SqlSchema.findAll({
    Request: Schema.fromJsonString(Schema.Array(Schema.String)),
    Result: Stored,
    execute: (ids) => sql`SELECT id, public_id, name, type, bytes, width, height FROM files
      WHERE id IN (SELECT value FROM json_each(${ids}))`,
  });

  return Files.of({
    save: Effect.fn("Files.save")(function* (file, accepts) {
      // The whole file is in memory here. Staff send larger ones in parts.
      const claimed = yield* checkFile(file, accepts, accepts.maxMb ?? mostImageMb);
      let body: Blob = file;
      let found = { type: claimed, width: 0, height: 0 };
      if (accepts.image) {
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

    readBytes: Effect.fn("Files.readBytes")(function* (id) {
      const [found] = yield* sql`SELECT id FROM files WHERE id = ${id} AND bytes < ${mostTextBytes}
        AND NOT EXISTS (SELECT 1 FROM files_used WHERE file_id = files.id)`.pipe(Effect.orDie);
      const object = found && (yield* storage.read(id));
      return object ? yield* Effect.promise(() => object.arrayBuffer()) : undefined;
    }),

    readPart: (id, part) => Effect.map(storage.read(id, part), (object) => object?.body),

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

    forget: (collection, ids) =>
      sql`DELETE FROM files_used WHERE ${usedBy(
        collection,
        sql`SELECT value AS id FROM json_each(${JSON.stringify(ids)})`,
      )}`,

    // SQLite reads the owners first then, and finds the files of each by its index.
    forgetUnnamed: (collection, owners) =>
      sql`DELETE FROM files_used WHERE (file_id, collection, owner_id) IN
        (SELECT u.file_id, u.collection, u.owner_id FROM (${owners}) o CROSS JOIN files_used u
          ON u.collection = ${collection} AND u.owner_id = o.owner
          WHERE instr(o.names, u.file_id) = 0)`,

    erase: Effect.fnUntraced(function* (collection, ids) {
      const theirs = usedBy(collection, ids);
      return [
        sql`INSERT INTO files_deleted SELECT DISTINCT file_id FROM files_used WHERE ${theirs}
          ON CONFLICT DO NOTHING`,
        sql`DELETE FROM files_used WHERE ${theirs}`,
        sql`DELETE FROM files_deleted WHERE id IN (SELECT file_id FROM files_used)`,
        sql`DELETE FROM files WHERE id IN (SELECT id FROM files_deleted)`,
        yield* jobs.save(cleanUpJob, {}, { key: "soon" }),
      ];
    }),

    usersOf: (ids) =>
      Effect.map(
        sql<{ file: string; collection: string; id: string }>`SELECT file_id AS file, collection,
          owner_id AS id FROM files_used
          WHERE file_id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
        (rows) => rows.map(({ file, collection, id }) => ({ file, owner: { collection, id } })),
      ),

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

export const filesServiceLayer = Layer.effect(Files, make);
