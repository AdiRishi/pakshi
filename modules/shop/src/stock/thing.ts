import { nameOfThing } from "@repo/definition/values";
import type { Call, ReadThing } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { stock } from "../contract/stock.ts";
import { forStaff } from "../texts/staff/index.ts";
import { presentStanding, standingOf } from "./standing.ts";
import { stockSettings } from "./warnings.ts";

const Variants = Schema.Array(Schema.Struct({ variant: Schema.String }));
const readAsked = Schema.decodeUnknownOption(
  Schema.Union([Schema.Struct({ changes: Variants }), Schema.Struct({ things: Variants })]),
);

const read = Effect.fnUntraced(function* (variants: readonly string[]) {
  return yield* presentStanding([...(yield* standingOf(variants)).values()]);
});

/** What is on the shelf of what somebody counted, received or took out. */
export const stockThing: ReadThing<Exclude<Effect.Services<ReturnType<typeof read>>, Call>> =
  Effect.fnUntraced(function* (input) {
    const asked = Option.getOrElse(readAsked(input), () => ({ things: [] }));
    const all = "changes" in asked ? asked.changes : asked.things;
    const found = (yield* read(all.map(({ variant }) => variant))).items;
    const [first, ...others] = found;
    if (!first) return null;
    const name = nameOfThing(first);
    return {
      kind: "stock",
      id: others.length ? null : first.variant,
      name: others.length ? forStaff.said("log.andOthers", { thing: name }) : name,
      needs: "stock.edit",
      fields: Object.fromEntries(
        found.map((row) => [row.variant, { label: nameOfThing(row), value: row.onShelf }]),
      ),
    };
  });

const readWarnings = Schema.decodeUnknownOption(stock.operations.set_warnings.input);

export const warningThing: typeof stockThing = Effect.fnUntraced(function* (input) {
  const asked = readWarnings(input);
  if (Option.isNone(asked)) return null;
  const { changes, usual } = asked.value;
  const { items } = yield* read(changes.map(({ variant }) => variant));
  return {
    kind: "stock",
    id: null,
    name: forStaff.said("stock.warnings"),
    needs: "stock.edit",
    fields: {
      ...(usual !== undefined && {
        usual: { label: forStaff.said("stock.usual"), value: (yield* stockSettings).low_at },
      }),
      ...Object.fromEntries(
        items.map((row) => [
          `variant:${row.variant}`,
          { label: nameOfThing(row), value: row.lowAt },
        ]),
      ),
    },
  };
});
