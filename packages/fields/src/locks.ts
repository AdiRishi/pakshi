import { type FieldDefinition, type Fields, labelOf, type Permission } from "@repo/definition";
import type { Json, WireMoney } from "@repo/definition/wire";
import { Call, fieldIsLocked, mayDo, rightsBehind, seesAmounts } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { amountsOf, holdsMoney, isMoney } from "./money.ts";
import { insideOf, itemsIn, storedOr } from "./stored/decode.ts";
import { keyOf } from "./stored/keys.ts";
import type { Stored, Values } from "./stored/values.ts";
import { changeParts } from "./text/rich-text.ts";

const readRows = Schema.decodeUnknownOption(Schema.Array(Schema.JsonObject));
const readText = Schema.decodeUnknownOption(
  Schema.Struct({
    $text: Schema.StructWithRest(Schema.Struct({ document: Schema.Json }), [
      Schema.Record(Schema.String, Schema.Json),
    ]),
  }),
);
const readAmount = Schema.decodeUnknownOption(
  Schema.Struct({ $money: Schema.NullOr(Schema.Tuple([Schema.Int, Schema.String])) }),
);

/** Whoever may not see an amount sends this back for one that they didn't touch. */
const isHidden = (value: Json | undefined) =>
  Option.exists(readAmount(value), ({ $money }) => $money === null);

/** A price as it was sent, with each amount that is hidden as it was. One that was changed stays. */
function withHiddenPrices(given: Json, was: readonly WireMoney[]): Json {
  if (!Predicate.isObject(given) || Array.isArray(given)) return given;
  const amounts = Object.entries(given).flatMap(([currency, amount]): [string, Json][] => {
    if (!isHidden(amount)) return [[currency, amount]];
    const before = was.find(({ $money }) => $money[1] === currency);
    return before ? [[currency, before]] : [];
  });
  return amounts.length ? Object.fromEntries(amounts) : null;
}

/** What one item of a list, a section or a block had, by its ID. A new one had nothing. */
const itemWith = (items: ReturnType<typeof itemsIn>, id: Json | undefined): Stored =>
  items.find((item) => item.id !== "" && item.id === id)?.values ?? {};

/**
 * What staff sent, with the amounts that they may not see as they were, also inside a list, a
 * section or a text.
 */
export const withHiddenAmounts = (fields: Fields, given: Values, before: Stored): Values =>
  Object.fromEntries(
    Object.entries(given).map(([name, value]): [string, Json] => {
      const field = fields[name];
      return [name, field ? withHiddenIn(field, value, before[keyOf(name, field)] ?? null) : value];
    }),
  );

function withHiddenIn(field: FieldDefinition, value: Json, was: Json): Json {
  if (!holdsMoney(field)) return value;
  const items = itemsIn(field, was);
  switch (field.kind) {
    case "price":
      return withHiddenPrices(value, amountsOf(field, was));
    case "list":
    case "blocks":
      return Option.match(readRows(value), {
        onNone: () => value,
        onSome: (rows) =>
          rows.map((row) =>
            withHiddenAmounts(insideOf(field, row), row, itemWith(items, row["id"])),
          ),
      });
    case "richText":
      return Option.match(readText(value), {
        onNone: () => value,
        onSome: ({ $text }) => ({
          $text: {
            ...$text,
            document: changeParts($text.document, ({ type, attrs }) => {
              if (type === "image") return attrs;
              const inside = field.blocks?.[attrs.block] ?? {};
              return {
                ...attrs,
                values: withHiddenAmounts(inside, attrs.values, itemWith(items, attrs.id)),
              };
            }),
          },
        }),
      });
    default:
      return isHidden(value) ? (amountsOf(field, was)[0] ?? null) : value;
  }
}

interface Locked {
  readonly name: string;
  readonly label: string;
}

/**
 * The first field that is different and that this member of staff may not change: an amount without
 * "payments.read", or one that says in `changeNeeds` what it takes. An item that goes takes its values
 * with it. Both sides are stored values.
 */
function findLocked(
  fields: Fields,
  before: Stored,
  after: Stored,
  isLocked: (needs: Permission | undefined, isMoney: boolean) => boolean,
): Locked | undefined {
  for (const [name, field] of Object.entries(fields)) {
    const [was, is] = [storedOr(name, field, before), storedOr(name, field, after)];
    const needs = "changeNeeds" in field ? field.changeNeeds : undefined;
    // What is stored of a price can be in another order, or in a currency that the site has dropped.
    const read = (value: Json) => JSON.stringify(isMoney(field) ? amountsOf(field, value) : value);
    if (isLocked(needs, isMoney(field)) && read(was) !== read(is))
      return { name, label: labelOf(name, field) };
    const [itemsBefore, itemsAfter] = [itemsIn(field, was), itemsIn(field, is)];
    const kept = new Set(itemsAfter.map(({ id }) => id));
    const pairs = [
      ...itemsAfter.map(
        (item) => [item.fields, itemWith(itemsBefore, item.id), item.values] as const,
      ),
      ...itemsBefore
        .filter(({ id }) => !kept.has(id))
        .map((item) => [item.fields, item.values, {}] as const),
    ];
    for (const [inside, had, has] of pairs) {
      const locked = findLocked(inside, had, has, isLocked);
      if (locked) return { name, label: locked.label };
    }
  }
  return undefined;
}

/**
 * Refuses what the member of staff behind this may not change. What a field says in `changeNeeds` also
 * holds for the code of their button, and amounts are hidden only from people.
 */
export const checkLocked = Effect.fnUntraced(function* (
  fields: Fields,
  before: Stored,
  after: Stored,
) {
  const rights = yield* rightsBehind;
  if (!rights) return;
  const seesMoney = seesAmounts(yield* Call);
  const locked = findLocked(
    fields,
    before,
    after,
    (needs, isMoney) => (needs !== undefined && !mayDo(rights, needs)) || (isMoney && !seesMoney),
  );
  if (locked) return yield* fieldIsLocked(locked.name, locked.label);
});
