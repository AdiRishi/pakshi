import { invoices } from "@repo/invoices/contract";
import { ask } from "@repo/module/runtime";
import { expect, it } from "vitest";

import { browserOf } from "../people.ts";
import { definition, money, openSite } from "../site.ts";

const school = {
  legalName: "Mill Street School Ltd",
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
  yearStarts: 1,
  invoiceFormat: "INV-",
  creditFormat: "CN-",
  width: 4,
  keepsFor: 6,
  isMain: true,
  collects: [],
};

/** A school whose prices have 20% VAT in them. */
const openSchool = async () => {
  const { payments, ...rest } = definition;
  const tax = { name: "VAT", percent: 20 };
  const site = await openSite({
    definition: { ...rest, payments: { currencies: {}, ...payments, tax } },
  });
  await site.during(
    ask(invoices, "save_issuer", {
      id: null,
      issuer: school,
      next: { invoice: null, credit_note: null },
    }),
  );
  return site;
};

it("sends an invoice with the receipt, and a credit note for what goes back", async () => {
  const site = await openSchool();
  const asha = browserOf(site, "asha");
  const payment = await asha.buy({ title: "A class", amount: 1200 });
  expect(site.emails).toMatchObject([
    { subject: "Your receipt: A class", attached: ["INV-0001.pdf"] },
  ]);
  expect(site.emails[0]?.text).toContain("Open invoice INV-0001");

  const half = { payment, record: null, amount: money(500), keep: true };
  await site.call("payments.refund", { ...half, once: "late" });
  await site.settleDown();
  expect(site.emails.at(-1)).toMatchObject({ attached: ["CN-0001.pdf"] });

  const about = { source: "payments", sourceId: payment };
  const [invoice, credit, ...others] = await site.during(ask(invoices, "about", about));
  expect(others).toEqual([]);
  const read = (id = "") => site.during(ask(invoices, "get", { id }));
  expect((await read(invoice?.id)).document).toMatchObject({ net: 1000, gross: 1200 });
  expect((await read(credit?.id)).document).toMatchObject({
    net: 417,
    gross: 500,
    corrects: [{ number: "INV-0001" }],
  });
});

it("leaves the invoice as it is when a bank takes the money of a dispute", async () => {
  const site = await openSchool();
  const payment = await browserOf(site, "asha").buy({ title: "A class", amount: 1200 });
  const [paid] = await site.bank.payments();
  await site.bank.takeBack(paid?.reference ?? "", "dispute", 1200);
  await site.hourly();
  const about = { source: "payments", sourceId: payment };
  expect(await site.during(ask(invoices, "about", about))).toHaveLength(1);
});
