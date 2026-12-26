import { WireImage } from "@repo/definition/schema";
import { contract, listing, operation, pageOf } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { stockReasons, takenOut } from "../stock/reasons.ts";
import { Options } from "./index.ts";

const Text = Schema.NullOr(Schema.String);
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
/** `null` for something that nobody counts and that never runs out. */
const Units = Schema.NullOr(Schema.Int);

const Standing = Schema.Struct({
  product: Schema.String,
  variant: Schema.String,
  /** Of the product and the variant, as visitors see them now. Empty for one that isn't on sale. */
  title: Schema.String,
  options: Options,
  sku: Text,
  image: Schema.NullOr(WireImage),
  isOnSale: Schema.Boolean,
  /** Whether staff have ever said how many there are. Until then nobody can buy it. */
  isCounted: Schema.Boolean,
  /** Increases only when staff count this variant, including a switch to unlimited stock. */
  revision: Schema.Int,
  /** Warn below this many free units. A null value follows the shop. */
  lowAt: Schema.NullOr(Count),
  /** On sale, counted and below the warning number. */
  isLow: Schema.Boolean,
  /**
   * How many somebody would count there now, with those that are promised. Below zero if staff have sent
   * more than they said there were.
   */
  onShelf: Units,
  /** How many of these are sold and wait to be sent. */
  promised: Schema.Int,
  /** The rest, which buyers can still have. Below zero if they have paid for more than there is. */
  free: Units,
  /** How many of the free ones are kept for people who are paying now. */
  held: Schema.Int,
});
export type Standing = typeof Standing.Type;

/** `crypto.randomUUID()`, made when somebody begins, so that two clicks do it a single time. */
const once = Schema.NonEmptyString;
/** Why, in the words of whoever did it. */
const note = Schema.optionalKey(Text);
const things = Schema.Array(Schema.Struct({ variant: Schema.String, units: Count })).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(100),
);

const editing = { business: true, staff: { can: "stock.edit" } } as const;
const ofStock = { thing: "stock" } as const;

/**
 * How many there are of each variant. The same `once` with the same numbers changes nothing more, and
 * with others it is refused with `condition`.
 */
export const stock = contract("stock", {
  operations: {
    of: operation({
      says: "The stock of all variants of some products, in the order that the product has them. One that was never published or counted isn't in it.",
      input: { products: Schema.Array(Schema.String).check(Schema.isMaxLength(100)) },
      output: Schema.Array(Standing),
      who: editing,
      reads: true,
    }),
    list: operation({
      says: "The variants on sale. `low` are those that nobody has counted yet and those of which few are free, the fewest first. `warnings` leaves out uncounted variants. `out` are the ones that nobody can buy. `all` goes by their names. The search finds words of the name, a SKU or a barcode.",
      input: {
        ...listing,
        show: Schema.Literals(["low", "out", "all", "warnings"]),
      },
      output: Schema.Struct({ ...pageOf(Standing), usual: Count }),
      who: editing,
      reads: true,
    }),
    set_warnings: operation({
      says: "Warn when fewer than this many units are free. Set the usual number for the shop, exceptions for up to 100 variants, or both. Clear an exception with null.",
      input: {
        usual: Schema.optionalKey(Count),
        changes: Schema.Array(
          Schema.Struct({ variant: Schema.String, lowAt: Schema.NullOr(Count) }),
        ).check(Schema.isMaxLength(100)),
      },
      output: Schema.Void,
      who: editing,
      thing: "warnings",
    }),
    count: operation({
      says: "Says how many are on the shelf. `from` is the number that the person saw, and only the difference counts, so nothing is lost when somebody buys or sends one in the meantime. `null` is something that never runs out. It is refused with `condition` if someone counted this variant since that revision or fewer than none would be there.",
      input: {
        once,
        note,
        changes: Schema.Array(
          Schema.Struct({
            /** A variant that isn't published yet belongs to it from then on. */
            product: Schema.String,
            variant: Schema.String,
            /** The revision read with `from`, or zero for a new variant. */
            revision: Schema.Int,
            from: Units,
            to: Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
          }),
        ).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
      },
      output: Schema.Void,
      who: editing,
      ...ofStock,
    }),
    receive: operation({
      says: "Puts things on the shelf that came in. It counts for a variant that nobody had counted before too.",
      input: { once, note, things },
      output: Schema.Void,
      who: editing,
      ...ofStock,
    }),
    take_out: operation({
      says: "Takes things off the shelf that nobody can send any more. It is refused with `condition` if there are fewer.",
      input: { once, note, reason: Schema.Literals(takenOut), things },
      output: Schema.Void,
      who: editing,
      ...ofStock,
    }),
    history: operation({
      says: "Why there are as many of a variant as there are, the latest change first.",
      input: {
        variant: Schema.String,
        /** `nextCursor` of the page before. */
        cursor: Schema.NullOr(Schema.Int),
      },
      output: Schema.Struct({
        items: Schema.Array(
          Schema.Struct({
            id: Schema.Int,
            reason: Schema.Literals(stockReasons),
            /** The change in free stock. Zero while stock remains unlimited. */
            units: Schema.Int,
            /** How many were free after it. */
            free: Units,
            /** What it was for. The number is `null` for an order that was deleted, because nobody paid it. */
            order: Schema.NullOr(Schema.Struct({ id: Schema.String, number: Text })),
            note: Text,
            /** Milliseconds since 1970. */
            at: Schema.Int,
            /** The member of staff. `null` for a buyer and for the site's code. */
            by: Text,
          }),
        ),
        nextCursor: Schema.NullOr(Schema.Int),
      }),
      who: editing,
      reads: true,
    }),
  },
});
