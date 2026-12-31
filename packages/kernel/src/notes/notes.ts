import type { InputOf } from "@repo/module/contract";
import {
  Call,
  checkRights,
  Database,
  defineModule,
  mayDo,
  type Module,
  type ReadThing,
  rowsOf,
  staffRefusal,
  transaction,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { SqlClient } from "effect/sql/SqlClient";

import { forStaff } from "../texts/staff/index.ts";
import { About, notes } from "./contract.ts";

const mostLetters = 5000;
/** More than anybody writes about one thing by hand. */
const mostShown = 500;

/** Who knows each kind: a name in `things` of its module. */
const readers = {
  order: "order",
  person: "account",
  payment: "payment",
  subscription: "subscription",
  entry: "entry",
} as const satisfies { readonly [Kind in About["kind"]]: string };

const Row = Schema.Struct({
  id: Schema.String,
  at: Schema.Int,
  staff_id: Schema.String,
  staff_name: Schema.String,
  text: Schema.String,
});
const readRows = rowsOf(Row);

const readAuthors = rowsOf(Schema.Struct({ staff_id: Schema.String }));

const readInput = Schema.decodeUnknownOption(Schema.Struct({ about: About }));

const isAbout = (sql: SqlClient, { kind, collection, id }: About) =>
  sql`kind = ${kind} AND collection IS ${collection} AND thing_id = ${id}`;

/** What staff write down about the things of `modules`. */
export const notesModule = <Services>(
  modules: readonly Module<Services>[],
): Module<Services | Database> => {
  const things = new Map(modules.flatMap(({ things: some = {} }) => Object.entries(some)));

  const read = Effect.fnUntraced(function* ({ kind, collection, id }: About) {
    const ask = things.get(readers[kind]);
    const found =
      ask &&
      (yield* ask({
        id,
        ...(collection !== null && { collection }),
        ...(kind === "payment" && { payment: id }),
      }));
    return found && "kind" in found && found.id === id ? found : null;
  });
  /** The thing, for whoever may see it. Nobody else hears whether it has notes. */
  const find = Effect.fnUntraced(function* (about: About) {
    const { staff, release } = yield* Call;
    const thing = yield* read(about);
    if (!thing || !staff) return yield* staffRefusal("not_found", forStaff.said("note.nothing"));
    // The entry reader has already checked the saved record against its assignment.
    if (
      thing.kind !== "entry" ||
      !thing.collection ||
      !release.definition.collections[thing.collection]?.staffScope
    )
      yield* checkRights(staff, thing.needs);
    return { thing, staff };
  });

  const list = Effect.fnUntraced(function* ({ about }: InputOf<typeof notes, "list">) {
    const { staff } = yield* find(about);
    const { sql } = yield* Database;
    const rows = yield* readRows(sql`SELECT id, at, staff_id, staff_name, text FROM pakshi_notes
      WHERE ${isAbout(sql, about)}
      ORDER BY number DESC LIMIT ${mostShown}`);
    const isOwner = mayDo(staff, "staff.edit");
    return rows.map(({ id, at, staff_id, staff_name, text }) => ({
      id,
      at,
      by: staff_name,
      text,
      canDelete: isOwner || staff_id === staff.id,
    }));
  });

  const write = Effect.fnUntraced(function* ({ about, text }: InputOf<typeof notes, "write">) {
    const { thing, staff } = yield* find(about);
    const written = text.trim();
    if (!written || written.length > mostLetters)
      return yield* staffRefusal(
        "invalid",
        written ? forStaff.said("note.long", { most: mostLetters }) : forStaff.said("note.empty"),
        { fields: ["text"] },
      );
    const { sql } = yield* Database;
    yield* sql`INSERT INTO pakshi_notes ${sql.insert({
      id: crypto.randomUUID(),
      kind: about.kind,
      collection: about.collection,
      thing_id: about.id,
      account_id: thing.accountId ?? null,
      at: yield* Clock.currentTimeMillis,
      staff_id: staff.id,
      staff_name: staff.name,
      text: written,
    })}`;
  });

  const remove = Effect.fnUntraced(function* ({ about, id }: InputOf<typeof notes, "delete">) {
    const { staff } = yield* find(about);
    const { sql } = yield* Database;
    const [note] = yield* readAuthors(sql`SELECT staff_id FROM pakshi_notes
      WHERE id = ${id} AND ${isAbout(sql, about)}`);
    if (!note) return yield* staffRefusal("not_found", forStaff.said("note.gone"));
    if (note.staff_id !== staff.id && !mayDo(staff, "staff.edit"))
      return yield* staffRefusal("not_allowed", forStaff.said("note.notTheirs"));
    yield* sql`DELETE FROM pakshi_notes WHERE id = ${id}`;
  });

  /** For the activity log, which says about what somebody wrote and never what. */
  const noted: ReadThing<Services | Database> = Effect.fnUntraced(function* (input) {
    const asked = Option.getOrUndefined(readInput(input));
    const thing = asked && (yield* read(asked.about));
    return thing ? { ...thing, fields: {} } : null;
  });

  return {
    ...defineModule(notes, {
      migrations: [],
      handlers: { list: (input) => transaction(list(input)), write, delete: remove },
    }),
    texts: "kernel.staff",
    things: { noted },
  };
};
