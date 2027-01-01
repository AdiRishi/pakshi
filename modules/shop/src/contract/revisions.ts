import { AppliedRate, WhyNoTax } from "@repo/invoices/contract";
import { operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

import { StaffProposal } from "./edits.ts";
import { Options } from "./index.ts";
import { Components, TaxTerms } from "./taxes.ts";

const text = Schema.NullOr(Schema.String);
const item = Schema.Struct({
  variant: Schema.String,
  title: Schema.String,
  options: Options,
  sku: text,
  list: text,
  quantity: Schema.Int,
  price: Schema.Int,
  discount: Schema.Int,
  value: Schema.Int,
  taxClass: text,
  code: text,
  source: Schema.NullOr(AppliedRate),
  calculator: TaxTerms.fields.calculator,
  exchangeValue: Schema.NullOr(Schema.Int),
  taxes: Components,
  noTax: Schema.NullOr(WhyNoTax),
  total: Schema.Int,
  tax: Schema.Int,
});

const change = {
  id: Schema.String,
  revision: Schema.Int,
  line: Schema.String,
  variant: Schema.String,
};

const review = {
  ...change,
  number: Schema.Int,
  currency: Schema.String,
  before: item,
  after: item,
  difference: Schema.Int,
  taxDifference: Schema.Int,
  due: Schema.Int,
  credit: Schema.Int,
  stock: Schema.Array(
    Schema.Struct({
      item: Schema.String,
      /** Older revisions recorded only the item ID. */
      itemName: Schema.optionalKey(text),
      location: text,
      name: text,
      units: Schema.Int,
    }),
  ),
  requiresApproval: Schema.Boolean,
  notifyBuyer: Schema.Boolean,
  /** Once saved, this identifies the calculation in taxes.of_order. */
  reviewed: Schema.String,
};

export const Revision = Schema.Struct({
  ...review,
  at: Schema.Int,
  by: text,
  buyerApproved: Schema.Boolean,
});
export type Revision = typeof Revision.Type;
const who = { business: true, staff: { can: "orders.edit" } } as const;

export const revisionOperations = {
  revisions: operation({
    says: "Read editable items, single replacements oldest first and proposals newest first.",
    input: { id: Schema.String },
    output: Schema.Struct({
      revision: Schema.Int,
      history: Schema.Array(Revision),
      proposals: Schema.Array(StaffProposal),
      market: Schema.String,
      language: Schema.String,
      outstanding: Schema.Array(Schema.String),
      editable: Schema.Array(
        Schema.Struct({
          line: Schema.String,
          variants: Schema.Array(
            Schema.Struct({
              variant: Schema.String,
              options: Options,
              sku: text,
              price: Schema.Int,
            }),
          ),
        }),
      ),
    }),
    who,
    reads: true,
  }),
  review_revision: operation({
    says: "Review a replacement variant for an outstanding line. Amounts use minor units. Positive stock is released, negative stock is reserved.",
    input: change,
    output: Schema.Struct(review),
    waits: true,
    who,
    reads: true,
  }),
  apply_revision: operation({
    says: "Save the reviewed change and email an updated summary. Confirm buyer approval for changed terms. No money moves.",
    input: { ...change, reviewed: Schema.String, buyerApproved: Schema.Boolean },
    output: Revision,
    who,
    thing: "order",
    waits: true,
  }),
};
