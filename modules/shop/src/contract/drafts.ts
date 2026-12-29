import { PlaceSchema } from "@repo/addresses/schema";
import { WireMoney } from "@repo/definition/schema";
import { listing, operation, sitePageOf } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { Options } from "./index.ts";
import { Location } from "./stock.ts";

const Text = Schema.String.check(Schema.isMaxLength(200));
const Item = Schema.Struct({
  variant: Schema.NonEmptyString,
  quantity: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 })),
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
});
export const DraftState = Schema.Literals(["held", "expired", "submitted", "checking"]);
const key = { id: Schema.String.check(Schema.isUUID()), revision: Schema.Int };
const terms = {
  ...key,
  market: Schema.NonEmptyString,
  language: Schema.NonEmptyString,
  accountId: Schema.NullOr(Schema.String),
  name: Text,
  email: Text,
  phone: Schema.NullOr(Text),
  address: PlaceSchema,
  code: Schema.NullOr(Schema.String.check(Schema.isMaxLength(50))),
  delivery: Schema.NonEmptyString,
  payBy: Schema.Literals(["cash", "online"]),
  /** In the selected market's minor units. Null means the whole price. */
  deposit: Schema.NullOr(Schema.Int.check(Schema.isGreaterThan(0))),
};

export const DraftQuote = Schema.Struct({
  lines: Schema.Array(
    Schema.Struct({
      ...Item.fields,
      waiting: Schema.Int,
      comesOn: Schema.NullOr(Schema.String),
      title: Schema.String,
      options: Options,
      price: WireMoney,
      /** Unit price times quantity, before the promotion or cash rounding. */
      gross: WireMoney,
      /** Net of this line's share of both reductions. */
      total: WireMoney,
    }),
  ),
  delivery: Schema.Struct({
    name: Schema.String,
    price: WireMoney,
    collects: Schema.Boolean,
    location: Schema.NullOr(Location),
  }),
  code: Schema.NullOr(Schema.String),
  /** Subtract each reduction once from the sum of gross lines, delivery and fees. */
  discount: WireMoney,
  rounding: WireMoney,
  fee: WireMoney,
  tax: Schema.NullOr(WireMoney),
  total: WireMoney,
  dueNow: WireMoney,
  dueLater: WireMoney,
});
const Draft = Schema.Struct({
  ...terms,
  quote: DraftQuote,
  /** The earlier quote when a save changed the terms still awaiting approval. */
  previous: Schema.NullOr(DraftQuote),
  state: Schema.Literals(["held", "expired", "submitted", "placed", "cancelled"]),
  payment: Schema.NullOr(Schema.String),
  url: Schema.NullOr(Schema.String),
  heldUntil: Schema.NullOr(Schema.Int),
});

const write = {
  who: { business: true, staff: { can: "orders.edit" } },
  thing: "order",
  waits: true,
} as const;
const read = { who: write.who, reads: true } as const;

export const draftOperations = {
  drafts: operation({
    says: "Find unplaced staff drafts and outstanding payment links by buyer.",
    input: listing,
    output: Schema.Struct(
      sitePageOf(
        Schema.Struct({
          ...key,
          draftState: DraftState,
          buyer: Schema.Struct({ name: Schema.String, email: Schema.String }),
          at: Schema.Int,
        }),
      ),
    ),
    reads: true,
  }),
  draft_choices: operation({
    says: "Find published variants by name, SKU or option, and delivery methods for a market. The saved quote checks eligibility.",
    input: {
      market: Schema.NonEmptyString,
      language: Text,
      search: Schema.NullOr(Text),
      cursor: Schema.NullOr(Schema.String),
    },
    output: Schema.Struct({
      items: Schema.Array(
        Schema.Struct({
          variant: Schema.String,
          product: Schema.String,
          title: Schema.String,
          options: Options,
          price: Schema.NullOr(WireMoney),
        }),
      ),
      nextCursor: Schema.NullOr(Schema.String),
      deliveries: Schema.Array(
        Schema.Struct({ id: Schema.String, name: Schema.String, collects: Schema.Boolean }),
      ),
    }),
    who: write.who,
    reads: true,
  }),
  save_draft: operation({
    says: "Create with a new UUID and revision zero, or replace the reviewed revision. Holds the items and code until heldUntil.",
    input: {
      ...terms,
      items: Schema.Array(Item).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
    },
    output: Draft,
    ...write,
  }),
  draft: operation({
    says: "Open a staff draft at its saved prices, including after its reservation expires.",
    input: { id: key.id },
    output: Draft,
    ...read,
  }),
  review_draft: operation({
    says: "Compare the saved quote with current prices and terms before asking the buyer to pay.",
    input: key,
    output: Schema.Struct({
      saved: DraftQuote,
      current: DraftQuote,
      changed: Schema.Boolean,
      confirmation: Schema.String,
    }),
    ...read,
    waits: true,
  }),
  submit_draft: operation({
    says: "Confirm exactly the reviewed quote. Email a payment link or place the order now for cash or a free order.",
    input: { ...key, confirmation: Schema.NonEmptyString },
    output: Draft,
    ...write,
  }),
  cancel_draft: operation({
    says: "Cancel an unplaced staff draft and release its items and promotion.",
    input: key,
    output: Schema.Void,
    ...write,
  }),
};
