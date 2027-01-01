import { PlaceSchema } from "@repo/addresses/schema";
import { WireMoney } from "@repo/definition/schema";
import { AppliedRate, Collects, Seller, SupplyPlace, WhyNoTax } from "@repo/invoices/contract";
import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

const Text = Schema.NullOr(Schema.String);
/** Such as "2027-04-01", in the time zone of the business. */
const Day = Schema.String;

/** One tax, such as VAT at 20%. Two together are for places such as Quebec, with GST and QST. */
const Part = Schema.Struct({
  name: Schema.String,
  /** With up to four decimals, such as 9.975. */
  percent: Schema.Finite,
});
const amounts = {
  /** Without any, the goods are exempt. With 0%, they are taxed at zero, which an invoice says. */
  parts: Schema.Array(Part),
  /** For a piece that costs at most this without the tax, as for clothes in India. */
  cheaper: Schema.NullOr(Schema.Struct({ upTo: WireMoney, parts: Schema.Array(Part) })),
};

const Rate = Schema.Struct({
  ...amounts,
  /** That of a rate that staff wrote. `null` for one that Pakshi knows. */
  id: Text,
  /** `null` for one of Pakshi's that is older than the shop. */
  from: Schema.NullOr(Day),
});
export type ShownRate = typeof Rate.Type;

/** `null` for what most goods are. */
const kind = Text;
const place = {
  country: Schema.String,
  /** Empty for the whole country. */
  region: Schema.String,
};

export const TaxTerms = Schema.Struct({
  calculator: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("pakshi"),
      /** Net goods tested against the seller's limit, including when the order exceeded it. */
      goodsNet: Schema.NullOr(Schema.Int),
    }),
    Schema.Struct({
      kind: Schema.Literal("provider"),
      id: Schema.String,
      reference: Schema.String,
      recording: Schema.optionalKey(Schema.Literal(true)),
      expiresAt: Schema.NullOr(Schema.Int),
      goodsNet: Schema.Int,
    }),
  ]),
  /** The full address quoted by the provider, until the buyer's details are erased. */
  quotedAddress: Schema.optionalKey(PlaceSchema),
  on: Schema.NullOr(Day),
  seller: Schema.NullOr(Seller),
  registration: Schema.NullOr(Collects),
  destination: Schema.NullOr(SupplyPlace),
});
export const Recording = Schema.Struct({
  operation: Schema.String,
  number: Schema.String,
  /** For a credit, the operation that recorded the original invoice. */
  original: Text,
  /** Null until the provider confirms the write. */
  reference: Text,
});

export const Components = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    ppm: Schema.Int,
    of: Schema.Int,
    base: Schema.Int,
    amount: Schema.Int,
  }),
);

const settings = { business: true, staff: { can: "settings.edit" } } as const;

