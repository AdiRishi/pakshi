import { defineInvoiceProvider } from "@pakshi/module";
import { defineSite } from "pakshi";
import { expect, it } from "vitest";

import { postcode } from "../support/postcode.ts";
import { registry } from "../support/registry.ts";

const site = {
  name: "Wool",
  languages: ["en-GB"],
  timeZone: "Europe/London",
  data: {},
  email: { from: "hello@wool.example" },
  payments: { currencies: { GBP: "stripe" }, invoiceProvider: registry },
} as const;

it("keeps the authority's credentials private even when the shop calculates tax elsewhere", () => {
  const shop = { deliverTo: ["GB"], taxProviders: [postcode] };
  expect(() => defineSite({ ...site, shop, secrets: ["REGISTRY_KEY"] })).toThrow(/REGISTRY_KEY/u);
  expect(() => defineSite({ ...site, shop })).not.toThrow();
});

it("refuses an invoice provider that shares a tax calculator's secret namespace", () => {
  const invoiceProvider = defineInvoiceProvider({
    id: "postcode",
    title: "Registry",
    secrets: { POSTCODE_KEY: "Filing key" },
    async submit() {
      return { status: "pending" };
    },
    async lookup() {
      return { status: "pending" };
    },
  });
  expect(() =>
    defineSite({
      ...site,
      payments: { ...site.payments, invoiceProvider },
      shop: { deliverTo: ["GB"], taxProviders: [postcode] },
    }),
  ).toThrow(/postcode/u);
});
