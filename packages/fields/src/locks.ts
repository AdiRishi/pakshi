import { type FieldDefinition, type Fields, labelOf, type Permission } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import {
  amountIsUnseen,
  Call,
  fieldIsLocked,
  mayDo,
  type Refusal,
  rightsBehind,
  seesAmounts,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { amountsOf, holdsMoney, isMoney, keptAmounts } from "./money.ts";
import { itemDetails, itemsIn, matchingItem, storedOr } from "./stored/decode.ts";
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

/** What somebody sent for amounts that they don't see, compared with what is there. */
interface Asked {
  readonly fields: Fields;
  readonly given: Values;
  /** What it was, and then where else the same item can be, such as in another language. */
  readonly known: readonly Stored[];
}

/**
 * Puts the amounts back that staff may not see, also inside a list, a section or a text. In a new
 * record, one that is hidden is the default of its field. An amount that they wrote themselves is
 * refused before anything is compared, or the refusals would tell them which one is right.
 */
export const withHiddenAmounts = Effect.fnUntraced(function* (
  fields: Fields,
  given: Values,
  before: Stored,
  elsewhere: readonly Stored[] = [],
) {
  const seesMoney = seesAmounts(yield* Call);
  const refusals: Refusal[] = [];

  const amountOf = (name: string, field: FieldDefinition, value: Json, known: Asked["known"]) => {
    const label = labelOf(name, field);
    const last = [
      ...known.map((stored) => stored[keyOf(name, field)] ?? null),
      storedOr(name, field, {}),
    ];
    const find = (currency?: string) =>
      last
        .flatMap((stored) => amountsOf(field, stored))
        .find(({ $money }) => currency === undefined || $money[1] === currency);
    const read = (amount: Json, currency?: string): Json => {
      if (amount === null) return null;
      if (!isHidden(amount)) {
        if (!seesMoney) refusals.push(fieldIsLocked(name, label));
        return amount;
      }
      const was = find(currency);
      if (!was) refusals.push(amountIsUnseen(name, label));
      return was ?? null;
    };
    if (field.kind !== "price") return read(value);
    if (!Predicate.isObject(value) || Array.isArray(value)) return value;
    // Studio sends a price back as it got it, with an amount in a currency that the site dropped.
    const dropped = new Set(last.flatMap(keptAmounts).map(({ $money }) => $money[1]));
    const amounts = Object.entries(value).filter(
      ([currency]) => field.currencies.includes(currency) || !dropped.has(currency),
    );
    return amounts.length
      ? Object.fromEntries(amounts.map(([currency, one]) => [currency, read(one, currency)]))
      : null;
  };

  const fill = ({ fields, given, known }: Asked): Values =>
    Object.fromEntries(
      Object.entries(given).map(([name, value]): [string, Json] => {
        const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
        return [name, field && holdsMoney(field) ? fillIn(name, field, value, known) : value];
      }),
    );

  function fillIn(name: string, field: FieldDefinition, value: Json, known: Asked["known"]): Json {
    if (isMoney(field)) return amountOf(name, field, value, known);
    const previous = known.map((stored) =>
      matchingItem(itemsIn(field, stored[keyOf(name, field)] ?? null)),
    );
    const fillItem = (item: ReturnType<typeof itemDetails>, given: Values) =>
      fill({ fields: item.fields ?? {}, given, known: previous.map((find) => find(item) ?? {}) });
    if (field.kind === "list" || field.kind === "blocks")
      return Option.match(readRows(value), {
        onNone: () => value,
        onSome: (rows) => rows.map((row) => fillItem(itemDetails(field, row), row)),
      });
    if (field.kind === "group")
      return Predicate.isObject(value) && !Array.isArray(value)
        ? fillItem(itemDetails(field, value), value)
        : value;
    const text = Option.getOrUndefined(readText(value))?.$text;
    if (field.kind !== "richText" || !text) return value;
    const document = changeParts(text.document, ({ type, attrs }) =>
      type === "image"
        ? attrs
        : { ...attrs, values: fillItem(itemDetails(field, attrs), attrs.values) },
    );
    return { $text: { ...text, document } };
  }

  const filled = fill({ fields, given, known: [before, ...elsewhere] });
  const [refused] = refusals;
  return refused ? yield* refused : filled;
});

/**
 * Refuses an amount from somebody who sees none, for what they send without the rest around it.
 * `withHiddenAmounts` does the same for a whole record.
 */
export const refuseUnseenAmounts = Effect.fnUntraced(function* (fields: Fields, given: Values) {
  if (seesAmounts(yield* Call)) return;
  for (const [name, field] of Object.entries(fields))
    if (isMoney(field) && (given[name] ?? null) !== null)
      return yield* fieldIsLocked(name, labelOf(name, field));
});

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
  isLocked: (needs: Permission | undefined, amount: "none" | "new" | "changed") => boolean,
): Locked | undefined {
  for (const [name, field] of Object.entries(fields)) {
    const [was, is] = [storedOr(name, field, before), storedOr(name, field, after)];
    const needs = "changeNeeds" in field ? field.changeNeeds : undefined;
    // What is stored of a price can be in another order, or in a currency that the site has dropped.
    const read = (value: Json) => (isMoney(field) ? amountsOf(field, value) : value);
    const amount = !isMoney(field) ? "none" : amountsOf(field, was).length ? "changed" : "new";
    if (JSON.stringify(read(was)) !== JSON.stringify(read(is)) && isLocked(needs, amount))
      return { name, label: labelOf(name, field) };
    const [itemsBefore, itemsAfter] = [itemsIn(field, was), itemsIn(field, is)];
    if (!itemsBefore.length && !itemsAfter.length) continue;
    const previous = matchingItem(itemsBefore);
    const kept = matchingItem(itemsAfter);
    const pairs = [
      ...itemsAfter.map((item) => [item.fields, previous(item) ?? {}, item.values] as const),
      ...itemsBefore
        .filter((item) => !kept(item))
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
 * holds for the code of their button, and amounts are hidden only from people. With `mayBring`, an
 * amount may be there that wasn't before: `withHiddenAmounts` found it, and nobody wrote it.
 */
export const checkLocked = Effect.fnUntraced(function* (
  fields: Fields,
  before: Stored,
  after: Stored,
  { mayBring = false }: { readonly mayBring?: boolean } = {},
) {
  const rights = yield* rightsBehind;
  if (!rights) return;
  const seesMoney = seesAmounts(yield* Call);
  const locked = findLocked(
    fields,
    before,
    after,
    (needs, amount) =>
      (needs !== undefined && !mayDo(rights, needs)) ||
      (!seesMoney && (amount === "changed" || (amount === "new" && !mayBring))),
  );
  if (locked) return yield* fieldIsLocked(locked.name, locked.label);
});
