import { CurrentAccount } from "@repo/accounts";
import { describeValue, type Scalar, toScalar } from "@repo/fields";
import { Call, Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { comparable } from "../conditions/tests.ts";
import type { DataInput } from "../contract/index.ts";
import { Collections, findCollection } from "../schema/collections.ts";
import { isContent } from "../schema/layout.ts";
import { capacitiesOf, isDuring, mostAt } from "./rules.ts";

/** Nobody knows the most where a reference is empty. */
const readRoom = rowsOf(Schema.Struct({ room: Schema.NullOr(Schema.Finite) }));

/** How much one more record may take. */
export const left = Effect.fnUntraced(function* (input: DataInput<"data.left">) {
  const { sql } = yield* Database;
  const collections = yield* (yield* Collections).all;
  const collection = yield* findCollection(input.collection);
  const { name, definition } = collection;
  const refuse = (message: string, field?: string) =>
    new Refusal({
      code: "invalid",
      message,
      collection: name,
      ...(field === undefined ? undefined : { fields: [field] }),
    });
  const all = capacitiesOf(collections, collection);
  if (!all.length)
    return yield* refuse(`${name} has no capacity, so there is no number of places left.`);
  const rules = input.rule === undefined ? all : all.filter(({ rule }) => rule.name === input.rule);
  if (!rules.length)
    return yield* refuse(
      `The capacity of ${name} has no rule "${input.rule}". Give a rule this name, as in { name: "${input.rule}", max: 10 }.`,
    );

  const names = [
    ...new Set(rules.flatMap(({ place, rule }) => [...place, ...(rule.during ?? [])])),
  ];
  const unknown = Object.keys(input.place).find((field) => !names.includes(field));
  if (unknown !== undefined)
    return yield* refuse(
      `${unknown} doesn't say which place of ${name} is meant. Use ${names.join(", ") || "nothing"}.`,
      unknown,
    );
  const place = new Map<string, Scalar | null>();
  for (const field of names) {
    const given = input.place[field] ?? null;
    const options = comparable(collection, field);
    const isOpen = rules.every(
      ({ rule }) => !rule.during?.includes(field) && Number.isFinite(rule.max),
    );
    if (given === null && isOpen && options?.kind === "reference") {
      place.set(field, null);
      continue;
    }
    const value = options && toScalar(options, given);
    if (value === undefined)
      return yield* refuse(
        `left needs ${name}.${field}: ${options ? describeValue(options) : "a value"}.`,
        field,
      );
    place.set(field, value);
  }

  const now = yield* Clock.currentTimeMillis;
  // What the visitor holds while they pay never stands in their own way.
  const { visitor } = yield* Call;
  const account = visitor ? yield* (yield* CurrentAccount).id : null;
  const mine = JSON.stringify([account, visitor?.guest ?? null].filter((one) => one !== null));

  const counted = rules.filter(
    ({ place: needed }) => !needed.some((field) => place.get(field) === null),
  );
  const questions = counted.map((capacity) => {
    const { rule, table, value, takes, amount } = capacity;
    // Each value of the place is a column of `p`, so that the text can name it more than once.
    const wanted = [...capacity.place, ...(rule.during ?? [])];
    const from = `WITH p AS MATERIALIZED (SELECT ? AS now, ? AS mine${wanted.map((_, index) => `, ? AS v${index}`).join("")})`;
    const asked = (field: string) => `p.v${wanted.indexOf(field)}`;
    const most = mostAt(collections, collection, rule, asked);
    const there = [
      takes("e"),
      ...capacity.place.map((field) => `${value(field, "e")} = ${asked(field)}`),
      ...(isContent(definition)
        ? []
        : [
            `e.held_until IS NULL OR (e.held_until > p.now
              AND e.held_by NOT IN (SELECT value FROM json_each(p.mine)))`,
          ]),
    ];
    const taken = (tests: readonly string[]) =>
      `(SELECT coalesce(sum(${amount("e")}), 0) FROM ${table} e
        WHERE ${[...there, ...tests].map((test) => `(${test})`).join(" AND ")})`;
    const values = [now, mine, ...wanted.map((field) => place.get(field) ?? null)];
    if (!rule.during)
      return sql.unsafe<object>(`${from} SELECT ${most} - ${taken([])} AS room FROM p`, values);
    const [starts, ends] = rule.during;
    return sql.unsafe<object>(
      `${from}, moments AS (SELECT ${asked(starts)} AS at FROM p
          UNION SELECT ${value(starts, "e")} FROM p, ${table} e
          WHERE ${[...there, `${value(starts, "e")} > ${asked(starts)}`, `${value(starts, "e")} < ${asked(ends)}`].map((test) => `(${test})`).join(" AND ")})
        SELECT min(${most} - ${taken([isDuring(capacity, "e")])}) AS room FROM p, moments`,
      values,
    );
  });
  const rooms = yield* Effect.forEach(questions, (question) =>
    Effect.map(readRoom(question), ([row]) => Math.max(0, row?.room ?? 0)),
  );
  if (rooms.includes(0)) return 0;
  // One rule can count lessons and another the people in them. A record says how many people it
  // brings, so that is the number that helps, once every rule has room for one more.
  const byAmount = rooms.filter((_, index) => counted[index]?.rule.counts !== undefined);
  return Math.floor(Math.min(...(byAmount.length ? byAmount : rooms), Number.MAX_SAFE_INTEGER));
});
