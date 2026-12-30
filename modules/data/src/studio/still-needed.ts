import { type FieldDefinition, permissionOn } from "@repo/definition";
import { Call, Database, mayWork, type Refusal, rowsOf, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { filterOf } from "../conditions/sql.ts";
import { readWhere } from "../conditions/tests.ts";
import { staffSelection } from "../reading/scope.ts";
import { Collections } from "../schema/collections.ts";
import { isContent } from "../schema/layout.ts";
import { literal } from "../schema/text.ts";
import { forStaff } from "../texts/staff/index.ts";
import { readersClock, titleColumn, titleReader } from "../titles/title.ts";

const readFirst = rowsOf(
  Schema.Struct({
    title: Schema.NullOr(Schema.Union([Schema.String, Schema.Finite])),
    total: Schema.Int,
  }),
);

const pointsAt = (field: FieldDefinition | undefined, id: string) =>
  field?.kind === "reference" && field.many ? { has: id } : id;

/**
 * Names what still points at something that staff want to delete, because a rule itself only knows
 * the collection. What points at it from inside a list or a text keeps the general sentence.
 */
export const namingWhatNeeds = (id: string) =>
  Effect.fnUntraced(function* (error: Refusal) {
    const { code, collection: name = "", fields: [field = "", ...others] = [] } = error;
    const { staff, release } = yield* Call;
    const collections = yield* Collections.forStaff;
    const seen = collections.get(name);
    const pointer = seen?.fields.get(field)?.field;
    const isTheirs = seen && mayWork(staff, permissionOn(name, "read"), seen.staffScope?.directory);
    if (code !== "in_use" || others.length || pointer?.kind !== "reference" || !isTheirs)
      return yield* error;
    const [language] = release.definition.languages;
    const tests = yield* Effect.fromResult(readWhere(seen, { [field]: pointsAt(pointer, id) }));
    const { text, values } = filterOf(seen, tests, "e");
    // Only what visitors see keeps something, and not a draft.
    const isThere = isContent(seen.definition)
      ? `e.language = ${literal(language)}`
      : "e.deleted_at IS NULL AND e.held_until IS NULL";
    const { sql } = yield* Database;
    const column = yield* titleColumn(collections, seen, "e", language);
    const access = staffSelection(seen, "e", staff);
    const [first] = yield* readFirst(
      sql.unsafe(
        `SELECT ${column.text} AS title, count(*) OVER () AS total
          FROM ${seen.source} e WHERE ${isThere} AND ${access.text} AND ${text} ORDER BY e.rowid DESC LIMIT 1`,
        [...column.values, ...access.values, ...values],
      ),
    );
    const title = first && titleReader(collections, seen, yield* readersClock)(first.title);
    // It can be online only in another language.
    if (!title) return yield* error;
    const more = first.total - 1;
    const where = { name: title, collection: seen.definition.label ?? name, more };
    return yield* staffRefusal(
      "in_use",
      forStaff.said(more ? "neededBy.more" : "neededBy.one", where),
      { collection: name, fields: [field] },
    );
  });
