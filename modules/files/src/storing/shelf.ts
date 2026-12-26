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

import type { FileOwner } from "../files.ts";
import { Addresses } from "../serving/addresses.ts";
import { forStaff } from "../texts/staff/index.ts";
import { cleanName } from "./checks.ts";
import { cleanUpJob, keepFormer } from "./clean-up.ts";
import { forgetFiles } from "./forget.ts";
import { Stored, storedColumns } from "./library.ts";

const { id: _, ...stored } = Stored.fields;
const Row = Schema.Struct({
  ...stored,
  id: Schema.String,
  added_at: Schema.Int,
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
  readonly alt: { readonly [language: string]: string };
  readonly isUsed: boolean;
}

export interface Former extends Pick<
  Medium,
  "id" | "url" | "name" | "type" | "bytes" | "width" | "height"
> {
  /** Until then it can come back, and its old address opens it. */
  readonly until: number;
}

/**
 * What somebody may see. A file that is only used in `others` isn't there for them, and neither is
 * one that nothing uses now and only `others` have ever had. What isn't a collection, such as the
 * emails, hides nothing.
 */
export interface Sight {
  readonly theirs: readonly string[];
  readonly others: readonly string[];
}

interface Wanted {
  readonly sight: Sight;
  readonly search: string | null;
  readonly kind: keyof typeof kinds;
  /** `undescribed` lacks a description in one of these languages. */
  readonly show: keyof typeof shows;
  readonly languages: readonly string[];
  /** Only what a field takes. */
  readonly types?: readonly string[] | undefined;
  readonly maxBytes?: number | undefined;
  readonly orderBy: keyof typeof orders;
  readonly limit?: number;
  readonly cursor: string | null;
  readonly total?: boolean;
}

type Change = Partial<Pick<Medium, "name" | "alt" | "focus">>;

/** What whoever changes a file knows of it, and what else the same batch saves. */
interface Knowing {
  /** All that used it when they looked. Nothing changes if there is another one by now. */
  readonly seen: readonly Pick<FileOwner, "collection" | "id">[];
  readonly also: readonly Statement<object>[];
}
interface Exchange extends Knowing {
  /** Only these collections may hold it. */
  readonly users: readonly string[];
}

/**
 * What another module saves when there is another file behind an ID, such as what it knows from
 * listening to the last one.
 */
export const NewContents = Context.Reference<
  (file: {
    readonly id: string;
    readonly name: string;
    readonly type: string;
  }) => Effect.Effect<readonly Statement<object>[], SqlError, Call>
>("@repo/files/NewContents", { defaultValue: () => () => Effect.succeed([]) });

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
  undescribed: `f.width > 0 AND EXISTS (SELECT 1 FROM json_each(?) l
    WHERE NOT EXISTS (SELECT 1 FROM json_each(f.alt) a WHERE a.key = l.value))`,
};
const isIn = (table: string) => `EXISTS (SELECT 1 FROM ${table} u WHERE u.file_id = f.id
  AND u.collection IN (SELECT value FROM json_each(?)))`;
const [used, had] = [isIn("files_used"), isIn("files_had")];
const isSeen = `(${used} OR (NOT ${used} AND (${had} OR NOT ${had})))`;
const seenBy = ({ theirs, others }: Sight) => {
  const each = [JSON.stringify(theirs), JSON.stringify(others)];
  return { text: isSeen, values: [...each, ...each] };
};
const orders = { newest: "f.added_at", largest: "f.bytes" };
const columnsHere = `f.id, f.added_at, ${isUsed} AS users, ${columnsOf("f")}`;

const writeAlt = (alt: Medium["alt"]) =>
  JSON.stringify(Object.fromEntries(Object.entries(alt).filter(([, words]) => words.trim())));

