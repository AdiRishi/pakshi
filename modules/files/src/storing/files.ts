import { usualMostMb } from "@repo/definition";
import { Call, Database, isOneOf, Jobs, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { Files } from "../files.ts";
import { cleanPicture, readPicture } from "../pictures/image.ts";
import { Addresses, publicIdIn } from "../serving/addresses.ts";
import { checkFile, cleanName, megabyte } from "./checks.ts";
import { cleanUpJob } from "./clean-up.ts";
import { forgetFiles, isUnused } from "./forget.ts";
import { Storage } from "./storage.ts";
import { columnsOf, Stored } from "./stored.ts";

/** The subtitles of a day-long film are smaller than this. */
const mostTextBytes = 5 * megabyte;

const readObject = rowsOf(Schema.Struct({ object: Schema.String }));
const readUsers = rowsOf(
  Schema.Struct({
    file: Schema.String,
    collection: Schema.String,
    id: Schema.String,
    isWeak: Schema.BooleanFromBit,
  }),
);
const readLinked = rowsOf(Schema.Struct({ link: Schema.String, id: Schema.String }));
const readStored = rowsOf(
  Schema.Struct({
    ...Stored.fields,
    in_library: Schema.BooleanFromBit,
    added_at: Schema.Int,
  }),
);

const make = Effect.gen(function* () {
  const { sql } = yield* Database;
  const storage = yield* Storage;
  const addresses = yield* Addresses;
  const jobs = yield* Jobs;

  /** Finds these owners and their parts. "0" is the character after "/". */
  const usedBy = (collection: string, ids: Statement<object>) =>
    sql`collection = ${collection} AND owner_id IN (
      SELECT u.owner_id FROM (${ids}) gone CROSS JOIN files_used u
      ON u.collection = ${collection} AND (u.owner_id = gone.id
        OR (u.owner_id >= gone.id || '/' AND u.owner_id < gone.id || '0')))`;

  return Files.of({
    save: Effect.fn("Files.save")(function* (file, accepts) {
      // The whole file is in memory here. Staff send larger ones in parts.
      const claimed = yield* checkFile(file, accepts, accepts.maxMb ?? usualMostMb);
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
      const [found] = yield* Effect.orDie(
        readObject(sql`SELECT object FROM files
          WHERE id = ${id} AND bytes < ${mostTextBytes} AND ${isUnused(sql)}`),
      );
      const object = found && (yield* storage.read(found.object));
      return object ? yield* Effect.promise(() => object.arrayBuffer()) : undefined;
    }),

    readPart: Effect.fnUntraced(function* (id, part) {
      const [found] = yield* Effect.orDie(
        readObject(sql`SELECT object FROM files WHERE id = ${id}`),
      );
      return found && (yield* storage.read(found.object, part))?.body;
    }),

    use: ({ collection, id: owner, isWeak = false }, ids, addresses = []) => {
      const list = JSON.stringify(ids);
      const listed = JSON.stringify(addresses.map(publicIdIn));
      const named = addresses.length
        ? sql`SELECT value AS id FROM json_each(${list})
            UNION SELECT id FROM files WHERE public_id IN (SELECT value FROM json_each(${listed}))
            UNION SELECT file_id FROM files_moved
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

    useAsPart: (collection, ids, { part, keys }) => {
      if (!keys.length) return [];
      const listed = JSON.stringify(keys);
      const theirs = sql`${`/${part}/`} || k.value`;
      return [
        sql`DELETE FROM files_used WHERE collection = ${collection} AND owner_id IN (
          SELECT o.id || ${theirs} FROM (${ids}) o CROSS JOIN json_each(${listed}) k)`,
        sql`INSERT INTO files_used (file_id, collection, owner_id)
          SELECT u.file_id, u.collection, o.id || ${theirs}
          FROM (${ids}) o CROSS JOIN json_each(${listed}) k CROSS JOIN files_used u
            ON u.collection = ${collection} AND u.owner_id = o.id || '/' || k.value
          WHERE true ON CONFLICT DO NOTHING`,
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
              UNION ALL SELECT public_id FROM files_moved WHERE file_id = u.file_id) a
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
        readUsers(sql`SELECT file_id AS file, collection, owner_id AS id, is_weak AS "isWeak"
          FROM files_used WHERE ${isOneOf(sql, "file_id", ids)}`),
        (rows) => rows.map(({ file, ...owner }) => ({ file, owner })),
      ),

    describe: Effect.fn("Files.describe")(function* (ids, options) {
      const call = yield* Call;
      if (!ids.length) return new Map();
      const rows = yield* readStored(
        sql`SELECT f.id, in_library, added_at, ${sql.literal(columnsOf("f"))} FROM files f
          WHERE ${isOneOf(sql, "f.id", ids)}`,
      );
      const described = yield* Effect.forEach(rows, (row) => {
        const { id, name, type, bytes, width, height, focus_x: x, focus_y: y, alt } = row;
        const url = !options.private
          ? Effect.succeed(addresses.makePublic(row))
          : options.byRight
            ? Effect.succeed(addresses.makeLasting(row))
            : addresses.makePrivate(row, call);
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
      const found = yield* Effect.orDie(
        readLinked(sql`SELECT l.value ->> 'link' AS link, coalesce(f.id, o.file_id) AS id
        FROM json_each(${JSON.stringify(named)}) l
          LEFT JOIN files f ON f.public_id = l.value ->> 'publicId'
          LEFT JOIN files_moved o ON o.public_id = l.value ->> 'publicId'
        WHERE coalesce(f.id, o.file_id) IS NOT NULL`),
      );
      return new Map(found.map(({ link, id }) => [link, id]));
    }),
  });
});

export const filesServiceLayer = Layer.effect(Files, make);
