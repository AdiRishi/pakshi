import { defineTaxProvider } from "@pakshi/module";
import { defineSite } from "pakshi";
import { shippo } from "pakshi/couriers";
import { expect, it } from "vitest";

import { postcode } from "../support/postcode.ts";

const shop = {
  name: "Wool",
  languages: ["en-GB"],
  timeZone: "Europe/London",
  data: {},
  email: { from: "hello@wool.example" },
  payments: { currencies: { GBP: "stripe" } },
  shop: { deliverTo: ["GB"], taxProviders: [postcode] },
} as const;

it("rejects two calculators with the same ID before one can replace the other", () => {
  expect(() =>
    defineSite({ ...shop, shop: { ...shop.shop, taxProviders: [postcode, postcode] } }),
  ).toThrow(/postcode/u);
});

it("keeps tax credentials out of site secrets and other providers' namespaces", () => {
  expect(() => defineSite({ ...shop, secrets: ["POSTCODE_KEY"] })).toThrow(/POSTCODE_KEY/u);
  const calculator = { title: "Sample", calculate: async () => ({ refused: "Unavailable" }) };
  expect(() => defineTaxProvider({ ...calculator, id: "stripe", secrets: {} })).toThrow(/stripe/u);
  const tax = defineTaxProvider({ ...calculator, id: "shippo", secrets: {} });
  expect(() =>
    defineSite({ ...shop, shop: { ...shop.shop, couriers: [shippo()], taxProviders: [tax] } }),
  ).toThrow(/shippo/u);
});
