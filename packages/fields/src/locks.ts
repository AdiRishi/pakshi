import { type FieldDefinition, type Fields, labelOf } from "@repo/definition";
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
import * as Equal from "effect/Equal";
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

type LinkTest = (collection: string, id: string) => boolean;

/** The stored item with the same ID owns the hidden values, even after a reorder. */
interface Asked {
  readonly fields: Fields;
  readonly given: Values;
  /** What it was, and then where else the same item can be, such as in another language. */
  readonly known: readonly Stored[];
}

/**
 * Puts unseen amounts and references back inside a list, a section or a text. In a new
 * record, one that is hidden is the default of its field. An amount that they wrote themselves is
 * refused before anything is compared, or the refusals would tell them which one is right.
 */
export const withHiddenValues = Effect.fnUntraced(function* (
  fields: Fields,
  given: Values,
  before: Stored,
  canReplace?: LinkTest,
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
        return [
          name,
          field && (canReplace || holdsMoney(field)) ? fillIn(name, field, value, known) : value,
        ];
      }),
    );

  function fillIn(name: string, field: FieldDefinition, value: Json, known: Asked["known"]): Json {
    if (field.kind === "reference" && canReplace) {
      const was = storedOr(name, field, known[0] ?? {});
      const hidden = (id: Json) => typeof id === "string" && !canReplace(field.to, id);
      if (!Array.isArray(was)) {
        if (!hidden(was)) return value;
        if (value !== null) refusals.push(fieldIsLocked(name, labelOf(name, field)));
        return was;
      }
      if (!was.some(hidden) || (value !== null && !Array.isArray(value))) return value;
      const next: Json[] = [...(value ?? [])];
      for (const [index, id] of was.entries()) {
        if (!hidden(id)) continue;
        if (next.includes(id)) refusals.push(fieldIsLocked(name, labelOf(name, field)));
        next.splice(index, 0, id);
      }
      return next;
    }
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
 * `withHiddenValues` does the same for a whole record.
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

/** Compares stored values by item ID, including items that were removed. */
function findLocked(
  fields: Fields,
  before: Stored,
  after: Stored,
  isLocked: (field: FieldDefinition, was: Json, is: Json) => boolean,
): Locked | undefined {
  for (const [name, field] of Object.entries(fields)) {
    const [was, is] = [storedOr(name, field, before), storedOr(name, field, after)];
    if (isLocked(field, was, is)) return { name, label: labelOf(name, field) };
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

/** Existing hidden links must stay in their item. A deleted target can be removed but never selected. */
export const changesHiddenLinks = (
  fields: Fields,
  before: Stored,
  after: Stored,
  { canReplace, canReference }: { readonly canReplace: LinkTest; readonly canReference: LinkTest },
) =>
  !!findLocked(fields, before, after, (field, was, is) => {
    if (field.kind !== "reference" || Equal.equals(was, is)) return false;
    const denied = (value: Json, allowed: LinkTest) =>
      [value].flat().filter((id) => typeof id === "string" && !allowed(field.to, id));
    return !Equal.equals(denied(was, canReplace), denied(is, canReference));
  });

/**
 * Refuses what the member of staff behind this may not change. What a field says in `changeNeeds` also
 * holds for the code of their button, and amounts are hidden only from people. With `mayBring`, an
 * amount may be there that wasn't before: `withHiddenValues` found it, and nobody wrote it.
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
  const locked = findLocked(fields, before, after, (field, was, is) => {
    const needs = "changeNeeds" in field ? field.changeNeeds : undefined;
    const hidden = !seesMoney && isMoney(field) && (!mayBring || amountsOf(field, was).length > 0);
    if (!hidden && (needs === undefined || mayDo(rights, needs))) return false;
    // What is stored of a price can be in another order, or in a currency that the site dropped.
    const read = (value: Json) => (isMoney(field) ? amountsOf(field, value) : value);
    return JSON.stringify(read(was)) !== JSON.stringify(read(is));
  });
  if (locked) return yield* fieldIsLocked(locked.name, locked.label);
});
