import type { SiteDefinition } from "@repo/definition";
import { invoices, type IssuerForm } from "@repo/invoices/contract";
import { ask } from "@repo/module/runtime";
import { expect, it } from "vitest";

import { browserOf } from "../people.ts";
import { definition, money, openSite, type TestSite } from "../site.ts";

const school = {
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

const withTax = (tax: { readonly name: string; readonly percent: number }): SiteDefinition => {
  const { payments, ...rest } = definition;
  return { ...rest, payments: { currencies: {}, ...payments, tax } };
};
const saveIssuer = (site: TestSite, issuer: IssuerForm = school) =>
  site.during(
    ask(invoices, "save_issuer", {
      id: null,
      issuer,
      next: { invoice: null, credit_note: null },
    }),
  );
const vat = withTax({ name: "VAT", percent: 20 });

/** A school whose prices have 20% VAT in them. */
const openSchool = async () => {
  const site = await openSite({ definition: vat });
  await saveIssuer(site);
  return site;
};

const documentsOf = async (site: TestSite, payment: string) => {
  const about = { source: "payments", sourceId: payment };
  const all = await site.during(ask(invoices, "about", about));
  return Promise.all(
    all.map(async ({ id }) => (await site.during(ask(invoices, "get", { id }))).document),
  );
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

it("tells of money that goes back for something that never had an invoice", async () => {
  const site = await openSite();
  const payment = await browserOf(site, "asha").buy({ title: "A class", amount: 1200 });
  // The business registers for the tax afterwards.
  await site.release(vat);
  await saveIssuer(site);
  await site.call("payments.refund", {
    payment,
    record: null,
    amount: null,
    keep: null,
    once: null,
  });
  await site.settleDown();
  expect(site.emails.at(-1)).toMatchObject({
    subject: "Your money goes back: A class",
    attached: [],
  });
  expect(site.events.map(({ name }) => name)).toEqual(["payment.paid", "payment.refunded"]);
  expect(await documentsOf(site, payment)).toEqual([]);
});

it("gives a credit note also after the tax was taken out of the site's code", async () => {
  const site = await openSchool();
  const payment = await browserOf(site, "asha").buy({ title: "A class", amount: 1200 });
  await site.release(definition);
  await site.call("payments.refund", {
    payment,
    record: null,
    amount: null,
    keep: null,
    once: null,
  });
  await site.settleDown();
  expect((await documentsOf(site, payment)).map(({ number }) => number)).toEqual([
    "INV-0001",
    "CN-0001",
  ]);
});

it("sends the buyer an invoice that had to wait for the name of the business", async () => {
  const site = await openSite({ definition: vat });
  await browserOf(site, "asha").buy({ title: "A class", amount: 1200 });
  expect(site.emails).toMatchObject([{ subject: "Your receipt: A class", attached: [] }]);
  await saveIssuer(site);
  await site.settleDown();
  expect(site.emails).toHaveLength(2);
  expect(site.emails[1]).toMatchObject({
    to: "asha@home.example",
    subject: "Invoice INV-0001 for A class",
    attached: ["INV-0001.pdf"],
  });
  expect(site.emails[1]?.text).toContain("It comes after your receipt");
  const nothing = { search: null, cursor: null, kind: null, issuer: null, days: null };
  const { items } = await site.during(ask(invoices, "list", nothing));
  expect(items).toMatchObject([{ number: "INV-0001", isLate: true }]);
});

it("sends the receipt and the event also if nobody can issue the invoice", async () => {
  const site = await openSchool();
  await site.rows("ALTER TABLE invoices_series RENAME TO broken");
  await browserOf(site, "asha").buy({ title: "A class", amount: 1200 });
  expect(site.emails).toMatchObject([{ subject: "Your receipt: A class", attached: [] }]);
  expect(site.events.map(({ name }) => name)).toEqual(["payment.paid"]);

  await site.rows("ALTER TABLE broken RENAME TO invoices_series");
  await site.settleDown();
  expect(site.emails.at(-1)).toMatchObject({ attached: ["INV-0001.pdf"] });
});

const jaipur: IssuerForm = {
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

it("asks a buyer in India for their state, because the tax depends on it", async () => {
  const site = await openSite({ definition: withTax({ name: "GST", percent: 18 }) });
  await saveIssuer(site, jaipur);
  const asha = browserOf(site, "asha");
  const sale = { title: "A course", taxCode: "999293", amount: 50_000, currency: "INR" };
  const { id, url } = await asha.start(sale);
  const page = await asha.get(url);
  expect(page.text).toContain("State (India)");
  const refused = await asha.press(url, page, { country: "IN" });
  expect(refused.text).toContain("Choose where you are.");
  await asha.payAt(url, { answers: { country: "IN", region: "MH" } });
  expect(await documentsOf(site, id)).toMatchObject([
    {
      place: { country: "IN", region: "MH" },
      lines: [{ code: "999293" }],
      taxes: [{ name: "IGST", amount: 7627 }],
    },
  ]);

  // The site can say it too, and then nobody is asked.
  const place = { ...jaipur.place, line1: "", city: "", postcode: "" };
  const known = await asha.start({
    ...sale,
    title: "Another course",
    buyer: { name: "Asha Verma", email: null, place },
  });
  expect((await asha.get(known.url)).text).not.toContain("State (India)");
  await asha.payAt(known.url);
  expect(await documentsOf(site, known.id)).toMatchObject([
    { buyer: { name: "Asha Verma" }, taxes: [{ name: "CGST" }, { name: "SGST" }] },
  ]);
});

it("takes the tax of the buyer's state also for an invoice that had to wait", async () => {
  const site = await openSite({ definition: withTax({ name: "GST", percent: 18 }) });
  const asha = browserOf(site, "asha");
  const place = { ...jaipur.place, line1: "", city: "", region: "MH", postcode: "" };
  const { id, url } = await asha.start({
    title: "A course",
    amount: 50_000,
    currency: "INR",
    buyer: { name: "Asha Verma", email: null, place },
  });
  await asha.payAt(url);
  await saveIssuer(site, jaipur);
  await site.settleDown();
  expect(await documentsOf(site, id)).toMatchObject([
    { place: { country: "IN", region: "MH" }, taxes: [{ name: "IGST", amount: 7627 }] },
  ]);
});

it("asks a buyer of a French business for their name and address, which they can keep", async () => {
  const site = await openSite({ definition: vat });
  await saveIssuer(site, {
    ...school,
    legalName: "Atelier des Voix",
    legalForm: "SARL au capital de 10 000 €",
    place: { ...school.place, city: "Nantes", postcode: "44000", country: "FR" },
    taxNumberName: "N° TVA",
    taxNumber: "FR40123456824",
    otherNumbers: [{ name: "SIREN", number: "123 456 824" }],
    timeZone: "Europe/Paris",
    keepsFor: 11,
  });
  const guest = browserOf(site, null, "guest-1");
  const sale = { title: "A course", amount: 1200, email: "elodie@maison.example" };
  const { id, url } = await guest.start(sale);
  const page = await guest.get(url);
  const refused = await guest.press(url, page, { country: "FR" });
  expect(refused.text).toContain("Write your name.");
  const address = { line1: "3 rue des Lilas", postcode: "44000", city: "Nantes", country: "FR" };
  await guest.payAt(url, { answers: { name: "Élodie Martin", ...address } });
  expect(await documentsOf(site, id)).toMatchObject([
    { buyer: { name: "Élodie Martin", place: address }, place: { country: "FR" } },
  ]);

  const other = browserOf(site, null, "guest-2");
  const second = await other.start({ ...sale, title: "Another course" });
  await other.payAt(second.url, {
    answers: { name: "Paul Roy", country: "FR", withheld: "true" },
  });
  expect(await documentsOf(site, second.id)).toMatchObject([
    { buyer: { name: "Paul Roy", place: { line1: "", country: "FR" } } },
  ]);
});
