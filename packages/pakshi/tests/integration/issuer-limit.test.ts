import { money } from "pakshi";
import { expect, it } from "vitest";

import { localSite } from "../support/local.ts";
import { site } from "../types/sites/shop/src/site.ts";

it("previews and saves a seller's goods limit as money", async (context) => {
  const { visit } = await localSite(context, site);
  const { invoices } = site.system;
  const draft = {
    issuer: {
      legalName: "Moor & Loom Ltd",
      legalForm: "",
      place: {
        line1: "12 Weaver Lane",
        line2: "",
        city: "Kendal",
        region: "",
        postcode: "LA9 4AB",
        country: "GB",
      },
      taxNumberName: "VAT",
      taxNumber: "GB123456789",
      otherNumbers: [],
      footer: "",
      timeZone: "Europe/London",
      yearStarts: 4,
      invoiceFormat: "INV-",
      creditFormat: "CN-",
      width: 4,
      keepsFor: 6,
      isMain: true,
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
