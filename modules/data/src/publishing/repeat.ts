import { permissionOn, type Fields } from "@repo/definition";
import { dayOf } from "@repo/definition/values";
import type { Json } from "@repo/definition/wire";
import { decode, keyOf } from "@repo/fields";
import { Call, checkRights, Database, mayDo, Refusal, staffRefusal } from "@repo/module/runtime";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import type { StaffInput } from "../contract/staff.ts";
import { mostCopies } from "../contract/staff/content.ts";
import { type Collection, fieldsOf } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { canonical } from "./changed.ts";
import { copyDraft } from "./copy-entry.ts";
import {
  Draft,
  draftsToStore,
  findContent,
  findEntry,
  readEntries,
  storeDrafts,
  unchanged,
  type EntryName,
} from "./draft.ts";
import { finished } from "./finished.ts";
import { inTheWay } from "./in-the-way.ts";
import { mostNew, publishReady, type Ready } from "./publish.ts";
import { valuesIn } from "./values-in.ts";

const DraftText = Schema.fromJsonString(Draft);
const day = 86_400_000;

/**
 * What visitors see now, as a draft. Each language is as it was when it last went online, and what
 * all of them share goes online with any of them.
 */
const readOnline = Effect.fnUntraced(function* (
  { collection, id }: EntryName,
  languages: readonly string[],
) {
  const { sql } = yield* Database;
  const shared = "";
  const versions = yield* SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ language: Schema.String, draft: DraftText }),
    execute: () => sql`SELECT l.value AS language, v.draft
      FROM json_each(${JSON.stringify([shared, ...languages])}) l CROSS JOIN pakshi_versions v
      ON v.collection = ${collection} AND v.entry = ${id} AND v.number = (
        SELECT max(number) FROM pakshi_versions o
        WHERE o.collection = ${collection} AND o.entry = ${id} AND o.published_at IS NOT NULL
          AND (l.value = ${shared} OR EXISTS (
            SELECT 1 FROM json_each(o.languages) p WHERE p.value = l.value)))`,
  })().pipe(Effect.catchTag("SchemaError", Effect.die));
  const draftOf = new Map(versions.map(({ language, draft }) => [language, draft]));
  return {
    shared: draftOf.get(shared)?.shared ?? {},
    languages: Object.fromEntries(
      languages.map((language) => [language, draftOf.get(language)?.languages[language] ?? {}]),
    ),
    seo: {},
  } satisfies Draft;
});

/**
 * What the copies of an entry say, and the languages in which they go online. Somebody who may not
 * publish makes drafts of the draft.
 */
const findOriginal = Effect.fnUntraced(function* (collection: Collection, entry: EntryName) {
  const { staff } = yield* Call;
  const { draft, live, revision } = yield* findEntry(entry);
  const online = mayDo(staff, permissionOn(collection.name, "publish")) ? Object.keys(live) : [];
  return {
    online,
    revision,
    draft,
    copied: online.length ? yield* readOnline(entry, online) : draft,
  };
});

/** The fields with a day, which is the same in every language. */
const datesIn = (fields: Fields): Fields =>
  Object.fromEntries(
    Object.entries(fields).filter(([, { kind }]) => kind === "date" || kind === "datetime"),
  );

/** What somebody has to know before they repeat an entry. */
export const describeRepeat = Effect.fnUntraced(function* (entry: EntryName) {
  const collection = yield* findContent(entry.collection);
  const { online, revision, draft, copied } = yield* findOriginal(collection, entry);
  const { languages } = (yield* Call).release.definition;
  const allOf = (one: Draft) =>
    languages.map((language) => valuesIn(collection, one, language, languages[0]));
  return {
    revision,
    online,
    most: online.length
      ? Math.min(mostCopies, yield* mostNew(collection, copied, online))
      : mostCopies,
    leavesOut: canonical(allOf(draft)) !== canonical(allOf(copied)),
    dates: decode(
      datesIn(fieldsOf(collection.definition)),
      valuesIn(collection, copied, languages[0], languages[0]),
      { withPrivate: false, whole: false, fileOf: () => undefined },
    ),
  };
});

