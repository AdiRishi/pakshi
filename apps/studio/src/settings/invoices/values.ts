import type { Question } from "../../api.ts";
import type { Issuer, IssuerForm } from "./data.ts";
import { expandRegistrations, editRegistrations, type Registrations } from "./registrations.ts";

/** What the form of an issuer holds. */
export interface Values extends Omit<
  IssuerForm,
  "collects" | "otherNumbers" | "keepsFor" | "width"
> {
  collects: Registrations;
  /** By their names. The law of the country says which there are, and an older one can have others. */
  otherNumbers: Readonly<Record<string, string>>;
  width: number | null;
  keepsFor: number | null;
  nextInvoice: number | null;
  nextCredit: number | null;
}

const nowhere = { line1: "", line2: "", city: "", region: "", postcode: "", country: "" };

export const valuesOf = (issuer: Issuer | undefined, timeZone: string): Values => ({
  place: issuer?.place ?? nowhere,
  legalName: issuer?.legalName ?? "",
  legalForm: issuer?.legalForm ?? "",
  timeZone: issuer?.timeZone ?? timeZone,
  taxNumberName: issuer?.taxNumberName ?? "",
  taxNumber: issuer?.taxNumber ?? "",
  otherNumbers: Object.fromEntries(
    issuer?.otherNumbers.map(({ name, number }) => [name, number]) ?? [],
  ),
  footer: issuer?.footer ?? "",
  invoiceFormat: issuer?.invoiceFormat ?? "",
  creditFormat: issuer?.creditFormat ?? "",
  width: issuer?.width ?? 4,
  yearStarts: issuer?.yearStarts ?? 1,
  keepsFor: issuer?.keepsFor ?? null,
  isMain: issuer?.isMain ?? false,
  collects: issuer
    ? editRegistrations(issuer.place.country, issuer.collects, [issuer.place.country])
    : { places: [], oneStopShop: false, answered: [] },
  nextInvoice: issuer?.next.invoice.count ?? 1,
  nextCredit: issuer?.next.credit_note.count ?? 1,
});

/** What the server takes. */
export const inputOf = ({
  collects,
  otherNumbers,
  width,
  keepsFor,
  nextInvoice,
  nextCredit,
  ...values
}: Values): Question<"invoices.preview"> => ({
  issuer: {
    ...values,
    collects: expandRegistrations(values.place.country, collects),
    width: width ?? 0,
    keepsFor: keepsFor ?? 0,
    otherNumbers: Object.entries(otherNumbers).map(([name, number]) => ({ name, number })),
  },
  next: { invoice: nextInvoice, credit_note: nextCredit },
});
