import { Accounts } from "@repo/accounts";
import { ownerOf } from "@repo/definition/wire";
import { namedFiles } from "@repo/fields";
import { Files } from "@repo/files";
import {
  Call,
  Database,
  Events,
  log,
  Refusal,
  staffRefusal,
  transaction,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import { checkAction } from "../actions/resume.ts";
import { checkRecord, rowOf } from "../checks/records.ts";
import type { DataInput, Row } from "../contract/index.ts";
import { emit } from "../emit.ts";
import { notifyAbout } from "../forms/notify.ts";
import { currenciesFor } from "../reading/currencies.ts";
import { rightsTo } from "../reading/opened.ts";
import { present, sitePayload } from "../reading/present.ts";
import { checkLinks, checkLinkChanges } from "../reading/references.ts";
import { columnsOf, readSaved, type SavedRow } from "../reading/rows.ts";
import { isStaffWork, seenIn, staffSelection } from "../reading/scope.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import { fieldsOf, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { forStaff } from "../texts/staff/index.ts";
import { pointsInto } from "../titles/references.ts";
import type { Change, NewRecord, Target } from "./changes.ts";
import { partsFor } from "./parts-for.ts";
import { carryOut } from "./parts.ts";
import { type AskedChange, readChange, type WriteSource } from "./read-change.ts";
import { readStored } from "./replacement.ts";
import { targeted } from "./steps.ts";

/** A change needs up to nine statements, and nobody else gets an answer meanwhile. */
const mostAtOnce = 100;

const checkDestination = Effect.fnUntraced(function* (change: Change) {
  const { collection } = change;
  if (!collection.staffScope || change.change !== "create") return;
  const target = change.record.values[collection.staffScope.key];
  const { sql } = yield* Database;
  if (typeof target === "string") {
    const { text, values } = staffSelection(collection, { target }, (yield* Call).staff, "edit");
    if ((yield* sql.unsafe(`SELECT 1 WHERE ${text}`, values)).length) return;
  }
  return yield* staffRefusal("not_found", forStaff.said("gone"), { collection: collection.name });
});

/**
 * Saves all changes or none. What it returns was read in the same transaction, so nothing can fail
 * between saving a record and telling the site about it. `also` has to happen with it.
 */
export const write = Effect.fnUntraced(function* (
  {
    changes,
    ifAccountsActive = [],
    events: own = [],
    withPrivate = false,
  }: Omit<DataInput<"data.write">, "changes"> & { readonly changes: readonly AskedChange[] },
  also: Effect.Effect<unknown, Refusal | SqlError> = Effect.void,
  /**
   * Asks the rule of the site first, in the language of whoever writes. The site's own code isn't
   * asked about what it writes itself.
   */
  { checkIn, source = "site" }: { readonly checkIn?: string; readonly source?: WriteSource } = {},
) {
  const size = changes.length + own.length + ifAccountsActive.length;
  if (size > mostAtOnce)
    return yield* new Refusal({
      code: "too_many",
      message: `A batch can have ${mostAtOnce} changes, events and account checks, and this one has ${size}.`,
      fix: "Split it into several batches.",
    });
  const call = yield* Call;
  const { pressedBy, initiator } = call;
  const record = pressedBy?.record;
  if (record?.scope && changes.length !== 1)
    return yield* staffRefusal("not_allowed", forStaff.said("onlySite"));
  const collections = yield* Collections.all;
  const ready = yield* Effect.forEach(changes, (change) =>
    Effect.flatMap(findCollection(change.collection), (collection) =>
      Effect.map(readChange(collection, change, source), (read) => ({ ...read, collection })),
    ),
  );

  const links = Effect.forEach(
    ready,
    Effect.fnUntraced(function* ({ change, collection }) {
      if (source === "studio") yield* checkDestination(change);
      if (source === "import" || !isStaffWork(call)) return;
      const fields = fieldsOf(collection.definition);
      if (change.change === "create" || change.change === "upsert")
        yield* checkLinks(fields, change.record.values);
      if (change.change !== "update" && change.change !== "upsert") return;
      const touched = Object.fromEntries(
        Object.entries(fields).filter(([name]) => change.edit.fields.includes(name)),
      );
      if (!pointsInto(touched, (to) => !!call.release.definition.collections[to]?.staffScope))
        return;
      const before = yield* readStored(collection, change.target);
      yield* checkLinkChanges(touched, [{ before, after: change.edit.values }]);
    }),
    { discard: true },
  );
  const attachments =
    source === "import"
      ? []
      : ready.flatMap(({ change }) => {
          if (change.change === "delete") return [];
          return namedFiles(change.change === "update" ? change.edit.values : change.record.values);
        });
  const destinations = Effect.gen(function* () {
    if (attachments.length && (yield* (yield* Files).hiddenFromStaff(attachments)).size)
      return yield* staffRefusal("invalid", forStaff.said("gone"));
    yield* links;
  });
  yield* destinations;
  if (checkIn !== undefined)
    for (const { change, collection } of ready) yield* checkRecord(collection, change, checkIn);
  const now = yield* Clock.currentTimeMillis;
  const parts = yield* partsFor(
    collections,
    ready.map(({ change }) => change),
    now,
    source,
  );
  const events = yield* Effect.forEach(ready, ({ change, collection }) =>
    change.change === "create" && collection.definition.made === "form"
      ? submitted(collection, change.record, now)
      : Effect.succeed([]),
  );
  const rows = yield* transaction(
    Effect.gen(function* () {
      for (const { id, verifiedEmail } of ifAccountsActive) {
        const accounts = yield* Accounts;
        if (
          !(yield* accounts.canSignIn(id)) ||
          (verifiedEmail !== undefined &&
            (yield* accounts.findByEmail(verifiedEmail, { proven: true })) !== id)
        )
          return yield* new Refusal({
            code: "condition",
            message: "An account is no longer active or its verified address changed.",
          });
      }
      if (record?.scope && initiator) yield* checkAction(record, initiator);
      yield* destinations;
      yield* carryOut([...parts, ...events.flat()]);
      yield* also;
      yield* Effect.forEach(own, emit, { discard: true });
      return yield* Effect.forEach(ready, (one) =>
        Effect.map(
          one.saved ? readBack(one.collection, one.saved) : Effect.succeed([]),
          (found) => [one, found] as const,
        ),
      );
    }),
  );
  const shown = new Map<SavedRow, Row>();
  for (const [collection, all] of Map.groupBy(rows, ([{ collection }]) => collection)) {
    const own = all.flatMap(([, found]) => found);
    const view = record?.scope ? yield* seenIn(collection, { language: null }) : collection;
    (yield* presentSaved(view, own, withPrivate)).forEach(
      (row, at) => own[at] && shown.set(own[at], row),
    );
  }
  return rows.map(([, [row]]) => (row && shown.get(row)) ?? null);
});

const readBack = Effect.fnUntraced(function* (collection: Collection, saved: Target) {
  const { sql } = yield* Database;
  const { text, values } = targeted(saved);
  return yield* readSaved(
    sql.unsafe(
      `SELECT ${columnsOf(collection, "e", true)} FROM ${identifier(collection.table)} e
        WHERE ${text}`,
      values,
    ),
  );
});

/** The records are saved, so a picture that can't be looked up now is no reason to fail. */
const presentSaved = Effect.fnUntraced(function* (
  collection: Collection,
  rows: readonly SavedRow[],
  withPrivate: boolean,
) {
  const files = yield* Files;
  const { byRight } = yield* rightsTo(collection, rows, { withPrivate: false });
  const currencies = yield* currenciesFor(undefined);
  const all = present(collection, rows, { withPrivate, whole: true, byRight, currencies });
  return yield* all.pipe(
    Effect.retry({ times: 2 }),
    Effect.catchTag("SqlError", (error) =>
      log
        .warning("The files of a saved record could not be read", error)
        .pipe(
          Effect.andThen(all),
          Effect.provideService(Files, { ...files, describe: () => Effect.succeed(new Map()) }),
          Effect.orDie,
        ),
    ),
  );
});

const submitted = Effect.fnUntraced(function* (
  collection: Collection,
  record: NewRecord,
  now: number,
) {
  const [shown] = yield* present(collection, [rowOf(collection, record, now)], sitePayload);
  const { extension, name } = ownerOf(collection.name);
  const events = yield* (yield* Events).save(
    "form.submitted",
    { collection: name, record: shown ?? {} },
    extension,
  );
  return [...events, ...(yield* notifyAbout(collection, record.id))];
});
