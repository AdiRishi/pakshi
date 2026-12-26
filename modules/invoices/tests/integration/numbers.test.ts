import { Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { creditOf, openSite, orderOf, rangrez } from "../site.ts";

const full = new Refusal({ code: "full", message: "There is nothing left to send." });

it("gives consecutive numbers, and leaves none out when an order fails", async () => {
  const site = await openSite();
  await site.saveIssuer();
  await expect(site.issue(orderOf("lost"), Effect.fail(full))).rejects.toThrow(full.message);
  const both = await Promise.all([site.issue(orderOf("one")), site.issue(orderOf("two"))]);
  // The same parcel again, because its job ran twice.
  const again = await site.issue(orderOf("one"));
  expect([...both, again].map((one) => one?.number)).toEqual([
    "RJ/26-27/I00001",
    "RJ/26-27/I00002",
    "RJ/26-27/I00001",
  ]);
  site.clock.now = Date.parse("2027-04-01T09:00:00Z");
  expect(await site.issue(orderOf("three"))).toMatchObject({ number: "RJ/27-28/I00001" });
});

it("lists the documents of this tax year, which begins in April in India", async () => {
  const site = await openSite();
  await site.saveIssuer();
  for (const [order, day] of [
    ["before", "2027-03-31"],
    ["first", "2027-04-01"],
    ["later", "2028-01-15"],
  ] as const) {
    site.clock.now = Date.parse(`${day}T09:00:00Z`);
    await site.issue(orderOf(order));
  }
  const { items } = await site.ask(
    "invoices.list",
    { search: null, cursor: null, kind: null, issuer: null, days: "tax_year" },
    site.asStaff,
  );
  expect(items.map(({ issuedOn }) => issuedOn)).toEqual(["2028-01-15", "2027-04-01"]);
});

it("credits what an invoice says, and never more", async () => {
  const site = await openSite();
  await site.saveIssuer();
  await site.issue(orderOf("one"));
  const credit = await site.issue(creditOf("one"));
  expect(credit?.number).toBe("RJ/26-27/C00001");
  const { document } = await site.ask("invoices.get", { id: credit?.id ?? "" }, site.asStaff);
  expect(document).toMatchObject({
    corrects: [{ number: "RJ/26-27/I00001", issuedOn: "2026-12-26" }],
    net: 128_486,
    gross: 134_910,
  });
  await expect(site.issue({ ...creditOf("one"), once: "shop:one:second" })).rejects.toThrow(
    /takes back more of "Indigo kurta"/u,
  );
});

/** ₹1,180.00 with 18% in it, from a seller that only knows the whole rate, as payments does. */
const lesson = {
  source: "all",
  title: "Singing for beginners",
  detail: "",
  code: null,
  unit: null,
  quantity: 1,
  unitNet: 100_000,
  discount: 0,
  net: 100_000,
  taxes: [{ name: "GST", rate: 180_000, taxable: 100_000, amount: 18_000 }],
  gross: 118_000,
  noTax: null,
};

it("splits India's tax by region, and gives all of it back in parts", async () => {
  const site = await openSite();
  await site.saveIssuer();
  const taxesOf = async (id = "") =>
    (await site.ask("invoices.get", { id }, site.asStaff)).document.taxes.map(
      ({ name, rate, amount }) => [name, rate, amount],
    );
  const near = await site.issue(orderOf("near", { lines: [lesson] }));
  expect(await taxesOf(near?.id)).toEqual([
    ["CGST", 90_000, 9000],
    ["SGST", 90_000, 9000],
  ]);
  const far = await site.issue(
    orderOf("far", { lines: [lesson], place: { country: "IN", region: "MH" } }),
  );
  expect(await taxesOf(far?.id)).toEqual([["IGST", 180_000, 18_000]]);

  const back = (once: string, minorUnits: number) =>
    site.issue({ ...creditOf("near"), once, lines: { back: minorUnits } });
  const [first, second] = [await back("first", 50_001), await back("second", 67_999)];
  const { net, taxes } = (await site.ask("invoices.get", { id: first?.id ?? "" }, site.asStaff))
    .document;
  expect([net, ...taxes.map(({ taxable }) => taxable)]).toEqual([42_373, 42_373, 42_373]);
  expect(await taxesOf(first?.id)).toEqual([
    ["CGST", 90_000, 3814],
    ["SGST", 90_000, 3814],
  ]);
  expect(await taxesOf(second?.id)).toEqual([
    ["CGST", 90_000, 5186],
    ["SGST", 90_000, 5186],
  ]);
  await expect(back("third", 1)).rejects.toThrow(/more than its invoices have/u);
});

it("keeps a document as it was when the business changes its name", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  const invoice = await site.issue(orderOf("one"));
  await site.saveIssuer({ legalName: "Rangrez India Limited" }, { id });
  const shown = await site.ask("invoices.get", { id: invoice?.id ?? "" }, site.asStaff);
  expect(shown.document.seller.legalName).toBe(rangrez.legalName);

  // Another registration becomes the main one, and the tax was paid under the first.
  await site.saveIssuer({ invoiceFormat: "MH/{year}/I", creditFormat: "MH/{year}/C" });
  expect(await site.issue(creditOf("one"))).toMatchObject({ number: "RJ/26-27/C00001" });
});

it("issues what was sold before anybody said who issues, in its order", async () => {
  const site = await openSite();
  expect(await site.issue(orderOf("one"))).toBeNull();
  expect(await site.issue(creditOf("one"))).toBeNull();
  await site.settle();
  expect(await site.attention()).toMatchObject([
    { title: "2 invoices wait for the name of your business" },
  ]);
  await site.saveIssuer();
  await site.settle();
  const { items } = await site.ask(
    "invoices.list",
    { search: null, cursor: null, kind: null, issuer: null, days: null },
    site.asStaff,
  );
  expect(items.map(({ number }) => number).toSorted()).toEqual([
    "RJ/26-27/C00001",
    "RJ/26-27/I00001",
  ]);
  expect(await site.attention()).toEqual([]);
});

it("refuses numbers that the law or another issuer doesn't allow", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  const other = { isMain: false, creditFormat: "MH/{year}/C" };
  await expect(site.saveIssuer({ ...other, invoiceFormat: "MAHARASHTRA/{year}/" })).rejects.toThrow(
    /16 characters/u,
  );
  await expect(site.saveIssuer({ ...other, invoiceFormat: rangrez.invoiceFormat })).rejects.toThrow(
    /used already/u,
  );

  await expect(site.saveIssuer({ ...other, taxNumber: "08AABCR1234" })).rejects.toThrow(
    "A GSTIN looks like 08AAPFR1234C1Z5.",
  );

  await site.saveIssuer({}, { id, next: 412 });
  expect(await site.issue(orderOf("one"))).toMatchObject({ number: "RJ/26-27/I00412" });
  // The form sends the number that it shows, and that one is right.
  await site.saveIssuer({}, { id, next: 413 });
  await expect(site.saveIssuer({}, { id, next: 500 })).rejects.toThrow(/left out/u);

  // Buyers have documents with these numbers, also when nobody issues them any more.
  await site.ask("invoices.remove_issuer", { id }, site.asStaff);
  await expect(site.saveIssuer()).rejects.toThrow(/used already/u);
});
