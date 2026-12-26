import { Call, Database, Jobs } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

import { Files } from "../files.ts";
import { cleanPicture, readPicture } from "../pictures/image.ts";
import { Addresses, publicIdIn } from "../serving/addresses.ts";
import { checkFile, cleanName, megabyte, mostImageMb } from "./checks.ts";
import { cleanUpJob } from "./clean-up.ts";
import { forgetFiles, isUnused } from "./forget.ts";
import { Storage } from "./storage.ts";

export const Stored = Schema.Struct({
  id: Schema.String,
  object: Schema.String,
  public_id: Schema.String,
  name: Schema.String,
  type: Schema.String,
  bytes: Schema.Int,
  width: Schema.Int,
  height: Schema.Int,
  focus_x: Schema.Finite,
  focus_y: Schema.Finite,
  /** What it shows, by language. */
  alt: Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
  uploaded_at: Schema.Int,
});
/** The columns of that, which a former file has too. */
export const storedColumns =
  "object, public_id, name, type, bytes, width, height, focus_x, focus_y, alt, uploaded_at";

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
    Result: Schema.Struct({
      ...Stored.fields,
      in_library: Schema.BooleanFromBit,
      added_at: Schema.Int,
    }),
    execute: (ids) => sql`SELECT id, in_library, added_at, ${sql.literal(storedColumns)} FROM files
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
      const now = yield* Clock.currentTimeMillis;
      // First, so that the clean-up finds the file if this stops halfway.
      yield* sql`INSERT INTO files ${sql.insert({
        id,
        public_id: crypto.randomUUID(),
        name: cleanName(file.name),
        type,
        bytes: body.size,
        width,
        height,
        object: id,
        added_at: now,
        uploaded_at: now,
        unused_since: now,
      })}`.pipe(Effect.orDie);
      yield* storage.put(id, body);
      return id;
    }),

    readBytes: Effect.fn("Files.readBytes")(function* (id) {
      const [found] = yield* sql<{
        object: string;
      }>`SELECT object FROM files WHERE id = ${id} AND bytes < ${mostTextBytes}
        AND NOT EXISTS (SELECT 1 FROM files_used WHERE file_id = files.id)`.pipe(Effect.orDie);
      const object = found && (yield* storage.read(found.object));
      return object ? yield* Effect.promise(() => object.arrayBuffer()) : undefined;
    }),

    readPart: Effect.fnUntraced(function* (id, part) {
      const [found] = yield* sql<{
        object: string;
      }>`SELECT object FROM files WHERE id = ${id}`.pipe(Effect.orDie);
      return found && (yield* storage.read(found.object, part))?.body;
    }),

    use: ({ collection, id: owner, isWeak = false }, ids, addresses = []) => {
      const list = JSON.stringify(ids);
      const listed = JSON.stringify(addresses.map(publicIdIn));
      const named = addresses.length
        ? sql`SELECT value AS id FROM json_each(${list})
            UNION SELECT id FROM files WHERE public_id IN (SELECT value FROM json_each(${listed}))
            UNION SELECT file_id FROM files_former
              WHERE public_id IN (SELECT value FROM json_each(${listed}))`
        : sql`SELECT value AS id FROM json_each(${list})`;
      const release = sql`DELETE FROM files_used WHERE collection = ${collection}
        AND owner_id = ${owner} AND file_id NOT IN (${named})`;
      if (!ids.length && !addresses.length) return [release];
      return [
        release,
        sql`INSERT INTO files_used (file_id, collection, owner_id, is_weak)
          SELECT id, ${collection}, ${owner}, ${Number(isWeak)} FROM (${named}) WHERE true
          ON CONFLICT DO NOTHING`,
        sql`INSERT INTO files_had (file_id, collection) SELECT file_id, collection FROM files_used
          WHERE collection = ${collection} AND owner_id = ${owner} ON CONFLICT DO NOTHING`,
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
          WHERE instr(o.names, u.file_id) = 0 AND NOT EXISTS (
            SELECT 1 FROM (SELECT public_id FROM files WHERE id = u.file_id
              UNION ALL SELECT public_id FROM files_former WHERE file_id = u.file_id) a
            WHERE instr(o.names, a.public_id)))`,

    erase: Effect.fnUntraced(function* (collection, ids) {
      const theirs = usedBy(collection, ids);
      return [
        // For the clean-up, they have had their day.
        sql`UPDATE files SET unused_since = 0 WHERE NOT in_library
          AND id IN (SELECT file_id FROM files_used WHERE ${theirs})`,
        sql`DELETE FROM files_used WHERE ${theirs}`,
        ...forgetFiles(sql, sql`unused_since = 0 AND ${isUnused(sql)}`),
        sql`UPDATE files SET unused_since = NULL WHERE unused_since = 0`,
        yield* jobs.save(cleanUpJob, {}, { key: "soon" }),
      ];
    }),

    // Subtitles belong to their recording, and nobody looks for them by themselves.
    keep: (files) => {
      const list = JSON.stringify(files);
      return sql`UPDATE files SET in_library = 1, unused_since = NULL,
        alt = (SELECT json_patch(v.value -> 'alt', files.alt) FROM json_each(${list}) v
          WHERE v.value ->> 'id' = files.id)
        WHERE type <> 'text/vtt' AND id IN (SELECT value ->> 'id' FROM json_each(${list}))`;
    },

    usersOf: (ids) =>
      Effect.map(
        sql<{
          file: string;
          collection: string;
          id: string;
          is_weak: number;
        }>`SELECT file_id AS file,
          collection, owner_id AS id, is_weak FROM files_used
          WHERE file_id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
        (rows) =>
          rows.map(({ file, collection, id, is_weak }) => ({
            file,
            owner: { collection, id, isWeak: is_weak === 1 },
          })),
      ),

    describe: Effect.fn("Files.describe")(function* (ids, options) {
      const call = yield* Call;
      if (!ids.length) return new Map();
      const rows = yield* readStored(ids).pipe(Effect.catchTag("SchemaError", Effect.die));
      const described = yield* Effect.forEach(rows, (row) => {
        const { id, name, type, bytes, width, height, focus_x: x, focus_y: y, alt } = row;
        const url = options.private
          ? addresses.makePrivate(row, call)
          : Effect.succeed(addresses.makePublic(row));
        return Effect.map(url, (url) => ({
          id,
          url,
          name,
          type,
          bytes,
          width,
          height,
          focus: { x, y },
          alt,
          isInLibrary: row.in_library,
          addedAt: row.added_at,
          replacedAt: row.uploaded_at === row.added_at ? null : row.uploaded_at,
        }));
      });
      return new Map(described.map((file) => [file.id, file]));
    }),

    idsAt: Effect.fnUntraced(function* (links) {
      const named = links.flatMap((link) => {
        const publicId = publicIdIn(link);
        return publicId === undefined ? [] : [{ link, publicId }];
      });
      if (!named.length) return new Map();
      const found = yield* sql<{ link: string; id: string }>`
        SELECT l.value ->> 'link' AS link, coalesce(f.id, o.file_id) AS id
        FROM json_each(${JSON.stringify(named)}) l
          LEFT JOIN files f ON f.public_id = l.value ->> 'publicId'
          LEFT JOIN files_former o ON o.public_id = l.value ->> 'publicId'
        WHERE coalesce(f.id, o.file_id) IS NOT NULL`.pipe(Effect.orDie);
      return new Map(found.map(({ link, id }) => [link, id]));
    }),
  });
});

export const filesServiceLayer = Layer.effect(Files, make);
