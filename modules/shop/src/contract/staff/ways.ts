import { WireMoney } from "@repo/definition/schema";
import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

const Cash = Schema.Struct({
  isOn: Schema.Boolean,
  /** What it costs on top. Zero if nothing. */
  fee: WireMoney,
  /** The largest order that can be paid so, with the fee. `null` if any can. */
  most: Schema.NullOr(WireMoney),
  /** Couriers take only whole rupees, for example. What an order has beyond that comes off its price. */
  onlyWhole: Schema.Boolean,
  /** The IDs of the only ways of delivery that it goes with. `null` for all that bring something. */
  deliveries: Schema.NullOr(Schema.Array(Schema.String)),
});
const Rate = Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9999 })));
const setting = { staff: { can: "settings.edit" } } as const;

/** How buyers can pay beside the page of a provider. */
export const waysToPay = contract("ways_to_pay", {
  operations: {
    get: operation({
      says: "Payment settings for online orders and cash on delivery.",
      input: {},
      output: Schema.Struct({ cash: Cash, depositRate: Rate }),
      // Every buyer reads the same at the checkout.
      who: { business: true, staff: { can: "any staff" } },
      reads: true,
    }),
    save_deposit: operation({
      says: "Set the online deposit in basis points, or null for full payment. Pass the rate you reviewed in from.",
      input: { from: Rate, rate: Rate },
      output: Schema.Void,
      who: { ...setting, business: true },
      thing: "ways_to_pay",
    }),
    save_cash: operation({
      says: "Changes cash on delivery. Orders that are there keep the fee that their buyer agreed to.",
      input: Cash.fields,
      output: Schema.Void,
      who: setting,
      thing: "ways_to_pay",
    }),
  },
});
