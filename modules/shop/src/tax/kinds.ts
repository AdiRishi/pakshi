import type { Said } from "@repo/definition/texts";
import type { InputOf } from "@repo/module/contract";
import { Database, rowsOf, staffReader, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { taxes } from "../contract/taxes.ts";
import { deliveryKind } from "../rules/tax.ts";
import { forStaff } from "../texts/staff/index.ts";
import { knownKinds } from "./known.ts";
import { isKnownKind, readOwnRates } from "./rates.ts";

/** What staff call a kind of goods. One of their own is called what they typed. */
export const titleOf = (kind: string | null): Said => {
  if (kind === null) return forStaff.said("tax.kind.usual");
  if (kind === deliveryKind) return forStaff.said("tax.kind.delivery");
  return isKnownKind(kind) ? forStaff.said(`tax.kind.${kind}`) : kind;
};

const readKinds = rowsOf(Schema.Struct({ kind: Schema.String }));

/**
 * Refuses a product with a word that is no kind of goods. Otherwise a typing mistake would sell it with
 * the rate of most goods, and nobody would notice.
 */
export const checkKinds = Effect.fnUntraced(function* (kinds: readonly string[]) {
  const asked = kinds.filter((kind) => !isKnownKind(kind));
  if (!asked.length) return;
  const { sql } = yield* Database;
  const own = (yield* readKinds(sql`SELECT DISTINCT kind FROM shop_tax_rates
    WHERE country <> '' AND kind NOT IN ('', ${deliveryKind}) ORDER BY kind`)).map(
    ({ kind }) => kind,
  );
  const unknown = asked.find((kind) => !own.includes(kind));
  if (unknown === undefined) return;
  const words = { oneOf: [...new Set([...knownKinds, ...own])] };
  return yield* staffRefusal(
    "invalid",
    forStaff.said("tax.kindUnknown", { kind: unknown, kinds: words }),
  );
});

/** The kind that somebody means with a word: one that there is, however they write it, or a new one. */
export const kindNamed = Effect.fnUntraced(function* (typed: string) {
  const { compare } = new Intl.Collator("en", { sensitivity: "base" });
  const say = forStaff.in(yield* staffReader);
  const own = (yield* readOwnRates).map(({ kind }) => kind).filter((kind) => kind !== "");
  return (
    own.find((kind) => compare(kind, typed) === 0) ??
    [...knownKinds, deliveryKind].find(
      (kind) => compare(kind, typed) === 0 || compare(say(`tax.kind.${kind}`), typed) === 0,
    ) ??
    typed
  );
});

type Deleted = InputOf<typeof taxes, "delete_rate">;
/** Refuses to end a kind of the shop's own while something is sold as one. */
export const checkUnused = Effect.fnUntraced(function* ({ id }: Deleted, kind: string) {
  if (kind === "" || isKnownKind(kind) || kind === deliveryKind) return;
  const { sql } = yield* Database;
  const [used] = yield* sql`SELECT 1 FROM shop_variants WHERE on_sale = 1 AND tax_class = ${kind}
    AND NOT EXISTS (SELECT 1 FROM shop_tax_rates WHERE kind = ${kind} AND id <> ${id}) LIMIT 1`;
  if (used) return yield* staffRefusal("condition", forStaff.said("tax.kindIsUsed", { kind }));
});
