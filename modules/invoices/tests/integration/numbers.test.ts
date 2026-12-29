import { Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Zip from "effect/encoding/Zip";
import * as Stream from "effect/Stream";
import { assert, expect, it } from "vitest";

import { documentLine } from "../../src/rules/index.ts";
import { creditOf, definition, openSite, orderOf, rangrez } from "../site.ts";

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

async function exportedRows(site: Awaited<ReturnType<typeof openSite>>) {
  const { url } = await site.ask(
    "invoices.download",
    { chosen: { search: null, kind: null, issuer: null, days: null, except: [] } },
    site.asStaff,
  );
  const zip = await (await site.open(url)).bytes();
  const csv = await Stream.succeed(zip).pipe(
    Stream.pipeThroughChannel(Zip.decode()),
    Stream.filter(({ header }) => header.path === "invoices.csv"),
    Stream.flatMap(({ body }) => body),
    Stream.decodeText(),
    Stream.mkString,
    Effect.runPromise,
  );
  return csv.split("\r\n");
}

it("exports each tax under its own heading on invoices and credit notes", async () => {
  const site = await openSite();
  await site.saveIssuer();
  const { id } = await site.saveIssuer({
    isMain: false,
    place: { ...rangrez.place, city: "Chandigarh", region: "CH", postcode: "160017" },
    taxNumber: "04AABCR1234M1Z5",
    invoiceFormat: "CH/{year}/I",
    creditFormat: "CH/{year}/C",
  });
  await site.issue(
    orderOf("chandigarh", {
      issuer: id,
      buyer: { name: "Taal Music School", place: null, taxNumber: "04AAPFR1234C1Z5" },
      lines: [lesson],
    }),
  );
  await site.issue(orderOf("jaipur", { lines: [lesson] }));
  await site.issue({ ...creditOf("jaipur"), lines: { back: 59_000 } });
  await site.settle();

  expect(await exportedRows(site)).toEqual([
    "Number,Document,Date,Issued by,Tax number of the issuer,Buyer,Tax number of the buyer,Place of supply,Currency,Rate,Before tax,CGST,SGST,UTGST,Total,Corrects",
    'CH/26-27/I00001,Invoice,2026-12-26,Rangrez Textiles Private Limited,04AABCR1234M1Z5,Taal Music School,04AAPFR1234C1Z5,"Chandigarh, India",INR,18%,1000.00,90.00,0.00,90.00,1180.00,',
    'RJ/26-27/I00001,Invoice,2026-12-26,Rangrez Textiles Private Limited,08AABCR1234M1Z5,Meera Sharma,,"Rajasthan, India",INR,18%,1000.00,90.00,90.00,0.00,1180.00,',
    'RJ/26-27/C00001,Credit note,2026-12-26,Rangrez Textiles Private Limited,08AABCR1234M1Z5,Meera Sharma,,"Rajasthan, India",INR,18%,-500.00,-45.00,-45.00,0.00,-590.00,RJ/26-27/I00001',
    "",
  ]);
});

async function kendal() {
  const site = await openSite();
  await site.saveIssuer({
    legalName: "Fells",
    place: {
      line1: "1 High Street",
      line2: "",
      city: "Kendal",
      region: "",
      postcode: "LA9 4AB",
      country: "GB",
    },
    timeZone: "Europe/London",
    taxNumberName: "VAT",
    taxNumber: "GB123456789",
    invoiceFormat: "INV-",
    creditFormat: "CN-",
    collects: [],
  });
  return site;
}

const deliveryLine = {
  source: "delivery",
  title: "Delivery",
  detail: "",
  code: null,
  unit: null,
  noTax: null,
  isDiscounted: false,
};

it("separates the standard and zero-rated shares of delivery on the invoice and its credits", async () => {
  const site = await kendal();
  const delivery = orderOf("delivery", {
    currency: "GBP",
    language: "en-GB",
    lines: [
      documentLine(
        { ...deliveryLine, unitNet: 349 },
        {
          units: 1,
          value: 395,
          taxes: [
            { name: "VAT", ppm: 200_000, of: 200_000, base: 277, amount: 46 },
            { name: "VAT", ppm: 0, of: 0, base: 118, amount: 0 },
          ],
        },
        true,
      ),
    ],
  });
  await site.issue(delivery);
  const refund = (once: string, back: number) =>
    site.issue({ ...delivery, kind: "credit_note", once, lines: { back } });
  const first = await refund("part", 99);
  await refund("rest", 296);
  await site.settle();

  assert.isNotNull(first);
  const { document } = await site.ask("invoices.get", { id: first.id }, site.asStaff);
  expect(document).toMatchObject({
    net: 87,
    taxes: [
      { rate: 200_000, taxable: 58, amount: 12 },
      { rate: 0, taxable: 29, amount: 0 },
    ],
  });
  expect(await exportedRows(site)).toEqual([
    "Number,Document,Date,Issued by,Tax number of the issuer,Buyer,Tax number of the buyer,Place of supply,Currency,Rate,Before tax,VAT,Total,Corrects",
    "INV-00001,Invoice,2026-12-26,Fells,GB123456789,Meera Sharma,,United Kingdom,GBP,20%,2.31,0.46,2.77,",
    "INV-00001,Invoice,2026-12-26,Fells,GB123456789,Meera Sharma,,United Kingdom,GBP,0%,1.18,0.00,1.18,",
    "CN-00001,Credit note,2026-12-26,Fells,GB123456789,Meera Sharma,,United Kingdom,GBP,20%,-0.58,-0.12,-0.70,INV-00001",
    "CN-00001,Credit note,2026-12-26,Fells,GB123456789,Meera Sharma,,United Kingdom,GBP,0%,-0.29,0.00,-0.29,INV-00001",
    "CN-00002,Credit note,2026-12-26,Fells,GB123456789,Meera Sharma,,United Kingdom,GBP,20%,-1.73,-0.34,-2.07,INV-00001",
    "CN-00002,Credit note,2026-12-26,Fells,GB123456789,Meera Sharma,,United Kingdom,GBP,0%,-0.89,0.00,-0.89,INV-00001",
    "",
  ]);
});

it("distinguishes equal taxable amounts from two components on one base and an exempt share", async () => {
  const site = await kendal();
  const first = { name: "A", ppm: 50_000, amount: 5 };
  const second = { name: "B", ppm: 100_000, amount: 10 };
  const item = { ...deliveryLine, unitNet: 200 };
  const separate = documentLine(
    item,
    {
      units: 1,
      value: 215,
      taxes: [
        { ...first, of: 50_000, base: 105 },
        { ...second, of: 100_000, base: 110 },
      ],
    },
    true,
  );
  const together = documentLine(
    item,
    {
      units: 1,
      value: 215,
      taxes: [
        { ...first, of: 150_000, base: 115 },
        { ...second, of: 150_000, base: 115 },
      ],
    },
    true,
  );
  await site.issue(orderOf("separate", { currency: "GBP", lines: [separate] }));
  await site.issue(orderOf("together", { currency: "GBP", lines: [together] }));
  await site.settle();

  expect(await exportedRows(site)).toEqual([
    "Number,Document,Date,Issued by,Tax number of the issuer,Buyer,Tax number of the buyer,Place of supply,Currency,Rate,Before tax,A,B,Total,Corrects",
    "INV-00001,Invoice,2026-12-26,Fells,GB123456789,Meera Sharma,,United Kingdom,GBP,5%,1.00,0.05,0.00,1.05,",
    "INV-00001,Invoice,2026-12-26,Fells,GB123456789,Meera Sharma,,United Kingdom,GBP,10%,1.00,0.00,0.10,1.10,",
    "INV-00002,Invoice,2026-12-26,Fells,GB123456789,Meera Sharma,,United Kingdom,GBP,15%,1.00,0.05,0.10,1.15,",
    "INV-00002,Invoice,2026-12-26,Fells,GB123456789,Meera Sharma,,United Kingdom,GBP,0%,1.00,0.00,0.00,1.00,",
    "",
  ]);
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
  await expect(site.saveIssuer({}, { id, next: 411 })).rejects.toThrow(/only go higher/u);
  await site.saveIssuer({}, { id, next: 500 });

  // Buyers have documents with these numbers, also when nobody issues them any more.
  await site.ask("invoices.remove_issuer", { id }, site.asStaff);
  await expect(site.saveIssuer({ legalName: "Somebody else" })).rejects.toThrow(/used already/u);
  // The same business goes on where it was.
  await site.saveIssuer();
  expect(await site.issue(orderOf("two"))).toMatchObject({ number: "RJ/26-27/I00500" });
});

it("corrects an invoice in the name in which it was issued", async () => {
  const site = await openSite();
  await site.saveIssuer();
  const pune = {
    isMain: false,
    legalName: "Rangrez Pune LLP",
    taxNumber: "27AABCR1234M1Z5",
    place: { ...rangrez.place, region: "MH", city: "Pune" },
    invoiceFormat: "MH/{year}/I",
    creditFormat: "MH/{year}/C",
  };
  const { id } = await site.saveIssuer(pune);
  await site.issue(orderOf("one", { issuer: id, lines: [lesson] }));
  // They move to another state, and then give the business up.
  await site.saveIssuer(
    {
      ...pune,
      taxNumber: "29AABCR1234M1Z5",
      place: { ...pune.place, region: "KA", city: "Mysuru" },
    },
    { id },
  );
  await site.ask("invoices.remove_issuer", { id }, site.asStaff);

  const credit = await site.issue({ ...creditOf("one"), lines: { back: 118_000 } });
  const { document } = await site.ask("invoices.get", { id: credit?.id ?? "" }, site.asStaff);
  expect(document).toMatchObject({
    number: "MH/26-27/C00001",
    seller: { legalName: "Rangrez Pune LLP", taxNumber: "27AABCR1234M1Z5" },
    place: { country: "IN", region: "MH" },
  });
  expect(document.taxes.map(({ name }) => name)).toEqual(["CGST", "SGST"]);
});

it("counts both invoices of a line that was sent in two parcels", async () => {
  const site = await openSite();
  await site.saveIssuer();
  await site.issue(orderOf("two", { once: "shop:two:parcel-1" }));
  await site.issue(orderOf("two", { once: "shop:two:parcel-2" }));
  const back = (amount: number, once: string) =>
    site.issue(orderOf("two", { once, kind: "credit_note", lines: { back: amount } }));
  // Each says ₹1,349.10.
  const credit = await back(200_000, "shop:two:back");
  const { document } = await site.ask("invoices.get", { id: credit?.id ?? "" }, site.asStaff);
  expect(document).toMatchObject({
    gross: 200_000,
    corrects: [{ number: "RJ/26-27/I00001" }, { number: "RJ/26-27/I00002" }],
  });
  await expect(back(69_821, "shop:two:more")).rejects.toThrow(/more than its invoices have/u);
  expect(await back(69_820, "shop:two:rest")).toMatchObject({ kind: "credit_note" });
});

it("takes back nothing for something that never had an invoice", async () => {
  const site = await openSite();
  await site.saveIssuer();
  expect(await site.issue({ ...creditOf("old"), lines: { back: 500 } })).toBeNull();
  await site.settle();
  expect(await site.attention()).toEqual([]);
});

it("refuses who can't issue invoices with this tax in India", async () => {
  const tax = { name: "GST", percent: 18 };
  const site = await openSite({
    definition: { ...definition, payments: { currencies: { INR: "razorpay" }, tax } },
  });
  await expect(site.saveIssuer({ taxNumber: "" })).rejects.toThrow("Write the GSTIN.");
  await expect(site.saveIssuer({ taxNumber: "27AABCR1234M1Z5" })).rejects.toThrow(
    "This GSTIN belongs to Maharashtra, and the address is in Rajasthan.",
  );
  const nowhere = { ...rangrez.place, region: "", postcode: "" };
  await expect(site.saveIssuer({ place: nowhere })).rejects.toThrow("Write the whole address.");
});

it("refuses formats that can make the same number, or grow too long", async () => {
  const site = await openSite();
  await site.saveIssuer({ invoiceFormat: "INV-{year}-", creditFormat: "CN-{year}-" });
  const second = { isMain: false, legalName: "Second", creditFormat: "C2-{year}-" };
  // It meets the other one in the next tax year.
  await expect(site.saveIssuer({ ...second, invoiceFormat: "INV-27-28-" })).rejects.toThrow(
    /used already/u,
  );
  // The 11th of one would be the first of the other.
  await expect(site.saveIssuer({ ...second, invoiceFormat: "INV-{year}-1" })).rejects.toThrow(
    /used already/u,
  );
  // The first hundred would fit.
  await expect(
    site.saveIssuer({ ...second, invoiceFormat: "JAIPUR/{year}/I", width: 2 }),
  ).rejects.toThrow("JAIPUR/26-27/I999999 is longer.");
});

it("begins a day and a tax year where the business is", async () => {
  const site = await openSite({ definition: { ...definition, timeZone: "Europe/London" } });
  await site.saveIssuer();
  // Half past one in the night of 1 April in Jaipur.
  site.clock.now = Date.parse("2027-03-31T20:00:00Z");
  const invoice = await site.issue(orderOf("one", { suppliedAt: site.clock.now }));
  expect(invoice?.number).toBe("RJ/27-28/I00001");
  const { document } = await site.ask("invoices.get", { id: invoice?.id ?? "" }, site.asStaff);
  expect(document).toMatchObject({ issuedOn: "2027-04-01", suppliedOn: "2027-04-01" });
});

it("retains the registration in effect at the sale and rejects stale changes", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  const {
    issuers: [original],
  } = await site.ask("invoices.issuers", {}, site.asStaff);
  if (!original) throw new Error("Missing issuer");
  const sold = site.clock.now;
  site.clock.now += 60_000;
  await site.saveIssuer({ legalName: "New name", collects: [] }, { id });
  await expect(
    site.ask(
      "invoices.save_issuer",
      {
        id,
        issuer: rangrez,
        next: { invoice: null, credit_note: null },
        expected: { revision: original.revision, next: original.next },
      },
      site.asStaff,
    ),
  ).rejects.toMatchObject({ code: "condition" });
  const history = await site.ask("invoices.issuer_history", { id }, site.asStaff);
  expect(history).toMatchObject([
    { legalName: rangrez.legalName, collects: rangrez.collects, until: sold + 60_000 },
    { legalName: "New name", collects: [], until: null },
  ]);
  const invoice = await site.issue(orderOf("delayed", { suppliedAt: sold }));
  const shown = await site.ask("invoices.get", { id: invoice?.id ?? "" }, site.asStaff);
  expect(shown.document.seller.legalName).toBe(rangrez.legalName);
});

