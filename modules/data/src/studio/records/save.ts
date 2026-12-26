import { inside, problemAt, refuseProblems } from "@repo/fields";
import { Database, Refusal, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { Row } from "../../contract/index.ts";
import type { StaffInput } from "../../contract/staff.ts";
import { orRefuse } from "../../refusals.ts";
import { Collections } from "../../schema/collections.ts";
import { identifier } from "../../schema/text.ts";
import { forStaff } from "../../texts/staff/index.ts";
import { statementsFor } from "../../writing/statements.ts";
import { write } from "../../writing/write.ts";
import { findForRecords, mayDo, type Found } from "../find.ts";
import { recordAfter } from "./open.ts";

/**
 * Refuses a value for a field that staff may not set. One that they only read is the site's own. One
 * that the site hides from them is answered as the write answers a name that no field has, so that
 * a guess learns nothing.
 */
const refuseTheSites = ({ whole, seen }: Found, values: Row) =>
  refuseProblems(
    whole.name,
    Object.keys(values).flatMap((given) => {
      const field = seen.fields.get(given)?.field;
      if (!field)
        return whole.fields.has(given)
          ? [problemAt(inside([], given, {}), { is: "other", what: "isn't a field." })]
          : [];
      return "staff" in field && field.staff === "read"
        ? [problemAt(inside([], given, field), { is: "other", what: "is set by the site itself." })]
        : [];
    }),
  );

export const createRecord = Effect.fnUntraced(function* (input: StaffInput<"records.create">) {
  const found = yield* findForRecords(input.collection);
  yield* mayDo(found.whole, "create");
  yield* refuseTheSites(found, input.values);
  yield* write({ changes: [{ change: "create", mine: false, ...input }] });
  return yield* recordAfter(input);
});

const changedSince = (collection: string) =>
  staffRefusal("condition", forStaff.said("record.changed"), { collection });
/** The only condition that these writes have is the version that somebody saw. */
const orChangedSince =
  (collection: string) =>
  <A, E, R>(work: Effect.Effect<A, E | Refusal, R>) =>
    Effect.mapError(work, (error) =>
      error instanceof Refusal && error.code === "condition" ? changedSince(collection) : error,
    );

export const changeRecord = Effect.fnUntraced(function* ({
  version,
  ...input
}: StaffInput<"records.change">) {
  const found = yield* findForRecords(input.collection);
  const collection = found.whole;
  yield* mayDo(collection, "change");
  yield* refuseTheSites(found, input.values);
  yield* write({
    changes: [{ change: "update", mine: false, ...input, if: { version } }],
  }).pipe(orChangedSince(collection.name));
  return yield* recordAfter(input);
});

export const deleteRecord = Effect.fnUntraced(function* ({
  collection: name,
  id,
  version,
  forever,
}: StaffInput<"records.delete">) {
  const { whole: collection } = yield* findForRecords(name);
  yield* mayDo(collection, "delete");
  const seen = version === undefined ? null : { version };
  yield* write({
    changes: [{ change: "delete", collection: name, mine: false, id, if: seen, forever }],
  }).pipe(orChangedSince(name));
  return null;
});

const changedRule = "records.changed_since";

/** Its place, and what no two records share, may belong to somebody else by now. */
export const bringBackRecord = Effect.fnUntraced(function* ({
  collection: name,
  id,
  version,
}: StaffInput<"records.bring_back">) {
  const { batch, guard, sql } = yield* Database;
  const { whole: collection } = yield* findForRecords(name);
  yield* mayDo(collection, "delete");
  const target = { where: { text: "e.id = ?", values: [id] }, account: null };
  const statements = yield* statementsFor(
    yield* (yield* Collections).all,
    [{ change: "bringBack", collection, target, version: crypto.randomUUID() }],
    yield* Clock.currentTimeMillis,
  );
  const isOther =
    version === undefined
      ? []
      : [
          guard(
            changedRule,
            sql.unsafe(
              `SELECT 1 FROM ${identifier(collection.table)} WHERE id = ? AND version <> ?`,
              [id, version],
            ),
          ),
        ];
  yield* batch([...isOther, ...statements]).pipe(
    Effect.catchTag("RuleBroken", (broken) =>
      broken.rule === changedRule ? Effect.fail(changedSince(name)) : orRefuse(broken),
    ),
  );
  return yield* recordAfter({ collection: name, id });
});
