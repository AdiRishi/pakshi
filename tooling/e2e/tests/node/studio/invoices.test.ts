import { expect } from "@playwright/test";
import { it } from "vitest";

import { addJumper, openStudio, order, staff } from "./school";

const millStreet = {
  legalName: "Mill Street Ltd",
  legalForm: "",
  place: {
    line1: "1 Mill Street",
    line2: "",
    city: "Leeds",
    region: "",
    postcode: "LS1 1AA",
    country: "GB",
  },
  taxNumberName: "VAT number",
  taxNumber: "GB123456789",
  otherNumbers: [],
  footer: "",
  timeZone: "Europe/London",
  yearStarts: 4,
  invoiceFormat: "MS-",
  creditFormat: "MSC-",
  width: 4,
  keepsFor: 6,
  isMain: true,
  collects: [],
};

it("leads from an order to its invoice and issuer, and keeps what a colleague saved meanwhile", async () => {
  const save = { issuer: millStreet, next: { invoice: null, credit_note: null } };
  const { id } = await staff.call("invoices.save_issuer", { id: null, ...save });
  const { small } = await addJumper("Invoiced jumper", 5);
  await order([small]);
  const page = await openStudio();
  const asked = { show: "to_send", search: null, cursor: null, limit: 1 } as const;
  const [placed] = (await staff.call("orders.list", asked)).items;
  await page.goto(new URL(`/studio/orders/${placed?.number}`, page.url()).href);
  await page.getByRole("link", { name: "MS-0001" }).click();
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: `Order ${placed?.number}` })).toBeVisible();
  await page.getByRole("link", { name: "See the business today" }).click();
  await page.getByRole("link", { name: "Edit" }).click();
  await page.getByLabel("Text at the end").fill("Thank you.");

  const renamed = { ...millStreet, legalName: "Mill Street Trading Ltd" };
  await staff.call("invoices.save_issuer", { ...save, id, issuer: renamed });
  await page.getByRole("button", { name: "Save" }).click();
  const change = page.getByRole("dialog", { name: "This changed while you were editing" });
  await expect(change).toContainText("Mill Street Trading Ltd");
  await change.getByRole("button", { name: "Go on with my changes" }).click();
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Mill Street Trading Ltd");
  const { issuers } = await staff.call("invoices.issuers", {});
  expect(issuers).toMatchObject([
    { ...renamed, footer: "Thank you.", next: { invoice: { number: "MS-0002" } } },
  ]);
});
