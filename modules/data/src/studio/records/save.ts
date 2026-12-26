import { inside, problemAt, refuseProblems } from "@repo/fields";
import { Database, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { Row } from "../../contract/index.ts";
import type { StaffInput } from "../../contract/staff.ts";
import { orRefuse } from "../../refusals.ts";
import { Collections } from "../../schema/collections.ts";
import { forStaff } from "../../texts/staff/index.ts";
import type { RecordName } from "../../writing/looking.ts";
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

export const changeRecord = Effect.fnUntraced(function* ({
  version,
  ...input
}: StaffInput<"records.change">) {
  const found = yield* findForRecords(input.collection);
  const collection = found.whole;
  yield* mayDo(collection, "change");
  yield* refuseTheSites(found, input.values);
  yield* write({ changes: [{ change: "update", mine: false, ...input, if: { version } }] }).pipe(
    Effect.catchTag("Refusal", (refusal) =>
      Effect.fail(
        refusal.code === "condition"
          ? staffRefusal("condition", forStaff.said("record.changed"), {
              collection: collection.name,
            })
          : refusal,
      ),
    ),
  );
  return yield* recordAfter(input);
});

export const deleteRecord = Effect.fnUntraced(function* ({
  collection: name,
  id,
  forever,
}: StaffInput<"records.delete">) {
  const { whole: collection } = yield* findForRecords(name);
  yield* mayDo(collection, "delete");
  yield* write({
    changes: [{ change: "delete", collection: name, mine: false, id, if: null, forever }],
  });
  return null;
});

/** Its place, and what no two records share, may belong to somebody else by now. */
export const bringBackRecord = Effect.fnUntraced(function* ({ collection: name, id }: RecordName) {
  const { batch } = yield* Database;
  const { whole: collection } = yield* findForRecords(name);
  yield* mayDo(collection, "delete");
  const target = { where: { text: "e.id = ?", values: [id] }, account: null };
  const statements = yield* statementsFor(
    yield* (yield* Collections).all,
    [{ change: "bringBack", collection, target, version: crypto.randomUUID() }],
    yield* Clock.currentTimeMillis,
  );
  yield* batch(statements).pipe(Effect.catchTag("RuleBroken", orRefuse));
  return yield* recordAfter({ collection: name, id });
});