/** Some days later on the clock of the site. A class at six stays at six when the clocks change. */
function moved(value: Json, days: number, timeZone: string): Json {
  if (Predicate.isNumber(value))
    return DateTime.toEpochMillis(
      DateTime.add(DateTime.makeZonedUnsafe(value, { timeZone }), { days }),
    );
  if (!Predicate.isString(value)) return value;
  return DateTime.formatIsoDateUtc(DateTime.add(DateTime.makeUnsafe(value), { days }));
}

/**
 * Copies an entry to other days, all or none. If it is online, the copies take what visitors see and
 * go online with it. Those that are there already, from a call whose answer got lost, stay as they are.
 */
export const repeat = Effect.fn("data.repeat")(function* (input: StaffInput<"content.repeat">) {
  const collection = yield* findContent(input.collection);
  const { name } = collection;
  const { staff, release } = yield* Call;
  const { timeZone, languages: known } = release.definition;
  const entry = { collection: name, id: input.id };
  const there = yield* readEntries(
    name,
    input.copies.map(({ id }) => id),
  );
  const missing = input.copies.filter(({ id }) => !there.has(id));
  if (!missing.length) return;

  const { online, copied } = yield* findOriginal(collection, entry);
  if (staff && online.length) yield* checkRights(staff, permissionOn(name, "publish"));
  const dates = datesIn(fieldsOf(collection.definition));
  const keys = new Map(
    [input.start, ...input.moving].flatMap((one) =>
      dates[one] ? [[one, keyOf(one, dates[one])] as const] : [],
    ),
  );
  const startKey = keys.get(input.start) ?? "";
  const start = valuesIn(collection, copied, known[0], known[0])[startKey] ?? null;
  if (start === null)
    return yield* new Refusal({
      code: "invalid",
      message: `${name} has no date "${input.start}" to repeat this entry by.`,
      collection: name,
      fields: [input.start],
    });
  const from = Predicate.isString(start) ? start : dayOf(Number(start), timeZone);
  const moving = new Set(keys.values());

  const copies = missing.map((copy) => {
    const days = Math.round((Date.parse(copy.day) - Date.parse(from)) / day);
    const { shared, ...others } = copyDraft(collection, copied);
    const dated = Object.entries(shared).map(([key, value]): [string, Json] => [
      key,
      moving.has(key) ? moved(value, days, timeZone) : value,
    ]);
    const draft: Draft = { ...others, shared: Object.fromEntries(dated) };
    return { ...copy, draft };
  });
  const isUnchanged = (yield* unchanged)(entry, input.revision);
  if (!online.length) return yield* Effect.asVoid(storeDrafts(collection, copies, [isUnchanged]));

  const { revision, statements } = yield* draftsToStore(collection, copies);
  const ready = yield* Effect.forEach(copies, ({ id, draft }) =>
    Effect.map(finished(collection, draft, online), (values): Ready => ({
      collection: name,
      id,
      languages: online,
      revision,
      entry: { draft, live: {} },
      out: draft,
      values,
      isNew: true,
    })),
  );
  return yield* publishReady(collection, ready, [isUnchanged, ...statements]).pipe(
    Effect.catchTag("SlugTaken", ({ refusal }) => Effect.fail(refusal)),
    Effect.catchTag("Refusal", (refusal) =>
      refusal.code === "full"
        ? Effect.flatMap(whichIsFull(collection, copies, ready, refusal), Effect.fail)
        : Effect.fail(refusal),
    ),
  );
});

/** Says which day has no place, and who has it. */
const whichIsFull = Effect.fnUntraced(function* (
  collection: Collection,
  copies: StaffInput<"content.repeat">["copies"],
  ready: readonly Ready[],
  refusal: Refusal,
) {
  for (const [at, { id, values }] of ready.entries()) {
    const named = yield* inTheWay(collection, id, values, refusal);
    const copy = copies[at];
    if (named === refusal || !copy) continue;
    const { code, collection: name, message, says = message, rule, fields } = named;
    return staffRefusal(
      code,
      [
        forStaff.said("repeat.stopped", {
          day: { day: Date.parse(copy.day), timeZone: "UTC" },
        }),
        says,
      ],
      { ...(name && { collection: name }), ...(rule && { rule }), ...(fields && { fields }) },
    );
  }
  return refusal;
});
