import {
  type Call,
  checkLimit,
  Database,
  Jobs,
  readPage,
  type Refusal,
  staffRefusal,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

import { Addresses } from "../serving/addresses.ts";
import { forStaff } from "../texts/staff/index.ts";
import { cleanName } from "./checks.ts";
import { cleanUpJob, keepFormer } from "./clean-up.ts";
import { forgetFiles } from "./forget.ts";
import { Stored, storedColumns } from "./library.ts";

const Alt = Schema.Record(Schema.String, Schema.String);

const { id: _, ...stored } = Stored.fields;
const Row = Schema.Struct({
  ...stored,
  id: Schema.String,
  added_at: Schema.Int,
  alt: Schema.fromJsonString(Alt),
  /** How many need it. An earlier version isn't one of them. */
  users: Schema.Int,
});
const FormerRow = Schema.Struct({ ...stored, replaced_at: Schema.Int });

const columnsOf = (alias: string) =>
  storedColumns
    .split(", ")
    .map((column) => `${alias}.${column}`)
    .join(", ");

/** A file of the website, which stays until staff delete it. */
export interface Medium {
  readonly id: string;
  readonly url: string;
  readonly name: string;
  readonly type: string;
  readonly bytes: number;
  /** 0 for anything but a picture. */
  readonly width: number;
  readonly height: number;
  readonly focus: { readonly x: number; readonly y: number };
  readonly addedAt: number;
  /** What it shows, by language. A place that gets the file starts with this. */
  readonly alt: typeof Alt.Type;
  readonly isUsed: boolean;
}

export interface Former extends Pick<Medium, "url" | "name" | "type" | "bytes"> {
  /** Until then it can come back, and its old address opens it. */
  readonly until: number;
}

interface Wanted {
  readonly search: string | null;
  readonly kind: keyof typeof kinds;
  readonly show: keyof typeof shows;
  readonly orderBy: keyof typeof orders;
  readonly limit?: number;
  readonly cursor: string | null;
  readonly total?: boolean;
}

type Change = Partial<Pick<Medium, "name" | "alt" | "focus">>;

const readAll = Schema.decodeUnknownEffect(Schema.Array(Row));

const isUsed = `EXISTS (SELECT 1 FROM files_used u WHERE u.file_id = f.id AND NOT u.is_weak)`;
const kinds = {
  all: "1",
  picture: "f.width > 0",
  recording: "(f.type GLOB 'audio/*' OR f.type GLOB 'video/*')",
  document: "f.width = 0 AND NOT (f.type GLOB 'audio/*' OR f.type GLOB 'video/*')",
};
const shows = {
  all: "1",
  unused: `NOT ${isUsed}`,
  undescribed: "f.width > 0 AND f.alt = '{}'",
};
const orders = { newest: "f.added_at", largest: "f.bytes" };
const columnsHere = `f.id, f.added_at, f.alt, ${isUsed} AS users, ${columnsOf("f")}`;

/** The files of the website, for staff. */
export class Shelf extends Context.Service<
  Shelf,
  {
    readonly list: (wanted: Wanted) => Effect.Effect<
      {
        readonly items: readonly Medium[];
        readonly nextCursor: string | null;
        readonly total: number | null;
      },
      Refusal | SqlError
    >;
    /** How much room all of it takes, with what somebody replaced lately. */
    readonly size: Effect.Effect<{ readonly files: number; readonly bytes: number }, SqlError>;
    readonly find: (
      id: string,
    ) => Effect.Effect<Medium & { readonly former: Former | null }, Refusal | SqlError>;
    readonly change: (id: string, change: Change) => Effect.Effect<void, Refusal | SqlError>;
    /**
     * Puts another file behind the ID, for everything that names it. `by` is an upload that nothing
     * uses yet. Only `users` may hold the file, which are the names of collections.
     */
    readonly replace: (
      id: string,
      by: string,
      users: readonly string[],
    ) => Effect.Effect<void, Refusal | SqlError>;
    /** Puts back what it was before. What it is now can come back in the same way. */
    readonly bringBack: (
      id: string,
      users: readonly string[],
    ) => Effect.Effect<void, Refusal | SqlError>;
    /** Deletes files that nothing needs. Earlier versions lose them. */
    readonly remove: (ids: readonly string[]) => Effect.Effect<void, Refusal | SqlError, Call>;
  }
>()("@repo/files/Shelf") {}

const make = Effect.gen(function* () {
  const database = yield* Database;
  const { sql, batch, guard } = database;
  const addresses = yield* Addresses;
  const jobs = yield* Jobs;

  const readRows = (text: string, values: readonly (string | number)[]) =>
    SqlSchema.findAll({
      Request: Schema.Void,
      Result: Row,
      execute: () => sql.unsafe(`SELECT ${columnsHere} FROM files f ${text}`, values),
    })().pipe(Effect.catchTag("SchemaError", Effect.die));
  const readFormer = SqlSchema.findAll({
    Request: Schema.String,
    Result: FormerRow,
    execute: (id) => sql`SELECT ${sql.literal(columnsOf("f"))}, replaced_at FROM files_former f
      WHERE file_id = ${id} ORDER BY replaced_at DESC LIMIT 1`,
  });
  const findFormer = (id: string) =>
    readFormer(id).pipe(
      Effect.map(([row]) => row),
      Effect.catchTag("SchemaError", Effect.die),
    );
  const findRow = Effect.fnUntraced(function* (id: string) {
    const [row] = yield* readRows("WHERE f.id = ? AND f.in_library", [id]);
    return row ?? (yield* staffRefusal("not_found", forStaff.said("media.gone")));
  });
  const toMedium = ({ id, name, type, bytes, width, height, alt, ...row }: typeof Row.Type) => ({
    id,
    url: addresses.makePublic({ public_id: row.public_id, name }),
    name,
    type,
    bytes,
    width,
    height,
    alt,
    focus: { x: row.focus_x, y: row.focus_y },
    addedAt: row.added_at,
    isUsed: row.users > 0,
  });

  /** Runs statements that no colleague may come between. */
  const change = (statements: readonly Statement<object>[]) =>
    batch(statements).pipe(
      Effect.catchTag("RuleBroken", ({ rule }) =>
        rule === "media.used" || rule === "media.held"
          ? staffRefusal("in_use", forStaff.said(rule))
          : staffRefusal("condition", forStaff.said("media.changed")),
      ),
    );

  /** What the file is now becomes the former one, and it gets these bytes, address and name. */
  const exchange = Effect.fnUntraced(function* (
    { id, object }: typeof Row.Type,
    next: Omit<typeof FormerRow.Type, "replaced_at">,
    { users, taken }: { readonly users: readonly string[]; readonly taken: Statement<object> },
  ) {
    const now = yield* Clock.currentTimeMillis;
    const former = sql.literal(storedColumns);
    yield* change([
      guard(
        "media.held",
        sql`SELECT 1 FROM files_used WHERE file_id = ${id}
          AND collection NOT IN (SELECT value FROM json_each(${JSON.stringify(users)}))`,
      ),
      guard(
        "media.changed",
        sql`SELECT 1 WHERE NOT EXISTS (
          SELECT 1 FROM files WHERE id = ${id} AND object = ${object} AND in_library)`,
      ),
      sql`INSERT INTO files_former (${former}, file_id, replaced_at)
        SELECT ${former}, id, ${now} FROM files WHERE id = ${id}`,
      taken,
      guard("media.changed", sql`SELECT 1 WHERE changes() <> 1`),
      sql`UPDATE files SET object = ${next.object}, public_id = ${next.public_id},
        name = ${next.name}, type = ${next.type}, bytes = ${next.bytes}, width = ${next.width},
        height = ${next.height}, focus_x = ${next.focus_x}, focus_y = ${next.focus_y}
        WHERE id = ${id}`,
    ]);
  });

  return Shelf.of({
    list: Effect.fn("Shelf.list")(function* ({ search, kind, show, orderBy, ...page }) {
      const words = search?.trim();
      const text = [
        "f.in_library",
        kinds[kind],
        shows[show],
        ...(words ? ["(instr(lower(f.name), lower(?)) OR instr(lower(f.alt), lower(?)))"] : []),
      ].join(" AND ");
      const { rows, ...found } = yield* readPage<object>({
        columns: columnsHere,
        from: "files f",
        where: { text, values: words ? [words, words] : [] },
        order: [
          { value: orders[orderBy], is: "number", direction: "desc" },
          { value: "f.id", is: "text", direction: "desc" },
        ],
        limit: yield* checkLimit(page.limit),
        cursor: page.cursor,
        total: page.total,
        list: ["media", words ?? null, kind, show, orderBy],
      }).pipe(Effect.provideService(Database, database));
      return { ...found, items: (yield* Effect.orDie(readAll(rows))).map(toMedium) };
    }),

    size: Effect.map(
      sql<{ files: number; bytes: number }>`SELECT
        (SELECT count(*) FROM files WHERE in_library) AS files,
        (SELECT coalesce(sum(bytes), 0) FROM files WHERE in_library)
          + (SELECT coalesce(sum(bytes), 0) FROM files_former) AS bytes`,
      ([size = { files: 0, bytes: 0 }]) => size,
    ),

    find: Effect.fn("Shelf.find")(function* (id) {
      const medium = toMedium(yield* findRow(id));
      const former = yield* findFormer(id);
      return {
        ...medium,
        former: former
          ? {
              url: addresses.makePublic(former),
              name: former.name,
              type: former.type,
              bytes: former.bytes,
              until: former.replaced_at + keepFormer,
            }
          : null,
      };
    }),

    change: Effect.fn("Shelf.change")(function* (id, { name, alt, focus }) {
      const row = yield* findRow(id);
      const written = Object.entries(alt ?? row.alt).filter(([, words]) => words.trim());
      yield* sql`UPDATE files SET name = ${name === undefined ? row.name : cleanName(name)},
        alt = ${JSON.stringify(Object.fromEntries(written))},
        focus_x = ${focus?.x ?? row.focus_x}, focus_y = ${focus?.y ?? row.focus_y}
        WHERE id = ${id} AND in_library`;
    }),

    replace: Effect.fn("Shelf.replace")(function* (id, by, users) {
      const row = yield* findRow(id);
      const [next] = yield* readRows("WHERE f.id = ? AND NOT f.in_library", [by]);
      if (!next) return yield* staffRefusal("not_found", forStaff.said("media.noUpload"));
      if (next.width > 0 !== row.width > 0)
        return yield* staffRefusal(
          "invalid",
          forStaff.said(row.width > 0 ? "media.needsPicture" : "media.needsDocument"),
        );
      yield* exchange(row, next, {
        users,
        taken: sql`DELETE FROM files WHERE id = ${by}
          AND NOT EXISTS (SELECT 1 FROM files_used WHERE file_id = files.id)`,
      });
    }),

    bringBack: Effect.fn("Shelf.bringBack")(function* (id, users) {
      const row = yield* findRow(id);
      const former = yield* findFormer(id);
      if (!former) return yield* staffRefusal("not_found", forStaff.said("media.noFormer"));
      yield* exchange(row, former, {
        users,
        taken: sql`DELETE FROM files_former WHERE object = ${former.object}`,
      });
    }),

    remove: Effect.fn("Shelf.remove")(function* (ids) {
      const these = sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;
      yield* change([
        guard(
          "media.used",
          sql`SELECT 1 FROM files_used WHERE file_id IN ${these} AND NOT is_weak`,
        ),
        sql`DELETE FROM files_used WHERE file_id IN ${these}`,
        ...forgetFiles(sql, sql`id IN ${these} AND in_library`),
        yield* jobs.save(cleanUpJob, {}, { key: "soon" }),
      ]);
    }),
  });
});

export const shelfLayer = Layer.effect(Shelf, make);