it("keeps the next serial after the last document in a series expires", async () => {
  const site = await openSite();
  const issuer = { invoiceFormat: "SALE/" };
  const { id } = await site.saveIssuer(issuer);
  await site.issue(orderOf("one"));
  await site.settle();
  site.clock.now = Date.parse("2034-12-27T09:00:00Z");
  await site.tick();
  await expect(site.saveIssuer(issuer, { id, next: 1 })).rejects.toMatchObject({
    code: "condition",
  });
  expect(await site.issue(orderOf("two"))).toMatchObject({ number: "SALE/00002" });
});

it("corrects just the selected parcel without changing its seller or rounding", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  const first = await site.issue(orderOf("two", { once: "parcel-1" }));
  await site.issue(orderOf("two", { once: "parcel-2" }));
  await site.saveIssuer({ legalName: "New owner", taxNumber: "08AABCR1234M2Z5" }, { id });
  const { invoice, credit_note } = await site.correct("two", first?.number ?? "");
  const replacement = await site.ask("invoices.get", { id: invoice.id }, site.asStaff);
  expect(replacement.document).toMatchObject({
    seller: { legalName: rangrez.legalName, taxNumber: rangrez.taxNumber },
    lines: [
      { quantity: 1, net: 128486, discount: 14276, taxes: [{ amount: 3212 }, { amount: 3212 }] },
    ],
    corrects: [{ number: "RJ/26-27/I00001" }, { number: "RJ/26-27/C00001" }],
  });
  const credit = await site.ask("invoices.get", { id: credit_note.id }, site.asStaff);
  expect(credit.document).toMatchObject({
    corrects: [{ number: "RJ/26-27/I00001" }],
    lines: [{ invoice: "RJ/26-27/I00001", source: "kurta", gross: 134910 }],
  });
});

