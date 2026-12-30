import type { CourierAddress, SiteCourier } from "./courier.ts";

export type SiteTaxProvider = Pick<SiteCourier, "title" | "secrets">;
type Place = Omit<CourierAddress, "name" | "phone" | "email">;

/** Tax-inclusive prices in the smallest unit of the currency. */
export type TaxRequest = {
  readonly seller: { readonly place: Place; readonly taxNumber: string };
  /** The seller's local date, such as "2027-03-10". */
  readonly on: string;
  /** The country and region whose rates the seller's registration selects. */
  readonly ratesOf: Pick<Place, "country" | "region">;
  /** The delivery address, or the collection address for pickup. */
  readonly to: Place;
  readonly currency: string;
  readonly lines: readonly {
    readonly id: string;
    readonly isGoods: boolean;
    readonly quantity: number;
    readonly taxClass: string | null;
    readonly code: string | null;
    /** Before discounts. */
    readonly amount: number;
    /** After discounts. */
    readonly value: number;
  }[];
};

/** One answer per requested line, in any order. */
export type TaxQuote = {
  readonly reference: string;
  /** Quote expiry, in milliseconds since the Unix epoch. */
  readonly expiresAt?: number;
  readonly currency: string;
  /** Sum of all tax amounts in minor units, with the provider's rounding. */
  readonly total: number;
  readonly lines: readonly {
    readonly id: string;
    /** Count each combined rate's base once. The bases must add up to the discounted line value. */
    readonly taxes: readonly {
      readonly name: string;
      /** Component rate in parts per million. */
      readonly ppm: number;
      /** Combined rate of the components that share this tax-inclusive base. */
      readonly of: number;
      readonly base: number;
      readonly amount: number;
    }[];
    /** Give a reason only for an empty breakdown. A zero rate is a named component. */
    readonly noTax: "exempt" | "export" | "reverse_charge" | null;
  }[];
};
