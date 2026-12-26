import { type Fields, labelOf, type Permission } from "@repo/definition";
import type { Json, WireMoney } from "@repo/definition/wire";
import { Call, fieldIsLocked, mayDo, rightsBehind, seesAmounts } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { amountsOf, isMoney } from "./money.ts";
import { storedOr } from "./stored/decode.ts";
import { keyOf } from "./stored/keys.ts";
import type { Stored, Values } from "./stored/values.ts";

const readRows = Schema.decodeUnknownOption(Schema.Array(Schema.JsonObject));
const rowsOf = (value: Json | undefined) => Option.getOrElse(readRows(value), () => []);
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

const itemWith = (value: Json | undefined, id: Json | undefined) =>
  rowsOf(value).find((item) => id !== undefined && item["id"] === id) ?? {};

/**
 * What staff sent, with the amounts that they may not see as they were. The items of a list belong
 * together by their ID, and a new one has no amount yet.
 */
export const withHiddenAmounts = (fields: Fields, given: Values, before: Stored): Values =>
  Object.fromEntries(
    Object.entries(given).map(([name, value]): [string, Json] => {
      const field = fields[name];
      const was = before[field ? keyOf(name, field) : name];
      if (field?.kind === "price")
        return [name, withHiddenPrices(value, amountsOf(field, was ?? null))];
      if (field && isMoney(field) && isHidden(value))
        return [name, amountsOf(field, was ?? null)[0] ?? null];
      if (field?.kind !== "list") return [name, value];
      return [
        name,
        Option.match(readRows(value), {
          onNone: () => value,
          onSome: (items) =>
            items.map((item) => withHiddenAmounts(field.fields, item, itemWith(was, item["id"]))),
        }),
      ];
    }),
  );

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
    const [was, is] = [before, after].map(
      (all) => all[keyOf(name, field)] ?? storedOr(name, field, all),
    );
    const needs = "changeNeeds" in field ? field.changeNeeds : undefined;
    if (isLocked(needs, isMoney(field)) && JSON.stringify(was) !== JSON.stringify(is))
      return { name, label: labelOf(name, field) };
    if (field.kind !== "list") continue;
    const ids = new Set([...rowsOf(was), ...rowsOf(is)].map(({ id }) => id));
    for (const id of ids) {
      const inside = findLocked(field.fields, itemWith(was, id), itemWith(is, id), isLocked);
      if (inside) return { name, label: inside.label };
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
