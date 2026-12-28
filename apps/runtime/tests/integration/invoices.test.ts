import { expect, it } from "vitest";

import { askAsSite, openAsColleague, openAsOwner, openSite, siteOf } from "../support/studio.ts";

it("lets the business configure issuers without giving a payment reader or visitor that right", async () => {
  await openSite(
    siteOf({
      payments: { currencies: { GBP: "stripe" } },
      roles: { reader: { label: "Bookkeeper", can: ["payments.read"] } },
    }),
  );
  const owner = await openAsOwner();
  const reader = await openAsColleague(owner, "Helen", "reader");
  const change = {
    id: null,
    issuer: {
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
      yearStarts: 4,
      invoiceFormat: "INV-",
      creditFormat: "CN-",
      width: 4,
      keepsFor: 6,
      isMain: true,
      collects: [],
    },
    next: { invoice: null, credit_note: null },
  };
  await expect(reader.call("invoices.save_issuer", change)).rejects.toMatchObject({
    code: "not_allowed",
  });
  await expect(reader.call("invoices.issuers", {})).rejects.toMatchObject({ code: "not_allowed" });
  await askAsSite("invoices.save_issuer", change, null, { guest: "visitor" });
  expect((await owner.call("invoices.issuers", {})).issuers).toEqual([]);
  const saved = await askAsSite("invoices.save_issuer", change, null);
  expect(await saved.json()).toMatchObject({ ok: { id: expect.any(String) } });
  const list = await askAsSite("invoices.issuers", {}, null);
  expect(await list.json()).toMatchObject({
    ok: { issuers: [{ legalName: "Mill Street School Ltd" }] },
  });
});
