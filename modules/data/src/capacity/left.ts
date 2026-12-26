import { CurrentAccount } from "@repo/accounts";
import { describeValue, type Scalar, toScalar } from "@repo/fields";
import { Call, Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { comparable } from "../conditions/tests.ts";
import type { DataInput } from "../contract/index.ts";
import { Collections, findCollection, type SiteCollections } from "../schema/collections.ts";
import { type Collection, isContent } from "../schema/layout.ts";
import { capacitiesOf, type Capacity, isDuring, mostAt } from "./rules.ts";

const invalid = ({ name }: Collection, message: string, field?: string) =>
  new Refusal({
    code: "invalid",
    message,
    collection: name,
    ...(field !== undefined && { fields: [field] }),
  });

/** Nobody knows the most where a reference is empty. */
const readRoom = rowsOf(Schema.Struct({ room: Schema.NullOr(Schema.Finite) }));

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

/** What one rule still lets in at a place. */
const roomIn = Effect.fnUntraced(function* (
  collections: SiteCollections,
  collection: Collection,
  capacity: Capacity,
  place: ReadonlyMap<string, Scalar | null>,
) {
  const { sql } = yield* Database;
  const now = yield* Clock.currentTimeMillis;
  // What the visitor holds while they pay never stands in their own way.
  const { visitor } = yield* Call;
  const account = visitor ? yield* (yield* CurrentAccount).id : null;
  const mine = JSON.stringify([account, visitor?.guest ?? null].filter((one) => one !== null));

  const { rule, table, value, takes, amount } = capacity;
  // Each value of the place is a column of `p`, so that the text can name it more than once.
  const wanted = [...capacity.place, ...(rule.during ?? [])];
  const from = `WITH p AS MATERIALIZED (SELECT ? AS now, ? AS mine${wanted.map((_, index) => `, ? AS v${index}`).join("")})`;
  const asked = (field: string) => `p.v${wanted.indexOf(field)}`;
  const most = mostAt(collections, collection, rule, asked);
  const there = [
    takes("e"),
    ...capacity.place.map((field) => `${value(field, "e")} = ${asked(field)}`),
    ...(isContent(collection.definition)
      ? []
      : [
          `e.held_until IS NULL OR (e.held_until > p.now
            AND e.held_by NOT IN (SELECT value FROM json_each(p.mine)))`,
        ]),
  ];
  const all = (tests: readonly string[]) => tests.map((test) => `(${test})`).join(" AND ");
  const taken = (tests: readonly string[]) =>
    `(SELECT coalesce(sum(${amount("e")}), 0) FROM ${table} e WHERE ${all([...there, ...tests])})`;
  const values = [now, mine, ...wanted.map((field) => place.get(field) ?? null)];
  const read = (rest: string) => readRoom(sql.unsafe<object>(`${from}${rest}`, values));
  if (!rule.during) {
    const [row] = yield* read(` SELECT ${most} - ${taken([])} AS room FROM p`);
    return Math.max(0, row?.room ?? 0);
  }
  const [starts, ends] = rule.during;
  const start = value(starts, "e");
  // The most are there at the start, or when another one begins in between.
  const [row] = yield* read(`, moments AS (SELECT ${asked(starts)} AS at FROM p
      UNION SELECT ${start} FROM p, ${table} e
      WHERE ${all([...there, `${start} > ${asked(starts)}`, `${start} < ${asked(ends)}`])})
    SELECT min(${most} - ${taken([isDuring(capacity, "e")])}) AS room FROM p, moments`);
  return Math.max(0, row?.room ?? 0);
});

/** How much one more record may take. */
export const left = Effect.fnUntraced(function* (input: DataInput<"data.left">) {
  const collections = yield* (yield* Collections).all;
  const collection = yield* findCollection(input.collection);
  const rules = yield* chooseRules(collections, collection, input.rule);
  const place = yield* readPlace(collection, rules, input.place);
  const counted = rules.filter(
    ({ place: needed }) => !needed.some((field) => place.get(field) === null),
  );
  const rooms = yield* Effect.forEach(counted, (capacity) =>
    roomIn(collections, collection, capacity, place),
  );
  if (rooms.includes(0)) return 0;
  // One rule can count lessons and another the people in them. A record says how many people it
  // brings, so that is the number that helps, once every rule has room for one more.
  const byAmount = rooms.filter((_, index) => counted[index]?.rule.counts !== undefined);
  return Math.floor(Math.min(...(byAmount.length ? byAmount : rooms), Number.MAX_SAFE_INTEGER));
});
