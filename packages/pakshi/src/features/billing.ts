import type { Calls } from "./commerce-calls.ts";

type BusinessBuyer = Extract<
  Calls["invoices.get"]["output"]["document"]["buyer"],
  { kind: "business" }
>;

export interface WrittenAddress {
  readonly country: string;
  readonly region?: string;
  readonly line1?: string;
  readonly line2?: string;
  readonly city?: string;
  readonly postcode?: string;
}
export const placeOf = ({ country, ...parts }: WrittenAddress) => ({
  line1: "",
  line2: "",
  city: "",
  region: "",
  postcode: "",
  ...parts,
  country,
});

/** The company named on an invoice, independent of the payer and parcel recipient. */
export interface BusinessBilling {
  /** The legal name of the business. */
  readonly name: string;
  readonly address: WrittenAddress & { readonly line1: string };
  readonly taxNumber?: NonNullable<BusinessBuyer["taxNumber"]>;
  readonly otherNumbers?: BusinessBuyer["otherNumbers"];
}

export const wireBilling = (billing: BusinessBilling): BusinessBuyer => ({
  kind: "business",
  name: billing.name,
  place: placeOf(billing.address),
  taxNumber: billing.taxNumber ?? null,
  otherNumbers: billing.otherNumbers ?? [],
});

export const readBilling = ({
  name,
  place,
  taxNumber,
  otherNumbers,
}: BusinessBuyer): BusinessBilling => ({
  name,
  address: place,
  ...(taxNumber && { taxNumber }),
  otherNumbers,
});
