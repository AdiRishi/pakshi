import { wireMoney } from "@repo/definition/wire";

import type { Scope } from "../scope.ts";
import type { Calls, Method } from "./commerce-calls.ts";

export interface Taxes {
  /** Installed calculators and the current choice for each destination country. */
  providers(): Promise<Calls["taxes.providers"]["output"]>;
  /** Pass the previous choice as expected. A null provider selects Pakshi. */
  readonly setProvider: Method<"taxes.set_provider">;
  /** Effective and scheduled rates where the seller collects tax. */
  places(): Promise<Calls["taxes.places"]["output"]>;
  country(country: string): Promise<Calls["taxes.country"]["output"]>;
  kinds(): Promise<Calls["taxes.kinds"]["output"]>;
  /** Rates are percentages. Use no parts for an exemption, or a named 0% part for zero rating. */
  readonly saveRate: Method<"taxes.save_rate">;
  deleteRate(id: string): Promise<Calls["taxes.delete_rate"]["output"]>;
  /** Read the original tax calculation or pass the `reviewed` ID of a saved revision. Amounts use minor units. */
  ofOrder(order: string, calculation?: string): Promise<Calls["taxes.of_order"]["output"]>;
}

export const taxClient = ({ ask }: Scope): Taxes => ({
  providers: () => ask("taxes.providers", {}),
  setProvider: (input) => ask("taxes.set_provider", input),
  places: () => ask("taxes.places", {}),
  country: (country) => ask("taxes.country", { country }),
  kinds: () => ask("taxes.kinds", {}),
  saveRate: ({ cheaper, ...rate }) =>
    ask("taxes.save_rate", {
      ...rate,
      cheaper: cheaper && {
        parts: cheaper.parts,
        upTo: wireMoney(cheaper.upTo.minorUnits, cheaper.upTo.currency),
      },
    }),
  deleteRate: (id) => ask("taxes.delete_rate", { id }),
  ofOrder: (order, calculation) =>
    ask("taxes.of_order", calculation === undefined ? { order } : { order, calculation }),
});
