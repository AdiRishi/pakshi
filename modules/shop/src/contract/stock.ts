import { AddressSchema } from "@repo/addresses/schema";
import { WireImage } from "@repo/definition/schema";
import { isDay } from "@repo/definition/time";
import { contract, listing, operation, pageOf } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { stockReasons, takenOut } from "../stock/reasons.ts";
import { Options } from "./index.ts";

const Text = Schema.NullOr(Schema.String);
const Day = Schema.String.check(Schema.makeFilter(isDay));
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
/** `null` for something that nobody counts and that never runs out. */
const Units = Schema.NullOr(Schema.Int);

const Name = Schema.NonEmptyString.check(Schema.isTrimmed(), Schema.isMaxLength(100));
export const Location = Schema.Struct({
  id: Name,
  name: Name,
  address: Schema.NullOr(AddressSchema),
  pickup: Schema.Boolean,
  instructions: Text,
  active: Schema.Boolean,
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type Location = typeof Location.Type;

const Components = Schema.Array(
  Schema.Struct({ item: Name, units: Count.check(Schema.isLessThanOrEqualTo(1000000)) }),
).check(Schema.isMinLength(1), Schema.isMaxLength(100));
const NonNegative = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const Receipt = Schema.Struct({
  item: Name,
  received: NonNegative,
  damaged: NonNegative,
  missing: NonNegative,
});
const Level = Schema.Struct({
  location: Name,
  revision: Schema.Int,
  isCounted: Schema.Boolean,
  onShelf: Units,
  committed: Schema.Int,
  held: Schema.Int,
  available: Units,
  incoming: Schema.Int,
  inTransit: Schema.Int,
});
/** A physical thing on a shelf. Several variants can use it, and a kit uses several of them. */
const Item = Schema.Struct({
  id: Name,
  /** Its own name, or that of the variant it was made for. */
  name: Text,
  sku: Text,
  image: Schema.NullOr(WireImage),
  /** Whether staff have counted it anywhere. An uncounted item isn't the same as an empty shelf. */
  isCounted: Schema.Boolean,
  /** The warning number of its own variant. A null value follows the shop. */
  lowAt: Schema.NullOr(Count),
  isLow: Schema.Boolean,
  free: Units,
  held: Schema.Int,
  promised: Schema.Int,
  /** How many incoming pieces buyers can order now. Zero while an overdue delivery pauses this. */
  advance: Schema.Int,
  /** The same without the pause, so the pieces that orders can wait for. */
  sells: Schema.Int,
  variants: Schema.Array(
    Schema.Struct({
      variant: Schema.String,
      product: Schema.String,
      units: Count,
      isOnSale: Schema.Boolean,
    }),
  ),
  levels: Schema.Array(Level),
});
const Standing = Schema.Struct({
  /** Required for one unit. Sizes can share an item, so their quantities must not be added together. */
  components: Components,
  product: Schema.String,
  variant: Schema.String,
  /** Of the product and the variant, as visitors see them now. Empty for one that isn't on sale. */
  title: Schema.String,
  options: Options,
  sku: Text,
  image: Schema.NullOr(WireImage),
  isOnSale: Schema.Boolean,
  /** Whether staff have counted the shelf. */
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
  /** Shelf stock less promised pieces. Negative while orders wait for stock. */
  free: Units,
  /** How many of the free ones are kept for people who are paying now. */
  held: Schema.Int,
  /** Complete units available to another buyer after holds. */
  sellable: Units,
  /** Includes advance orders, before checkout holds. */
  available: Units,
  incoming: Schema.Int,
  /** Of the incoming units, how many staff offer before arrival. */
  sells: Schema.Int,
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

export const stockBatch = (limit: number) => ({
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
  ).check(Schema.isMinLength(1), Schema.isMaxLength(limit)),
});

const editing = { business: true, staff: { can: "stock.edit" } } as const;
const ofStock = { thing: "stock" } as const;

/**
 * How many there are of each variant. The same `once` with the same numbers changes nothing more, and
 * with others it is refused with `condition`.
 */
export const stock = contract("stock", {
  operations: {
    reserve: operation({
      says: "Hold every component in this basket together until a time in milliseconds since 1970. Use a fresh ID for each reservation.",
      input: { id: once, until: Schema.Int, lines: things },
      who: editing,
      output: Schema.Void,
      recorded: "id",
    }),
    release: operation({
      says: "Release a business reservation early. Checkout holds belong to the order.",
      input: { id: once },
      who: editing,
      output: Schema.Void,
    }),
    reservations: operation({
      says: "Read the last 100 business reservations for this item, newest first.",
      input: { item: Name },
      who: editing,
      reads: true,
      output: Schema.Array(
        Schema.Struct({
          id: once,
          at: Schema.Int,
          by: Text,
          units: Count,
          until: Schema.Int,
          forEdit: Schema.Boolean,
          status: Schema.Literals(["held", "expired", "released"]),
        }),
      ),
    }),
    transfer: operation({
      says: "Send these pieces to another location. Stock in transit cannot be sold. Retry with the same ID.",
      input: { id: once, from: Name, to: Name, lines: Components, note },
      who: editing,
      output: Schema.Void,
      recorded: "id",
    }),
    receive_transfer: operation({
      says: "Record this receipt once. Only received pieces go onto the shelf. Leave outstanding pieces in transit or record them as damaged or missing.",
      input: {
        id: once,
        once,
        lines: Schema.Array(Receipt).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
        note,
      },
      who: editing,
      output: Schema.Void,
      recorded: "once",
    }),
    transfers: operation({
      says: "Read open transfers, or include completed transfers by ID or stock item. Set closed for the last 100 completed ones.",
      input: {
        id: Schema.optionalKey(once),
        item: Schema.optionalKey(Name),
        closed: Schema.optionalKey(Schema.Boolean),
      },
      who: editing,
      reads: true,
      output: Schema.Array(
        Schema.Struct({
          id: once,
          from: Name,
          to: Name,
          note: Text,
          at: Schema.Int,
          by: Text,
          lines: Schema.Array(
            Schema.Struct({ ...Receipt.fields, units: Count, remaining: NonNegative }),
          ),
        }),
      ),
    }),
    create_item: operation({
      says: "Create a stock item that can be shared without listing it as a separate product.",
      who: editing,
      input: { name: Name, once },
      output: Schema.Struct({ id: Name }),
      recorded: "once",
    }),
    item: operation({
      says: "Read this stock item, each location's physical count and the variants using it. Commitments and checkout holds draw from main first, then location ID.",
      who: editing,
      reads: true,
      input: { item: Name },
      output: Item,
    }),
    items: operation({
      says: "The stock items with their pieces at every location. `all` leaves out items that nobody sells or keeps. `uncounted` have no count, and `out` were counted and have nothing left to order, on a shelf or before it arrives. `expected` are on their way. With a location, `uncounted` are those without a count there, and the other lists have what is or arrives there. The search finds words of a name, a SKU or a barcode, also of the variants that use an item.",
      input: {
        ...listing,
        show: Schema.Literals(["all", "low", "out", "uncounted", "expected"]),
        location: Schema.optionalKey(Name),
        /** Only these, whether or not anybody sells them. */
        ids: Schema.optionalKey(Schema.Array(Name).check(Schema.isMaxLength(100))),
      },
      output: Schema.Struct({ ...pageOf(Item), usual: Count }),
      who: editing,
      reads: true,
    }),
    commitments: operation({
      says: "The first 100 orders that still need this item, the oldest first. Empty for staff who can't read orders.",
      input: { item: Name },
      output: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          number: Text,
          name: Text,
          at: Schema.Int,
          units: Count,
        }),
      ),
      who: editing,
      reads: true,
    }),
    adjust: operation({
      says: "Add received pieces to one location, or take damaged, lost or elsewhere sold pieces off it. All lines succeed together. Retry with the same once key.",
      input: {
        once,
        location: Name,
        reason: Schema.Literals(["received", ...takenOut]),
        lines: Components,
        note,
      },
      who: editing,
      output: Schema.Void,
      recorded: "once",
    }),
    count_level: operation({
      says: "Set the physical count of one item at one location. A stale level revision refuses the count.",
      who: editing,
      input: { once, item: Name, location: Name, revision: NonNegative, units: NonNegative, note },
      output: Schema.Void,
      recorded: "once",
    }),
    components: operation({
      says: "Read the stock items needed for one unit of the variant.",
      input: { variant: Name },
      output: Schema.Struct({ revision: Schema.Int, components: Components }),
      who: editing,
      reads: true,
    }),
    set_components: operation({
      says: "Use one item across sizes or several items in a bundle. Use the revision from components.",
      input: { variant: Name, revision: Schema.Int, components: Components },
      output: Schema.Void,
      who: editing,
    }),
    locations: operation({
      says: "List stock locations and pickup sites, including inactive ones.",
      input: {},
      output: Schema.Array(Location),
      who: { business: true, staff: { can: "any staff" } },
      reads: true,
    }),
    save_location: operation({
      says: "Use revision zero to add a location. Pickup requires an address. The main location stays active. Retry with the same once key and details. That answers what was saved first, even if somebody has changed the location since.",
      input: { ...Location.fields, once: Schema.optionalKey(once) },
      output: Location,
      who: { business: true, staff: { can: "settings.edit" } },
      recorded: "once",
    }),
    of: operation({
      says: "The stock of all variants of some products, in the order that the product has them. One that was never published or counted isn't in it.",
      input: { products: Schema.Array(Schema.String).check(Schema.isMaxLength(100)) },
      output: Schema.Array(Standing),
      who: editing,
      reads: true,
    }),
    list: operation({
      says: "The variants on sale. `expected` finds open deliveries, including sizes taken off sale. `low` are those that nobody has counted yet and those of which few are free, the fewest first. `warnings` leaves out uncounted variants. `out` are the ones that nobody can buy. `all` goes by their names. The search finds words of the name, a SKU or a barcode.",
      input: {
        ...listing,
        show: Schema.Literals(["low", "out", "all", "warnings", "expected"]),
      },
      output: Schema.Struct({ ...pageOf(Standing), usual: Count }),
      who: editing,
      reads: true,
    }),
    expected: operation({
      says: "Open deliveries of this item or variant, with the orders waiting for each. Only staff who can read orders see the buyers.",
      input: { variant: Schema.optionalKey(Schema.String), item: Schema.optionalKey(Name) },
      output: Schema.Array(
        Schema.Struct({
          id: Schema.String,
          item: Name,
          location: Name,
          day: Day,
          units: Count,
          note: Text,
          sells: Schema.Boolean,
          late: Schema.Boolean,
          canTell: Schema.Boolean,
          waiting: Schema.Int,
          buyers: Schema.Array(Schema.Struct({ number: Schema.String, name: Schema.String })),
        }),
      ),
      reads: true,
      who: editing,
    }),
    expect: operation({
      says: "Record goods on their way. Give each delivery a fresh UUID. Set sells to let buyers order them until the end of that day. An overdue batch pauses advance orders for that size until staff receive it or change the day.",
      input: {
        id: once,
        variant: Schema.optionalKey(Schema.String),
        item: Schema.optionalKey(Name),
        location: Schema.optionalKey(Name),
        day: Day,
        units: Count,
        note,
        sells: Schema.Boolean,
      },
      output: Schema.Void,
      who: editing,
      thing: "expected",
      recorded: "id",
    }),
    reschedule: operation({
      says: "Change the expected day. Staff who fulfil orders can email the buyers whose wait changes.",
      input: { id: once, from: Day, day: Day, tellBuyers: Schema.Boolean },
      output: Schema.Void,
      who: editing,
      thing: "expected",
    }),
    arrive: operation({
      says: "Record an arrival. Use partial with a fresh once key to leave the remainder open. Otherwise close the delivery, including when zero arrived.",
      input: {
        id: once,
        units: NonNegative,
        once: Schema.optionalKey(once),
        partial: Schema.optionalKey(Schema.Boolean),
      },
      output: Schema.Void,
      who: editing,
      thing: "expected",
      recorded: "once",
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
      input: stockBatch(100),
      output: Schema.Void,
      who: editing,
      ...ofStock,
      recorded: "once",
    }),
    receive: operation({
      says: "Puts things on the shelf that came in. It counts for a variant that nobody had counted before too.",
      input: { once, note, things },
      output: Schema.Void,
      who: editing,
      ...ofStock,
      recorded: "once",
    }),
    take_out: operation({
      says: "Takes things off the shelf that nobody can send any more. It is refused with `condition` if there are fewer.",
      input: { once, note, reason: Schema.Literals(takenOut), things },
      output: Schema.Void,
      who: editing,
      ...ofStock,
      recorded: "once",
    }),
    history: operation({
      says: "Why there are as many of a variant as there are, the latest change first.",
      input: {
        variant: Schema.optionalKey(Schema.String),
        item: Schema.optionalKey(Name),
        /** `nextCursor` of the page before. */
        cursor: Schema.NullOr(Schema.Int),
      },
      output: Schema.Struct({
        items: Schema.Array(
          Schema.Struct({
            id: Schema.Int,
            item: Schema.String,
            location: Text,
            source: Text,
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
