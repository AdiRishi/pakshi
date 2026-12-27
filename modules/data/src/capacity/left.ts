import { CurrentAccount } from "@repo/accounts";
import { describeValue, type Scalar, toScalar } from "@repo/fields";
import { Call, Refusal } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { comparable } from "../conditions/tests.ts";
import type { DataInput } from "../contract/index.ts";
import { Collections, findCollection, type SiteCollections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { remaining } from "./remaining.ts";
import { capacitiesOf, type Capacity } from "./rules.ts";

const invalid = ({ name }: Collection, message: string, field?: string) =>
  new Refusal({
    code: "invalid",
    message,
    collection: name,
    ...(field !== undefined && { fields: [field] }),
  });

/** The rules that somebody asks about. */
const chooseRules = Effect.fnUntraced(function* (
  collections: SiteCollections,
  collection: Collection,
  name: string | undefined,
) {
  const all = capacitiesOf(collections, collection);
  if (!all.length)
    return yield* invalid(
      collection,
      `${collection.name} has no capacity, so there is no number of places left.`,
    );
  const rules = name === undefined ? all : all.filter(({ rule }) => rule.name === name);
  if (!rules.length)
    return yield* invalid(
      collection,
      `The capacity of ${collection.name} has no rule "${name}". Give a rule this name, as in { name: "${name}", max: 10 }.`,
    );
  return rules;
});

/** A value for each field that a rule looks at. It is `null` where any place is meant. */
const readPlace = Effect.fnUntraced(function* (
  collection: Collection,
  rules: readonly Capacity[],
  given: DataInput<"data.left">["place"],
) {
  const { name } = collection;
  const names = [
    ...new Set(rules.flatMap(({ place, rule }) => [...place, ...(rule.during ?? [])])),
  ];
  const unknown = Object.keys(given).find((field) => !names.includes(field));
  if (unknown !== undefined)
    return yield* invalid(
      collection,
      `${unknown} doesn't say which place of ${name} is meant. Use ${names.join(", ") || "nothing"}.`,
      unknown,
    );
  const place = new Map<string, Scalar | null>();
  for (const field of names) {
    const wanted = given[field] ?? null;
    const options = comparable(collection, field);
    const isOpen = rules.every(
      ({ rule }) => !rule.during?.includes(field) && Number.isFinite(rule.max),
    );
    if (wanted === null && isOpen && options?.kind === "reference") {
      place.set(field, null);
      continue;
    }
    const value = options && toScalar(options, wanted, collection.mainLanguage);
    if (value === undefined)
      return yield* invalid(
        collection,
        `left needs ${name}.${field}: ${options ? describeValue(options) : "a value"}.`,
        field,
      );
    place.set(field, value);
  }
  return place;
});

/** How much one more record may take. */
export const left = Effect.fnUntraced(function* (input: DataInput<"data.left">) {
  const collections = yield* Collections.all;
  const collection = yield* findCollection(input.collection);
  const rules = yield* chooseRules(collections, collection, input.rule);
  const place = yield* readPlace(collection, rules, input.place);
  const counted = rules.filter(
    ({ place: needed }) => !needed.some((field) => place.get(field) === null),
  );
  const { visitor } = yield* Call;
  const account = visitor ? yield* (yield* CurrentAccount).id : null;
  const mine = JSON.stringify([account, visitor?.guest ?? null].filter((one) => one !== null));
  const now = yield* Clock.currentTimeMillis;
  const rooms = yield* Effect.forEach(counted, (capacity) => {
    const fields = [...capacity.place, ...(capacity.rule.during ?? [])];
    return remaining(
      capacity,
      fields.map((field) => place.get(field) ?? null),
      { now, mine },
    );
  });
  if (rooms.some((room) => room <= 0)) return 0;
  // One rule can count lessons and another the people in them. A record says how many people it
  // brings, so that is the number that helps, once every rule has room for one more.
  const byAmount = rooms.filter((_, index) => counted[index]?.rule.counts !== undefined);
  return Math.floor(Math.min(...(byAmount.length ? byAmount : rooms), Number.MAX_SAFE_INTEGER));
});
