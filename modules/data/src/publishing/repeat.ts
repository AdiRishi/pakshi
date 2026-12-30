import { permissionOn, type Fields } from "@repo/definition";
import { dayOf } from "@repo/definition/values";
import { decode, keyOf, type StoredValue } from "@repo/fields";
import { Call, checkRights, mayDo, Refusal, staffRefusal } from "@repo/module/runtime";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import { checkContent } from "../checks/content.ts";
import type { StaffInput } from "../contract/staff.ts";
import { mostCopies } from "../contract/staff/content.ts";
import { type Collection, fieldsOf } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import { canonical } from "./changed.ts";
import { copyDraft, newIds } from "./copy-entry.ts";
import {
  type Draft,
  draftsToStore,
  findContent,
  findEntry,
  readEntries,
  storeDrafts,
  unchanged,
  type EntryName,
} from "./draft.ts";
import { leftOutNow } from "./elsewhere.ts";
import { finished } from "./finished.ts";
import { inTheWay } from "./in-the-way.ts";
import { readOnline } from "./online.ts";
import { mostNew, publishReady, type Ready } from "./publish.ts";
import { valuesIn } from "./values-in.ts";

const day = 86_400_000;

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
    languages.map((language) => valuesIn(collection, one, language, languages));
  return {
    revision,
    online,
    most: online.length
      ? Math.min(mostCopies, yield* mostNew(collection, copied, online))
      : mostCopies,
    leavesOut: canonical(allOf(draft)) !== canonical(allOf(copied)),
    dates: decode(
      datesIn(fieldsOf(collection.definition)),
      valuesIn(collection, copied, languages[0], languages),
      { withPrivate: false, whole: false, fileOf: () => undefined },
    ),
  };
});

/** Some days later on the clock of the site. A class at six stays at six when the clocks change. */
function moved(value: StoredValue, days: number, timeZone: string): StoredValue {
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
  const start = valuesIn(collection, copied, known[0], known)[startKey] ?? null;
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
    const idOf = newIds();
    const { shared, ...others } = copyDraft(collection, copied, idOf);
    const dated = Object.entries(shared).map(([key, value]): [string, StoredValue] => [
      key,
      moving.has(key) ? moved(value, days, timeZone) : value,
    ]);
    const draft: Draft = { ...others, shared: Object.fromEntries(dated) };
    return { ...copy, draft, idOf };
  });
  const isUnchanged = (yield* unchanged)(entry, input.revision);
  if (!online.length) return yield* Effect.asVoid(storeDrafts(collection, copies, [isUnchanged]));

  const { revision, parts } = yield* draftsToStore(collection, copies);
  const leftOut = yield* leftOutNow(collection, input.id, copied, online);
  const lacking = online.filter((language) => leftOut.get(language)?.size);
  const ready = yield* Effect.forEach(copies, ({ id, draft, idOf }) => {
    const leavesOut = new Map(
      [...leftOut].map(([language, ids]) => [language, new Set([...ids].map(idOf))]),
    );
    return Effect.map(
      finished(collection, draft, online, { leavesOut }),
      ({ values, guards }): Ready => ({
        collection: name,
        id,
        languages: online,
        revision,
        entry: { draft, live: {}, draft_revision: revision, plan: null, planned: null },
        out: draft,
        values,
        guards,
        lacking,
        isNew: true,
      }),
    );
  });
  for (const one of ready) yield* checkContent(collection, one);
  return yield* publishReady(collection, ready, [isUnchanged, ...parts]).pipe(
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