it("refuses a credit that substitutes a different tax with the same amount", async () => {
  const site = await openSite();
  await site.saveIssuer();
  await site.issue(orderOf("one"));
  const credit = creditOf("one");
  if ("back" in credit.lines) throw new Error("Expected an item credit");
  const [line] = credit.lines;
  await expect(
    site.issue({
      ...credit,
      lines: [{ ...line, taxes: [{ name: "IGST", rate: 50000, taxable: 128486, amount: 6424 }] }],
    }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await site.issue(credit)).toMatchObject({ number: "RJ/26-27/C00001" });
});

it("stops a series before the next serial exceeds its configured country limit", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer({}, { next: 999_999 });
  expect(await site.issue(orderOf("last"))).toMatchObject({ number: "RJ/26-27/I999999" });
  await expect(site.issue(orderOf("another"))).rejects.toMatchObject({ code: "invalid" });
  await site.saveIssuer({ invoiceFormat: "RJ2/I" }, { id });
  expect(await site.issue(orderOf("another"))).toMatchObject({ number: "RJ2/I00001" });
});

it("reserves a credit before the invoice has a number and carries the same remainder into issuance", async () => {
  const site = await openSite();
  await site.issue(orderOf("one"));
  await site.issue({ ...creditOf("one"), lines: { back: 67455 } });
  const left = { source: "kurta", gross: 67455, net: 64243 };
  expect(await site.remaining("one")).toMatchObject([left]);
  await site.saveIssuer();
  await site.settle();
  expect(await site.remaining("one")).toMatchObject([{ ...left, invoice: "RJ/26-27/I00001" }]);
  await site.issue({ ...creditOf("one"), once: "final", lines: { back: 67455 } });
  expect(await site.remaining("one")).toEqual([]);
});
