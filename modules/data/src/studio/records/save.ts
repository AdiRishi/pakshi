import { inside, problemAt, refuseProblems } from "@repo/fields";
import { Database, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { Row } from "../../contract/index.ts";
import type { StaffInput } from "../../contract/staff.ts";
import { orRefuse } from "../../refusals.ts";
import { Collections } from "../../schema/collections.ts";
import type { Collection } from "../../schema/layout.ts";
import { forStaff } from "../../texts/staff/index.ts";
import type { RecordName } from "../../writing/looking.ts";
import { statementsFor } from "../../writing/statements.ts";
import { write } from "../../writing/write.ts";
import { findForRecords, mayDo } from "../find.ts";
import { recordAfter } from "./open.ts";

/** Fields that staff only read, or never see, belong to the site's code. */
const refuseTheSites = Effect.fnUntraced(function* ({ name }: Collection, values: Row) {
  // As the site wrote it, because the collection that staff get has no hidden field to find here.
  const fields = (yield* (yield* Collections).all).get(name)?.fields;
  return yield* refuseProblems(
    name,
    Object.keys(values).flatMap((given) => {
      const field = fields?.get(given)?.field;
      return field && "staff" in field && (field.staff === "read" || field.staff === "hidden")
        ? [problemAt(inside([], given, field), { is: "other", what: "is set by the site itself." })]
        : [];
    }),
  );
});

export const createRecord = Effect.fnUntraced(function* (input: StaffInput<"records.create">) {
  const collection = yield* findForRecords(input.collection);
  yield* mayDo(collection, "create");
  yield* refuseTheSites(collection, input.values);
  yield* write({ changes: [{ change: "create", mine: false, ...input }] });
  return yield* recordAfter(input);
});

export const changeRecord = Effect.fnUntraced(function* ({
  version,
  ...input
}: StaffInput<"records.change">) {
  const collection = yield* findForRecords(input.collection);
  yield* mayDo(collection, "change");
  yield* refuseTheSites(collection, input.values);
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
  const collection = yield* findForRecords(name);
  yield* mayDo(collection, "delete");
  yield* write({
    changes: [{ change: "delete", collection: name, mine: false, id, if: null, forever }],
  });
  return null;
});

/** Its place, and what no two records share, may belong to somebody else by now. */
export const bringBackRecord = Effect.fnUntraced(function* ({ collection: name, id }: RecordName) {
  const { batch } = yield* Database;
  const collection = yield* findForRecords(name);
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
