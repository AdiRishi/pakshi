import { money } from "pakshi";
import { expect } from "vitest";

import { test } from "../support/local.ts";
import { seller } from "../support/seller.ts";
import { site } from "../types/sites/shop/src/site.ts";

test("previews and saves a seller's goods limit as money", async ({ local }) => {
  const { visit } = await local.site(site);
  const { invoices } = site.system;
  const draft = {
    issuer: {
      ...seller,
      collects: [
        {
          place: "GB",
          ratesOf: { country: "GB", region: "" },
          goodsUpTo: money(135, "GBP"),
          taxNumber: null,
        },
      ],
    },
    next: { invoice: null, credit_note: null },
  };
  const { result } = await visit(async () => {
    const preview = await invoices.preview(draft);
    await invoices.saveIssuer({ id: null, ...draft });
    return { preview, ...(await invoices.issuers()) };
  });
  expect(result).toMatchObject({
    preview: { invoice: "INV-0001" },
    issuers: [{ collects: [{ goodsUpTo: { minorUnits: 13500, currency: "GBP" } }] }],
  });
});
