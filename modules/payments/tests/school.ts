import type { SiteDefinition } from "@repo/definition";
import { invoices, type IssuerForm } from "@repo/invoices/contract";
import { ask } from "@repo/module/runtime";

import { definition, openSite, type TestSite } from "./site.ts";

export const school = {
  legalName: "Mill Street School Ltd",
  legalForm: "",
  place: {
    line1: "4 Mill Street",
    line2: "",
    city: "Leeds",
    region: "",
    postcode: "LS1 4AB",
    country: "GB",
  },
  taxNumberName: "VAT",
  taxNumber: "GB123456789",
  otherNumbers: [],
  footer: "",
  timeZone: "Europe/London",
  yearStarts: 1,
  invoiceFormat: "INV-",
  creditFormat: "CN-",
  width: 4,
  keepsFor: 6,
  isMain: true,
  collects: [],
};

export const withTax = (tax: {
  readonly name: string;
  readonly percent: number;
}): SiteDefinition => {
  const { payments, ...rest } = definition;
  return { ...rest, payments: { currencies: {}, ...payments, tax } };
};
export const saveIssuer = (site: TestSite, issuer: IssuerForm = school) =>
  site.during(
    ask(invoices, "save_issuer", {
      id: null,
      issuer,
      next: { invoice: null, credit_note: null },
    }),
  );
export const vat = withTax({ name: "VAT", percent: 20 });

/** A school whose prices have 20% VAT in them. */
export const openSchool = async () => {
  const site = await openSite({ definition: vat });
  await saveIssuer(site);
  return site;
};

export const jaipur: IssuerForm = {
  ...school,
  place: {
    line1: "14 Johari Bazar Road",
    line2: "",
    city: "Jaipur",
    region: "RJ",
    postcode: "302003",
    country: "IN",
  },
  taxNumberName: "GSTIN",
  taxNumber: "08AABCR1234M1Z5",
  timeZone: "Asia/Kolkata",
  yearStarts: 4,
  keepsFor: 8,
};

export const documentsOf = async (site: TestSite, payment: string) => {
  const about = { source: "payments", sourceId: payment };
  const all = await site.during(ask(invoices, "about", about));
  return Promise.all(
    all.map(async ({ id }) => (await site.during(ask(invoices, "get", { id }))).document),
  );
};