/** How much tax is in what the shop sells. Where it collects any stands on the issuer of the invoices. */
export const taxes = contract("taxes", {
  operations: {
    providers: operation({
      says: "Check installed tax calculators and show the saved choice for each destination country.",
      input: {},
      output: Schema.Struct({
        providers: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            title: Schema.String,
            state: Schema.Literals(["ready", "test", "refused", "unclear", "missing"]),
            missing: Schema.Array(Schema.Struct({ name: Schema.String, help: Schema.String })),
          }),
        ),
        countries: Schema.Array(
          Schema.Struct({
            country: Schema.String,
            /** null for Pakshi. A saved ID can outlive its installation. */
            provider: Text,
            registered: Schema.Boolean,
          }),
        ),
      }),
      who: settings,
      reads: true,
      waits: true,
    }),
    set_provider: operation({
      says: "Choose an installed tax calculator for a destination country. Pass null to use Pakshi.",
      input: {
        country: Schema.String,
        provider: Text,
        /** The choice shown when staff opened the settings. */
        expected: Text,
      },
      output: Schema.Void,
      who: settings,
    }),
    of_order: operation({
      says: "Read the accepted tax calculation by line in the smallest currency unit. Defaults to the original sale.",
      input: {
        order: Schema.String,
        /** The original quote ID or the reviewed ID of a saved revision. */
        calculation: Schema.optionalKey(Schema.String),
      },
      output: Schema.Struct({
        calculation: Schema.String,
        recordings: Schema.Array(Recording),
        payBy: Schema.Literals(["online", "cash"]),
        /** Smallest amount the courier accepts, in minor units. */
        cashUnit: Schema.NullOr(Schema.Int),
        issuer: Text,
        ...TaxTerms.fields,
        currency: Schema.String,
        lines: Schema.Array(
          Schema.Struct({
            line: Schema.String,
            kind: Schema.Literals(["item", "delivery", "fee"]),
            title: Schema.String,
            taxClass: Text,
            code: Text,
            source: Schema.NullOr(AppliedRate),
            variant: Text,
            quantity: Schema.Int,
            price: Schema.Int,
            amount: Schema.Int,
            /** Full replacement value. Only the new charge is taxable here. */
            exchangeValue: Schema.NullOr(Schema.Int),
            value: Schema.Int,
            discount: Schema.Int,
            taxes: Components,
            noTax: Schema.NullOr(WhyNoTax),
          }),
        ),
      }),
      who: { business: true, staff: { can: "orders.read" } },
      reads: true,
    }),
    places: operation({
      says: "The places where the shop collects tax, each with its rates now and from later days.",
      input: {},
      output: Schema.Struct({
        /** `null` until staff have written down who issues invoices. The shop collects no tax until then. */
        issuer: Text,
        /** Countries of the markets whose buyers pay no tax, because the business isn't registered for it. */
        withoutTax: Schema.Array(Schema.String),
        places: Schema.Array(
          Schema.Struct({
            ...place,
            /** In words, such as "Ontario, Canada". */
            name: Schema.String,
            /** What a new rate is called there, such as "VAT". */
            taxName: Schema.String,
            /** Where Pakshi's rates were read, and when somebody last compared them. */
            sources: Schema.Array(
              Schema.Struct({ title: Schema.String, url: Schema.String, checkedOn: Day }),
            ),
            /** What most goods are comes first. */
            kinds: Schema.Array(
              Schema.Struct({
                kind,
                title: Schema.String,
                /** `null` if nobody has said one. For most goods, nothing can be sold there then. */
                now: Schema.NullOr(Rate),
                /** The next one first. */
                later: Schema.Array(Rate),
                /** The rates of staff that others have followed, the latest first. */
                earlier: Schema.Array(Rate),
                /** What it is without the rates of staff. */
                pakshis: Schema.NullOr(Rate),
                /** How many products on sale are of this kind. */
                products: Schema.Int,
              }),
            ),
          }),
        ),
      }),
      who: settings,
      reads: true,
    }),
    country: operation({
      says: "What Pakshi knows of the tax of a country, for a form that asks where a business collects it.",
      input: { country: Schema.String },
      /** If it knows no rate, nothing can be sold there from the moment that the shop collects tax. */
      output: Schema.Struct({ isKnown: Schema.Boolean }),
      who: settings,
      reads: true,
    }),
    kinds: operation({
      says: "The kinds of goods that have a tax of their own in this shop, to choose one for a product.",
      input: {},
      output: Schema.Array(Schema.Struct({ kind: Schema.String, title: Schema.String })),
      who: { business: true, staff: { can: "products.read" } },
      reads: true,
    }),
    save_rate: operation({
      says: "Writes a rate for a place and a kind of goods, from a day on. It wins over the one that Pakshi knows. Orders that exist keep theirs.",
      input: {
        ...place,
        /** One that there is, a new word, or "delivery" for a place that taxes it in a way of its own. */
        kind,
        from: Day,
        ...amounts,
      },
      output: Schema.Struct({ id: Schema.String }),
      who: settings,
      thing: "tax_rate",
    }),
    delete_rate: operation({
      says: "Takes a rate of staff away. The one before it counts again, or the one that Pakshi knows.",
      input: { id: Schema.String },
      output: Schema.Void,
      who: settings,
      thing: "tax_rate",
    }),
  },
});