/** The files of the website, for staff. */
export class Shelf extends Context.Service<
  Shelf,
  {
    readonly list: (wanted: Wanted) => Effect.Effect<
      {
        readonly items: readonly Medium[];
        readonly nextCursor: string | null;
        readonly total: number | null;
        readonly readAt: number | null;
      },
      Refusal | SqlError
    >;
    /** How much room all of it takes, with what somebody replaced lately. */
    readonly size: Effect.Effect<{ readonly files: number; readonly bytes: number }, SqlError>;
    /** With what it was in the last 30 days, the latest first. */
    readonly find: (
      id: string,
      sight: Sight,
    ) => Effect.Effect<Medium & { readonly former: readonly Former[] }, Refusal | SqlError>;
    readonly change: (
      id: string,
      change: Change,
      knowing: Knowing,
    ) => Effect.Effect<void, Refusal | SqlError>;
    /**
     * Puts another file behind the ID, for everything that names it. `by` is an upload that nothing
     * uses yet, and `alt` says what it shows.
     */
    readonly replace: (
      id: string,
      next: Pick<Medium, "alt"> & { readonly by: string },
      exchange: Exchange,
    ) => Effect.Effect<void, Refusal | SqlError, Call>;
    /** Puts back what it was before. What it is now can come back in the same way. */
    readonly bringBack: (
      id: string,
      former: string,
      exchange: Exchange,
    ) => Effect.Effect<void, Refusal | SqlError, Call>;
    /** Deletes files that nothing needs. Earlier versions lose them. */
    readonly remove: (
      ids: readonly string[],
      sight: Sight,
    ) => Effect.Effect<void, Refusal | SqlError, Call>;
  }
>()("@repo/files/Shelf") {}

