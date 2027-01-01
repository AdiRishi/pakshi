import { differsByLanguage, labelOf, permissionOn } from "@repo/definition";
import { loggedFields } from "@repo/fields";
import { Call, Database, isOneOf, type ReadThing, rowsOf, type Thing } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { actionsOn } from "../actions/actions.ts";
import { Draft, type EntryName } from "../publishing/draft.ts";
import { idOf } from "../publishing/from-code.ts";
import { readState } from "../publishing/state.ts";
import { valuesIn } from "../publishing/values-in.ts";
import { readSaved, storedIn } from "../reading/rows.ts";
import { selectionFor } from "../reading/scope.ts";
import { Collections } from "../schema/collections.ts";
import { type Collection, fieldsOf, isContent, type ShownCollection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { clockOf, titleOfValues, titleReader } from "../titles/title.ts";
import { recordColumns } from "./records/show.ts";
import { wordsIn } from "./sheets/columns.ts";

const deleted = forStaff.said("log.deleted");

/** One entry or record for the activity log, also a deleted one that can still come back. */
const thingOf = Effect.fnUntraced(function* ({ collection: name, id }: EntryName) {
  const collections = yield* Collections.forStaff;
  const collection = collections.get(name);
  if (!collection) return null;
  if (!isContent(collection.definition))
    return (yield* readRecords(collection, [id])).get(id) ?? null;
  const found = yield* readContent(collection, id);
  return found && entryOf(collection, id, found);
});

const entryOf = ({ name }: Collection, id: string, found: Pick<Thing, "name" | "fields">) =>
  ({
    ...found,
    kind: "entry",
    collection: name,
    id,
    needs: permissionOn(name, "read"),
    isPersonal: true,
  }) satisfies Thing;

/** Those of these records that are there, by their ID. */
const readRecords = Effect.fnUntraced(function* (
  collection: ShownCollection,
  ids: readonly string[],
) {
  const { sql } = yield* Database;
  const call = yield* Call;
  const { definition } = call.release;
  const access = selectionFor(collection, "e", call);
  const columns = yield* recordColumns(collection, true);
  const rows = yield* readSaved(
    sql`SELECT ${sql.unsafe(columns.text, columns.values)} FROM ${sql(collection.table)} e
      WHERE ${isOneOf(sql, "e.id", ids)} AND e.held_until IS NULL AND ${sql.unsafe(access.text, access.values)}`,
  );
  const fields = fieldsOf(collection.definition);
  const all = rows.map((row) => ({ row, stored: storedIn(collection, row) }));
  const words = yield* wordsIn(
    fields,
    all.map(({ stored }) => stored),
  );
  const collections = yield* Collections.forStaff;
  const readTitle = titleReader(
    collections,
    collection,
    clockOf(definition.languages[0], definition),
  );
  return new Map(
    all.map(({ row, stored }): [string, Thing] => {
      const id = String(row.id);
      const thing = entryOf(collection, id, {
        name: readTitle(row.title),
        fields: {
          ...loggedFields(fields, stored, words),
          "pakshi.deleted": { label: deleted, value: row.deleted_at != null },
        },
      });
      return [id, { ...thing, accountId: row.account_id == null ? null : String(row.account_id) }];
    }),
  );
});

const readEntry = rowsOf(
  Schema.Struct({
    draft: Schema.fromJsonString(Draft),
    deleted_at: Schema.NullOr(Schema.Int),
  }),
);

const readContent = Effect.fnUntraced(function* (collection: ShownCollection, id: string) {
  const { sql } = yield* Database;
  const { definition } = (yield* Call).release;
  const { languages } = definition;
  const [first] = languages;
  const [entry] = yield* readEntry(sql`SELECT draft, deleted_at FROM pakshi_entries
    WHERE collection = ${collection.name} AND id = ${id}`);
  if (!entry) return null;
  const { draft, deleted_at } = entry;
  const all = fieldsOf(collection.definition);
  const inEach = languages.map((language) => ({
    language,
    values: valuesIn(collection, draft, language, languages),
    // What all languages share is written down once.
    fields:
      language === first
        ? all
        : Object.fromEntries(Object.entries(all).filter(([, field]) => differsByLanguage(field))),
  }));
  const words = yield* wordsIn(
    all,
    inEach.map(({ values }) => values),
  );
  const state = yield* readState(collection, id);
  const online = state?.published.map(({ language }) => language) ?? [];
  const collections = yield* Collections.forStaff;
  const title = yield* titleOfValues(
    collections,
    collection.name,
    inEach[0]?.values ?? {},
    first,
    clockOf(first, definition),
  );
  return {
    name:
      collection.definition.made === "single" || !title
        ? labelOf(collection.name, collection.definition)
        : title,
    fields: {
      ...Object.assign(
        {},
        ...inEach.map(({ language, values, fields }) =>
          loggedFields(fields, values, words, {
            path: `${language}.`,
            of: languages.length > 1 && language !== first ? language : "",
          }),
        ),
      ),
      ...Object.fromEntries(
        languages.map((language) => [
          `pakshi.online.${language}`,
          {
            label:
              languages.length > 1
                ? forStaff.said("log.onlineIn", { language: { languages: [language] } })
                : forStaff.said("log.online"),
            value: online.includes(language),
          },
        ]),
      ),
      "pakshi.planned": {
        label: forStaff.said("log.planned"),
        value: state?.scheduled ? { $date: new Date(state.scheduled.at).toISOString() } : null,
      },
      "pakshi.deleted": { label: deleted, value: deleted_at !== null },
    },
  };
});

const readName = Schema.decodeUnknownOption(
  Schema.Struct({
    collection: Schema.String,
    id: Schema.String,
    /** The button that somebody pressed. */
    action: Schema.optionalKey(Schema.String),
    /** They erase it. */
    forever: Schema.optionalKey(Schema.Boolean),
  }),
);
export const entryThing: ReadThing<ThingServices> = Effect.fnUntraced(function* (input) {
  const name = Option.getOrUndefined(readName(input));
  const thing = name && (yield* thingOf(name));
  if (!thing) return null;
  const { handlers } = (yield* Call).release.definition;
  const collection = (yield* Collections.forStaff).get(name.collection);
  if (name.forever && collection)
    return {
      ...thing,
      note: labelOf(collection.name, collection.definition),
      did: "data.staff.did.records.erase",
    };
  if (name.action === undefined) return thing;
  const action =
    collection && actionsOn(collection, handlers).find((one) => one.name === name.action);
  return { ...thing, note: action?.label ?? name.action };
});

const readCopy = Schema.decodeUnknownOption(
  Schema.Struct({ collection: Schema.String, copy: Schema.String }),
);
/** The new entry, which is there only afterwards. */
export const copiedEntryThing: ReadThing<ThingServices> = Effect.fnUntraced(function* (input) {
  const made = Option.getOrUndefined(readCopy(input));
  return made ? yield* thingOf({ collection: made.collection, id: made.copy }) : null;
});

const readCollection = Schema.decodeUnknownOption(Schema.Struct({ collection: Schema.String }));
/** A whole collection: a download of it, or the questions of a form. */
export const collectionThing: ReadThing<ThingServices> = Effect.fnUntraced(function* (input) {
  const { collection: name } = Option.getOrElse(readCollection(input), () => ({ collection: "" }));
  const collection = (yield* Collections.forStaff).get(name);
  return collection ? wholeOf(collection) : null;
});
export const wholeOf = ({ name, definition }: Collection): Thing => ({
  kind: "collection",
  collection: name,
  id: name,
  name: labelOf(name, definition),
  fields: {},
  needs: permissionOn(name, "read"),
});

const readReport = Schema.decodeUnknownOption(Schema.Struct({ name: Schema.String }));
export const reportThing: ReadThing<never> = Effect.fnUntraced(function* (input) {
  const { name } = Option.getOrElse(readReport(input), () => ({ name: "" }));
  const { reports } = (yield* Call).release.definition.handlers;
  const report = reports.find((one) => one.name === name);
  return report
    ? { kind: "report", id: name, name: report.label, needs: report.needs, fields: {} }
    : null;
});

const readChanges = Schema.decodeUnknownOption(
  Schema.Struct({
    changes: Schema.Array(
      Schema.Struct({
        change: Schema.Literals(["create", "update", "upsert", "delete"]),
        collection: Schema.String,
        id: Schema.String,
      }),
    ),
  }),
);
const readDone = Schema.decodeUnknownOption(
  Schema.Array(Schema.NullOr(Schema.Struct({ id: Schema.String }))),
);
const readDraft = Schema.decodeUnknownOption(
  Schema.Struct({
    collection: Schema.String,
    by: Schema.NullOr(
      Schema.Union([Schema.Struct({ id: Schema.String }), Schema.Struct({ key: Schema.String })]),
    ),
  }),
);
/** A draft that the code of a button writes. A new one has its ID only in the answer. */
export const draftThing: ReadThing<ThingServices> = Effect.fnUntraced(function* (input, done) {
  const asked = Option.getOrUndefined(readDraft(input));
  if (!asked) return null;
  const { collection, by } = asked;
  const made = Option.getOrUndefined(readMade(done))?.id;
  const id = made ?? (by ? yield* idOf({ name: collection }, by) : undefined);
  return id === undefined ? null : yield* entryThing({ collection, id });
});
const readMade = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }));

