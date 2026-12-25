import { inside, problemAt, refuseProblems } from "@repo/fields";
import { Call, Database, staffRefusal } from "@repo/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { Row } from "../../contract/index.ts";
import type { StaffInput } from "../../contract/staff.ts";
import { orRefuse } from "../../refusals.ts";
import { Collections } from "../../schema/collections.ts";
import type { Collection } from "../../schema/layout.ts";
import { identifier } from "../../schema/text.ts";
import type { RecordName } from "../../writing/looking.ts";
import { statementsFor } from "../../writing/statements.ts";
import { write } from "../../writing/write.ts";
import { findForRecords, mayDo } from "../find.ts";
import { recordAfter } from "./open.ts";

/** Fields with `readOnly` belong to the site's code. */
const refuseReadOnly = ({ name, fields }: Collection, values: Row) =>
  refuseProblems(
    name,
    Object.keys(values).flatMap((given) => {
      const field = fields.get(given)?.field;
      return field && "readOnly" in field && field.readOnly
        ? [problemAt(inside([], given, field), { is: "other", what: "is set by the site itself." })]
        : [];
    }),
  );

export const createRecord = Effect.fnUntraced(function* (input: StaffInput<"records.create">) {
  const collection = yield* findForRecords(input.collection);
  yield* mayDo(collection, "create");
  yield* refuseReadOnly(collection, input.values);
  yield* write({ changes: [{ change: "create", mine: false, ...input }] });
  return yield* recordAfter(input);
});

export const changeRecord = Effect.fnUntraced(function* ({
  version,
  ...input
}: StaffInput<"records.change">) {
  const collection = yield* findForRecords(input.collection);
  yield* mayDo(collection, "change");
  yield* refuseReadOnly(collection, input.values);
  yield* write({ changes: [{ change: "update", mine: false, ...input, if: { version } }] }).pipe(
    Effect.catchTag("Refusal", (refusal) =>
      Effect.fail(
        refusal.code === "condition"
          ? staffRefusal(
              "condition",
              {
                en: "Somebody else has changed this in the meantime. Open it again to see how.",
                fr: "Quelqu'un d'autre l'a modifié entre-temps. Ouvrez-le à nouveau pour voir.",
              },
              { collection: collection.name },
            )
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

export const markHandled = Effect.fnUntraced(function* ({
  collection: name,
  id,
  handled,
}: StaffInput<"records.mark_handled">) {
  const { sql } = yield* Database;
  const { staff } = yield* Call;
  const collection = yield* findForRecords(name);
  if (collection.definition.made !== "form")
    return yield* staffRefusal(
      "invalid",
      {
        en: "Only what visitors sent with a form can be dealt with.",
        fr: "Seul ce que les visiteurs ont envoyé par un formulaire peut être traité.",
      },
      { collection: name },
    );
  // The colleague who dealt with it first stays the one who did.
  yield* sql.unsafe(
    `UPDATE ${identifier(collection.table)} SET handled_at = ?, handled_by = ?
      WHERE id = ? AND deleted_at IS NULL${handled ? " AND handled_at IS NULL" : ""}`,
    handled ? [yield* Clock.currentTimeMillis, staff?.name ?? "", id] : [null, null, id],
  );
  return yield* recordAfter({ collection: name, id });
});