const make = Effect.gen(function* () {
  const database = yield* Database;
  const { sql, batch, guard } = database;
  const addresses = yield* Addresses;
  const jobs = yield* Jobs;

  const readRows = (text: string, values: readonly string[]) =>
    SqlSchema.findAll({
      Request: Schema.Void,
      Result: Row,
      execute: () => sql.unsafe(`SELECT ${columnsHere} FROM files f ${text}`, values),
    })().pipe(Effect.catchTag("SchemaError", Effect.die));
  const readFormer = SqlSchema.findAll({
    Request: Schema.String,
    Result: FormerRow,
    execute: (id) => sql`SELECT ${sql.literal(columnsOf("f"))}, replaced_at FROM files_former f
      WHERE file_id = ${id} ORDER BY replaced_at DESC, object`,
  });
  const findFormer = (id: string) =>
    readFormer(id).pipe(Effect.catchTag("SchemaError", Effect.die));
  const findRow = Effect.fnUntraced(function* (id: string, sight?: Sight) {
    const seen = sight ? seenBy(sight) : { text: "1", values: [] };
    const [row] = yield* readRows(`WHERE f.id = ? AND f.in_library AND ${seen.text}`, [
      id,
      ...seen.values,
    ]);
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
      Effect.catchTag("RuleBroken", ({ rule }) => {
        if (rule === "media.gone") return staffRefusal("not_found", forStaff.said(rule));
        return rule === "media.used" || rule === "media.held"
          ? staffRefusal("in_use", forStaff.said(rule))
          : staffRefusal("condition", forStaff.said("media.changed"));
      }),
    );

  const isStillSeen = (id: string, seen: Knowing["seen"]) =>
    guard(
      "media.changed",
      sql`SELECT 1 FROM files_used WHERE file_id = ${id} AND NOT is_weak
        AND (collection, owner_id) NOT IN (SELECT value ->> 0, value ->> 1 FROM json_each(
          ${JSON.stringify(seen.map((owner) => [owner.collection, owner.id]))}))`,
    );

  /** What the file is now becomes the former one, and it gets these bytes, address and name. */
  const exchange = Effect.fnUntraced(function* (
    { id, object }: typeof Row.Type,
    next: Omit<typeof FormerRow.Type, "replaced_at">,
    { users, seen, also, taken }: Exchange & { readonly taken: Statement<object> },
  ) {
    const now = yield* Clock.currentTimeMillis;
    const others = yield* (yield* NewContents)({ id, name: next.name, type: next.type });
    const former = sql.literal(storedColumns);
    yield* change([
      guard(
        "media.held",
        sql`SELECT 1 FROM files_used WHERE file_id = ${id}
          AND collection NOT IN (SELECT value FROM json_each(${JSON.stringify(users)}))`,
      ),
      isStillSeen(id, seen),
      guard(
        "media.changed",
        sql`SELECT 1 WHERE NOT EXISTS (
          SELECT 1 FROM files WHERE id = ${id} AND object = ${object} AND in_library)`,
      ),
      sql`INSERT INTO files_moved (public_id, file_id) SELECT public_id, id FROM files
        WHERE id = ${id} ON CONFLICT DO NOTHING`,
      sql`INSERT INTO files_former (${former}, file_id, replaced_at)
        SELECT ${former}, id, ${now} FROM files WHERE id = ${id}`,
      taken,
      guard("media.changed", sql`SELECT 1 WHERE changes() <> 1`),
      sql`UPDATE files SET object = ${next.object}, public_id = ${next.public_id},
        name = ${next.name}, type = ${next.type}, bytes = ${next.bytes}, width = ${next.width},
        height = ${next.height}, focus_x = ${next.focus_x}, focus_y = ${next.focus_y},
        alt = ${writeAlt(next.alt)}, uploaded_at = ${next.uploaded_at} WHERE id = ${id}`,
      ...others,
      ...also,
    ]);
  });

  return Shelf.of({
    list: Effect.fn("Shelf.list")(function* ({
      sight,
      search,
      kind,
      show,
      languages,
      types,
      maxBytes,
      orderBy,
      ...page
    }) {
      const words = search?.trim();
      const conditions: readonly { readonly text: string; readonly values?: readonly string[] }[] =
        [
          { text: "f.in_library" },
          seenBy(sight),
          { text: kinds[kind] },
          { text: shows[show], values: show === "undescribed" ? [JSON.stringify(languages)] : [] },
          ...(types
            ? [
                {
                  text: "f.type IN (SELECT value FROM json_each(?))",
                  values: [JSON.stringify(types)],
                },
              ]
            : []),
          ...(maxBytes === undefined ? [] : [{ text: `f.bytes <= ${Math.floor(maxBytes)}` }]),
          ...(words
            ? [
                {
                  text: `(instr(lower(f.name), lower(?)) OR EXISTS (
                  SELECT 1 FROM json_each(f.alt) a WHERE instr(lower(a.value), lower(?))))`,
                  values: [words, words],
                },
              ]
            : []),
        ];
      const { rows, ...found } = yield* readPage<object>({
        columns: columnsHere,
        from: "files f",
        where: {
          text: conditions.map(({ text }) => text).join(" AND "),
          values: conditions.flatMap(({ values = [] }) => values),
        },
        order: [
          { value: orders[orderBy], is: "number", direction: "desc" },
          { value: "f.id", is: "text", direction: "desc" },
        ],
        limit: yield* checkLimit(page.limit),
        cursor: page.cursor,
        total: page.total,
        list: ["media", words ?? null, kind, show, orderBy, types ?? null, maxBytes ?? null],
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

    find: Effect.fn("Shelf.find")(function* (id, sight) {
      const medium = toMedium(yield* findRow(id, sight));
      const former = (yield* findFormer(id)).map((row) => ({
        id: row.object,
        url: addresses.makePublic(row),
        name: row.name,
        type: row.type,
        bytes: row.bytes,
        width: row.width,
        height: row.height,
        until: row.replaced_at + keepFormer,
      }));
      return { ...medium, former };
    }),

    change: Effect.fn("Shelf.change")(function* (id, { name, alt, focus }, { seen, also }) {
      const row = yield* findRow(id);
      yield* change([
        isStillSeen(id, seen),
        sql`UPDATE files SET name = ${name === undefined ? row.name : cleanName(name)},
          alt = ${writeAlt(alt ?? row.alt)},
          focus_x = ${focus?.x ?? row.focus_x}, focus_y = ${focus?.y ?? row.focus_y}
          WHERE id = ${id} AND in_library`,
        ...also,
      ]);
    }),

    replace: Effect.fn("Shelf.replace")(function* (id, { by, alt }, options) {
      const row = yield* findRow(id);
      const [next] = yield* readRows("WHERE f.id = ? AND NOT f.in_library", [by]);
      if (!next) return yield* staffRefusal("not_found", forStaff.said("media.noUpload"));
      yield* exchange(
        row,
        { ...next, alt },
        {
          ...options,
          taken: sql`DELETE FROM files WHERE id = ${by}
          AND NOT EXISTS (SELECT 1 FROM files_used WHERE file_id = files.id)`,
        },
      );
    }),

    bringBack: Effect.fn("Shelf.bringBack")(function* (id, wanted, options) {
      const row = yield* findRow(id);
      const former = (yield* findFormer(id)).find(({ object }) => object === wanted);
      if (!former) return yield* staffRefusal("not_found", forStaff.said("media.noFormer"));
      yield* exchange(row, former, {
        ...options,
        taken: sql`DELETE FROM files_former WHERE object = ${former.object}`,
      });
    }),

    remove: Effect.fn("Shelf.remove")(function* (ids, sight) {
      const list = JSON.stringify(ids);
      const these = sql`(SELECT value FROM json_each(${list}))`;
      const seen = seenBy(sight);
      yield* change([
        guard(
          "media.gone",
          sql.unsafe<object>(
            `SELECT 1 FROM files f WHERE f.id IN (SELECT value FROM json_each(?)) AND NOT ${seen.text}`,
            [list, ...seen.values],
          ),
        ),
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