const sentences = {
  create: "data.staff.did.records.create",
  update: "data.staff.did.records.change",
  upsert: "data.staff.did.records.change",
  delete: "data.staff.did.records.delete",
} as const;

/** Each record that the code of a button writes, in the order in which it names them. */
export const recordsThing: ReadThing<ThingServices> = Effect.fnUntraced(function* (input, done) {
  const { changes } = Option.getOrElse(readChanges(input), () => ({ changes: [] }));
  const saved = Option.getOrElse(readDone(done), () => []);
  // An upsert finds the record by other fields, so its ID is known only from the answer.
  const collections = yield* Collections.forStaff;
  const names = changes
    .map((change, index) => ({ ...change, id: saved[index]?.id ?? change.id }))
    // The press of the button has its line. Nobody in Studio could read more about these.
    .filter(({ collection }) => collections.has(collection));
  const found = new Map<string, ReadonlyMap<string, Thing>>();
  for (const [name, some] of Map.groupBy(names, ({ collection }) => collection)) {
    const collection = collections.get(name);
    const ids = some.map(({ id }) => id);
    if (collection && !isContent(collection.definition))
      found.set(name, yield* readRecords(collection, ids));
  }
  return names.map(({ change, collection, id }) => {
    const thing = found.get(collection)?.get(id);
    return thing ? { ...thing, did: sentences[change] } : null;
  });
});

type ThingServices = Exclude<Effect.Services<ReturnType<typeof thingOf>>, Call>;
