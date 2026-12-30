import { inside, problemAt, refuseProblems, textOf } from "@repo/fields";
import { Call, Refusal, staffRefusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { checkRecord } from "../../checks/records.ts";
import type { Row } from "../../contract/index.ts";
import type { StaffInput } from "../../contract/staff.ts";
import { Collections } from "../../schema/collections.ts";
import { forStaff } from "../../texts/staff/index.ts";
import type { Change } from "../../writing/changes.ts";
import { partsFor } from "../../writing/parts-for.ts";
import { saveAll } from "../../writing/parts.ts";
import { staffTarget } from "../../writing/steps.ts";
import { write } from "../../writing/write.ts";
import { findForRecords, mayDo, type Found } from "../find.ts";
import { namingWhatNeeds } from "../still-needed.ts";
import { namingWhatIsFull } from "./no-room.ts";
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

/** Records have no language, so the rule of the site hears the main one. */
const checked = Effect.map(Call, ({ release }) => ({
  source: "studio" as const,
  checkIn: release.definition.languages[0],
}));

export const createRecord = Effect.fnUntraced(function* (input: StaffInput<"records.create">) {
  const found = yield* findForRecords(input.collection);
  yield* mayDo(found.whole, "create");
  yield* refuseTheSites(found, input.values);
  const [saved] = yield* write(
    { changes: [{ change: "create", ...input }] },
    Effect.void,
    yield* checked,
  ).pipe(Effect.catchTag("Refusal", namingWhatIsFull(found.whole, input)));
  return yield* recordAfter(input, textOf(saved?.version));
});

export const changedSince = (collection: string) =>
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
  const [saved] = yield* write(
    { changes: [{ change: "update", ...input, if: { version } }] },
    Effect.void,
    yield* checked,
  ).pipe(
    orChangedSince(collection.name),
    Effect.catchTag("Refusal", namingWhatIsFull(collection, input)),
  );
  return yield* recordAfter(input, textOf(saved?.version));
});

export const deleteRecord = Effect.fnUntraced(function* ({
  collection: name,
  id,
  version,
  forever,
}: StaffInput<"records.delete">) {
  const { whole: collection } = yield* findForRecords(name);
  yield* mayDo(collection, "delete");
  if (collection.staffScope && version === undefined) return yield* changedSince(name);
  const seen = version === undefined ? null : { version };
  yield* write(
    {
      changes: [{ change: "delete", collection: name, id, if: seen, forever }],
    },
    Effect.void,
    { source: "studio" },
  ).pipe(orChangedSince(name), Effect.catchTag("Refusal", namingWhatNeeds(id)));
  return null;
});

/** Its place, and what no two records share, may belong to somebody else by now, and the rule of the site may refuse it. */
export const bringBackRecord = Effect.fnUntraced(function* ({
  collection: name,
  id,
  version,
}: StaffInput<"records.bring_back">) {
  const { whole: collection } = yield* findForRecords(name);
  yield* mayDo(collection, "delete");
  if (collection.staffScope && version === undefined) return yield* changedSince(name);
  const target = { where: staffTarget(collection, id, (yield* Call).staff), account: null };
  const condition = version === undefined ? null : { text: "e.version = ?", values: [version] };
  const again: Change = {
    change: "bringBack",
    collection,
    target,
    condition,
    version: crypto.randomUUID(),
  };
  yield* checkRecord(collection, again, (yield* checked).checkIn);
  const parts = yield* partsFor(yield* Collections.all, [again], yield* Clock.currentTimeMillis);
  yield* saveAll(parts).pipe(orChangedSince(name));
  return yield* recordAfter({ collection: name, id }, again.version);
});
