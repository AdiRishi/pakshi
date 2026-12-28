import { wireMoney } from "@repo/definition/wire";
import type { Input } from "@repo/module/contract";

import type { SiteCall } from "../calling/calls.ts";
import type { Decoded } from "../data/decode.ts";
import type { Scope } from "../scope.ts";

type Rate = Decoded<Input<SiteCall, "taxes.save_rate">>;

export const taxClient = ({ ask }: Scope) => ({
  /** Effective and scheduled rates where the seller collects tax. */
  places: () => ask("taxes.places", {}),
  country: (country: string) => ask("taxes.country", { country }),
  kinds: () => ask("taxes.kinds", {}),
  /** Rates are percentages. Use no parts for an exemption, or a named 0% part for zero rating. */
  saveRate: ({ cheaper, ...rate }: Rate) =>
    ask("taxes.save_rate", {
      ...rate,
      cheaper: cheaper && {
        parts: cheaper.parts,
        upTo: wireMoney(cheaper.upTo.minorUnits, cheaper.upTo.currency),
      },
    }),
  deleteRate: (id: string) => ask("taxes.delete_rate", { id }),
  /** Original seller, registration and line taxes. Amounts use the order currency's smallest unit. */
  ofOrder: (order: string) => ask("taxes.of_order", { order }),
});
export type Taxes = ReturnType<typeof taxClient>;
