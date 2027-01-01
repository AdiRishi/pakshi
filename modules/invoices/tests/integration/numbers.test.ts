import { wireMoney } from "@repo/definition/wire";
import { ask, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Zip from "effect/encoding/Zip";
import * as Stream from "effect/Stream";
import { assert, expect, it } from "vitest";

import { invoices } from "../../src/contract/index.ts";
import { documentLine } from "../../src/rules/documents.ts";
import {
  businessOrder,
  creditOf,
  definition,
  kurta,
  openSite,
  orderOf,
  rangrez,
  seller,
} from "../site.ts";

const full = new Refusal({ code: "full", message: "There is nothing left to send." });

it("rolls back a failed sale and gives simultaneous sales distinct consecutive numbers", async () => {
  const site = await openSite();
  await site.saveIssuer();
  await expect(site.issue(orderOf("lost"), Effect.fail(full))).rejects.toMatchObject({
    code: "full",
  });
  const both = await Promise.all([site.issue(orderOf("one")), site.issue(orderOf("two"))]);
  expect(new Set(both.map((invoice) => invoice?.number))).toEqual(
    new Set(["RJ/26-27/I00001", "RJ/26-27/I00002"]),
  );
  expect(await site.issue(orderOf("one"))).toEqual(both[0]);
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
  await expect(site.issue({ ...creditOf("one"), once: "shop:one:second" })).rejects.toMatchObject({
    code: "condition",
  });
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
  await expect(back("third", 1)).rejects.toMatchObject({ code: "condition" });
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
      buyer: {
        kind: "business",
        name: "Taal Music School",
        place: {
          ...rangrez.place,
          line1: "22 Sector 17",
          city: "Chandigarh",
          region: "CH",
          postcode: "160017",
        },
        taxNumber: { name: "GSTIN", number: "04AAPFR1234C1Z5" },
        otherNumbers: [],
      },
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

it("bills the business when the seller changes before numbering", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  await site.request(businessOrder(id));
  expect(await site.ask("invoices.issuers", {}, site.asStaff)).toMatchObject({ waiting: 1 });
  await site.saveIssuer({ legalName: "Rangrez India Limited" }, { id });
  await site.settle();
  const [invoice] = await site.available("company");
  assert.isDefined(invoice);
  expect(await site.ask("invoices.get", { id: invoice.id }, site.asStaff)).toMatchObject({
    sourceAttempt: "winning-attempt",
    document: {
      number: "RJ/26-27/I00001",
      seller: { legalName: "Rangrez Textiles Private Limited" },
      buyer: {
        kind: "business",
        name: "Lagoon Textiles Ltd",
        place: {
          line1: "8 Royal Road",
          line2: "Suite 4",
          city: "Port Louis",
          postcode: "11328",
          country: "MU",
        },
        taxNumber: { name: "VAT", number: "20456789" },
        otherNumbers: [{ name: "BRN", number: "C07012345" }],
      },
      place: { country: "IN", region: "RJ" },
      currency: "INR",
      payment: "deposit",
      calculation: "review-42",
      lines: [
        {
          source: "kurta",
          gross: 134910,
          taxes: [
            { name: "CGST", amount: 3212 },
            { name: "SGST", amount: 3212 },
          ],
        },
      ],
    },
  });
});

it("does not infer the supply region from a business billing address", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  const { buyer } = businessOrder(id);
  const invoice = await site.issue(orderOf("lesson", { buyer, lines: [lesson] }));
  assert.isNotNull(invoice);
  const { document } = await site.ask("invoices.get", { id: invoice.id }, site.asStaff);
  expect(document.place).toEqual({ country: "IN", region: "RJ" });
  expect(document.taxes).toMatchObject([{ name: "CGST" }, { name: "SGST" }]);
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

it("links a waiting credit to the sale once staff add the first issuer", async () => {
  const site = await openSite();
  expect(await site.issue(orderOf("one"))).toBeNull();
  expect(await site.issue(creditOf("one"))).toBeNull();
  await site.settle();
  expect(await site.attention()).toMatchObject([{ opens: { place: "issuers" } }]);
  expect(await site.ask("invoices.issuers", {}, site.asStaff)).toMatchObject({ waiting: 2 });
  await site.saveIssuer();
  await site.settle();
  expect(await site.copies("one")).toMatchObject([
    { number: "RJ/26-27/I00001", gross: 134_910 },
    { number: "RJ/26-27/C00001", gross: 134_910, corrects: [{ number: "RJ/26-27/I00001" }] },
  ]);
  expect(await site.attention()).toEqual([]);
});

it("reserves an advanced series for the same business after removal and reinstatement", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  await site.saveIssuer({}, { id, next: 412 });
  expect(await site.issue(orderOf("one"))).toMatchObject({ number: "RJ/26-27/I00412" });
  // The form sends the number that it shows, and that one is right.
  await site.saveIssuer({}, { id, next: 413 });
  await expect(site.saveIssuer({}, { id, next: 411 })).rejects.toMatchObject({ code: "condition" });
  await site.saveIssuer({}, { id, next: 500 });

  // Buyers have documents with these numbers, also when nobody issues them any more.
  await site.ask("invoices.remove_issuer", { id }, site.asStaff);
  await expect(site.saveIssuer({ legalName: "Somebody else" })).rejects.toMatchObject({
    code: "invalid",
    fields: ["invoiceFormat"],
  });
  // The same business goes on where it was.
  await site.saveIssuer();
  expect(await site.issue(orderOf("two"))).toMatchObject({ number: "RJ/26-27/I00500" });
});

it("credits under the original registration after the issuer moves and closes", async () => {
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
  await expect(site.issue(creditOf("two"))).rejects.toMatchObject({ code: "condition" });
  // Each says ₹1,349.10.
  const credit = await back(200_000, "shop:two:back");
  const { document } = await site.ask("invoices.get", { id: credit?.id ?? "" }, site.asStaff);
  expect(document).toMatchObject({
    gross: 200_000,
    corrects: [{ number: "RJ/26-27/I00001" }, { number: "RJ/26-27/I00002" }],
  });
  await expect(back(69_821, "shop:two:more")).rejects.toMatchObject({ code: "condition" });
  const second = { ...creditOf("two"), lines: { back: 34_910, invoice: "RJ/26-27/I00002" } };
  expect(await site.issue(second)).toMatchObject({ number: "RJ/26-27/C00002" });
  expect(await site.remaining("two")).toMatchObject([
    { invoice: "RJ/26-27/I00001", gross: 34_910 },
  ]);
  expect(await back(34_910, "shop:two:rest")).toMatchObject({ number: "RJ/26-27/C00003" });
  expect(await site.remaining("two")).toEqual([]);
});

it("leaves no credit or pending work for a sale without an invoice", async () => {
  const site = await openSite();
  await site.saveIssuer();
  expect(await site.issue({ ...creditOf("old"), lines: { back: 500 } })).toBeNull();
  await site.settle();
  expect(await site.copies("old")).toEqual([]);
  expect(await site.ask("invoices.issuers", {}, site.asStaff)).toMatchObject({ waiting: 0 });
  expect(await site.attention()).toEqual([]);
});

it("requires a GSTIN for taxed direct payments even when the shop collects nowhere", async () => {
  const site = await openSite({
    definition: {
      ...definition,
      payments: { currencies: { INR: "razorpay" }, tax: { name: "GST", percent: 18 } },
    },
  });
  const law = await site.ask(
    "invoices.country",
    { country: "IN" },
    {
      staff: { ...site.asStaff.staff, permissions: ["settings.edit"] },
    },
  );
  expect(law.taxNumber).toMatchObject({ name: "GSTIN", neededForPayments: true });
  await expect(site.saveIssuer({ collects: [], taxNumber: "" })).rejects.toMatchObject({
    code: "invalid",
    fields: ["taxNumber"],
  });
  await site.saveIssuer({ collects: [] });
  expect((await site.ask("invoices.issuers", {}, site.asStaff)).issuers).toMatchObject([
    { taxNumber: "08AABCR1234M1Z5", collects: [] },
  ]);
});

it("identifies invalid Indian tax registrations and incomplete addresses", async () => {
  const tax = { name: "GST", percent: 18 };
  const site = await openSite({
    definition: { ...definition, payments: { currencies: { INR: "razorpay" }, tax } },
  });
  for (const taxNumber of ["", "08AABCR1234", "27AABCR1234M1Z5"]) {
    await expect(site.saveIssuer({ taxNumber })).rejects.toMatchObject({
      code: "invalid",
      fields: ["taxNumber"],
    });
  }
  const nowhere = { ...rangrez.place, region: "", postcode: "" };
  await expect(site.saveIssuer({ place: nowhere })).rejects.toMatchObject({
    code: "invalid",
    fields: ["place"],
  });
  expect((await site.ask("invoices.issuers", {}, site.asStaff)).issuers).toEqual([]);
});

it("rejects nonpositive goods limits and unknown currencies before saving the issuer", async () => {
  const site = await openSite();
  for (const goodsUpTo of [wireMoney(0, "GBP"), wireMoney(-1, "GBP"), wireMoney(13500, "ZZZ")]) {
    const collects = [
      { place: "GB", ratesOf: { country: "GB", region: "" }, goodsUpTo, taxNumber: null },
    ];
    await expect(site.saveIssuer({ collects })).rejects.toMatchObject({
      code: "invalid",
      fields: ["collects"],
    });
  }
  expect((await site.ask("invoices.issuers", {}, site.asStaff)).issuers).toEqual([]);
});

it("rejects invoice formats that overlap another series or leave too few digits", async () => {
  const site = await openSite();
  await site.saveIssuer({ invoiceFormat: "I-{year}-", creditFormat: "CN-{year}-" });
  const second = { isMain: false, legalName: "Second", creditFormat: "C2-{year}-" };
  for (const invoiceFormat of ["I-{year}-", "I-27-28-", "I-{year}-1", "JAIPUR/{year}/I"]) {
    await expect(site.saveIssuer({ ...second, invoiceFormat, width: 2 })).rejects.toMatchObject({
      code: "invalid",
      fields: ["invoiceFormat"],
    });
  }
  await site.saveIssuer({ ...second, invoiceFormat: "I2-{year}-", width: 2 });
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
  assert.isNotNull(first);
  const { invoice, credit_note } = await site.correct("two", first.number);
  expect(await site.correct("two", first.number)).toEqual({ invoice, credit_note });
  const replacement = await site.ask("invoices.get", { id: invoice.id }, site.asStaff);
  expect(replacement.document).toMatchObject({
    buyer: { name: "Meera Kapoor" },
    seller: { legalName: rangrez.legalName, taxNumber: rangrez.taxNumber },
    lines: [
      { quantity: 1, net: 128486, discount: 14276, taxes: [{ amount: 3212 }, { amount: 3212 }] },
    ],
    corrects: [{ number: "RJ/26-27/I00001" }, { number: "RJ/26-27/C00001" }],
  });
  const credit = await site.ask("invoices.get", { id: credit_note.id }, site.asStaff);
  expect(credit.document).toMatchObject({
    buyer: { name: "Meera Sharma" },
    replacedBy: "RJ/26-27/I00003",
    corrects: [{ number: "RJ/26-27/I00001" }],
    lines: [{ invoice: "RJ/26-27/I00001", source: "kurta", gross: 134910 }],
  });
});

it("corrects billing without moving an individual's supply to the billing region", async () => {
  const site = await openSite();
  await site.saveIssuer();
  const original = await site.issue(orderOf("class", { lines: [lesson] }));
  assert.isNotNull(original);
  const buyer = {
    kind: "individual" as const,
    name: "Meera Kapoor",
    place: {
      ...rangrez.place,
      line1: "18 MG Road",
      city: "Pune",
      region: "MH",
      postcode: "411001",
    },
  };
  const { invoice } = await site.during(
    ask(invoices, "correct", {
      source: "shop",
      sourceId: "class",
      once: "shop:class:billing",
      number: original.number,
      reason: "Billing address",
      billingOnly: true,
      buyer,
    }),
  );
  const { document } = await site.ask("invoices.get", { id: invoice.id }, site.asStaff);
  expect(document).toMatchObject({
    buyer,
    place: { country: "IN", region: "RJ" },
    taxes: [
      { name: "CGST", amount: 9000 },
      { name: "SGST", amount: 9000 },
    ],
  });
});

it("leaves the item discount on the invoice when a goodwill credit returns no units", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  await site.issue({ ...businessOrder(id), lines: [{ ...kurta, grossDiscount: 14_990 }] });
  const credit = await site.issue({ ...creditOf("company"), lines: { back: 500 } });
  assert.isNotNull(credit);
  const { document } = await site.ask("invoices.get", { id: credit.id }, site.asStaff);
  expect(document.lines).toMatchObject([{ quantity: 0, grossDiscount: 0 }]);
  expect(await site.remaining("company")).toMatchObject([{ quantity: 1, grossDiscount: 14_990 }]);
});

it("credits later returns to the corrected business after restore", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  const order = businessOrder(id);
  const original = await site.issue({
    ...order,
    lines: [
      {
        ...kurta,
        quantity: 3,
        discount: 42_828,
        grossDiscount: 44_970,
        net: 385_458,
        taxes: kurta.taxes.map((tax) => ({ ...tax, taxable: 385_458, amount: 9636 })),
        gross: 404_730,
      },
    ],
  });
  assert.isNotNull(original);
  await site.issue({
    ...order,
    once: "shop:company:extra",
    sale: { ...order.sale, calculation: "review-43" },
    lines: [{ ...kurta, source: "extra" }],
  });
  const returned = { ...kurta, grossDiscount: 14_990 };
  await site.issue({ ...creditOf("company"), lines: [returned] });
  await site.settle();
  const restore = await site.backUp();
  site.clock.now = Date.parse("2026-12-29T09:00:00Z");
  const buyer = {
    kind: "business" as const,
    name: "Lagoon Trading Ltd",
    place: {
      line1: "27 Queen Street",
      line2: "",
      city: "Port Louis",
      postcode: "11328",
      region: "",
      country: "MU",
    },
    taxNumber: { name: "VAT", number: "20456790" },
    otherNumbers: [{ name: "BRN", number: "C07012346" }],
  };
  const correct = () =>
    site.during(
      ask(invoices, "correct", {
        once: "shop:company:billing",
        source: "shop",
        sourceId: "company",
        number: original.number,
        reason: "Company registration",
        billingOnly: true,
        buyer,
      }),
    );
  const pair = await correct();
  expect(await correct()).toEqual(pair);
  await site.settle();
  await restore();
  await site.attach("company");
  expect(await correct()).toEqual(pair);

  const later = { ...creditOf("company"), once: "shop:company:return", lines: [returned] as const };
  const note = await site.issue(later);
  assert.isNotNull(note);
  await site.settle();
  expect(await site.issue(later)).toEqual(note);
  const get = (id: string) => site.ask("invoices.get", { id }, site.asStaff);
  const shared = {
    issuedOn: "2026-12-29",
    suppliedOn: "2026-12-26",
    place: { country: "IN", region: "RJ" },
    taxOn: "2026-12-26",
    calculation: "review-42",
    payment: "deposit",
    reason: "Company registration",
    gross: 269_820,
    taxes: [
      { name: "CGST", amount: 6424 },
      { name: "SGST", amount: 6424 },
    ],
  };
  expect(await get(original.id)).toMatchObject({
    isReplaced: true,
    document: { buyer: order.buyer, gross: 404_730, lines: [{ quantity: 3 }] },
  });
  expect(await get(pair.credit_note.id)).toMatchObject({
    sourceAttempt: "winning-attempt",
    document: {
      ...shared,
      buyer: order.buyer,
      replacedBy: "RJ/26-27/I00003",
      corrects: [{ number: original.number }],
      lines: [
        { invoice: original.number, calculation: "review-42", quantity: 2, grossDiscount: 29_980 },
      ],
    },
  });
  expect(await get(pair.invoice.id)).toMatchObject({
    sourceAttempt: "winning-attempt",
    document: {
      ...shared,
      buyer,
      corrects: [{ number: original.number }, { number: "RJ/26-27/C00002" }],
      lines: [
        { source: "kurta", quantity: 2, net: 256_972, discount: 28_552, grossDiscount: 29_980 },
      ],
    },
  });
  expect((await get(note.id)).document).toMatchObject({
    buyer,
    calculation: "review-42",
    corrects: [{ number: pair.invoice.number }],
    lines: [{ ...returned, invoice: pair.invoice.number, calculation: "review-42" }],
  });
  expect(await site.remaining("company")).toMatchObject([
    { source: "extra", invoice: "RJ/26-27/I00002", gross: 134_910 },
    {
      source: "kurta",
      invoice: pair.invoice.number,
      quantity: 1,
      gross: 134_910,
      grossDiscount: 14_990,
    },
  ]);
  await expect(
    site.issue({
      ...later,
      once: "too-much",
      lines: { invoice: pair.invoice.number, back: 134_911 },
    }),
  ).rejects.toMatchObject({ code: "condition" });
});

it("refuses a credit that substitutes a different tax with the same amount", async () => {
  const site = await openSite();
  await site.saveIssuer();
  await site.issue(orderOf("one"));
  const credit = creditOf("one");
  await expect(
    site.issue({
      ...credit,
      lines: [{ ...kurta, taxes: [{ name: "IGST", rate: 50000, taxable: 128486, amount: 6424 }] }],
    }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await site.issue(credit)).toMatchObject({ number: "RJ/26-27/C00001" });
});

it("stops a series before the next serial exceeds its configured country limit", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer({}, { next: 999_999 });
  expect(await site.issue(orderOf("last"))).toMatchObject({ number: "RJ/26-27/I999999" });
  await expect(site.issue(orderOf("another"))).rejects.toMatchObject({ code: "invalid" });
  site.clock.now += 60_000;
  await site.saveIssuer({ invoiceFormat: "RJ2/I", legalName: "New name" }, { id });
  const late = await site.issue(orderOf("another"));
  expect(late).toMatchObject({ number: "RJ2/I00001" });
  const shown = await site.ask("invoices.get", { id: late?.id ?? "" }, site.asStaff);
  expect(shown.document.seller.legalName).toBe(rangrez.legalName);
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

it("keeps each calculation on a shared credit through numbering, replay and restore", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  const order = businessOrder(id);
  await site.request(order);
  await site.settle();
  await site.request({
    ...order,
    once: "shop:company:revision",
    sale: { ...order.sale, calculation: "review-43", payment: "balance" },
    lines: [{ ...kurta, source: "second" }],
  });
  const remaining = await site.remaining("company");
  expect(remaining[0]?.invoice).toBe("RJ/26-27/I00001");
  expect(remaining[1]?.invoice).toBeUndefined();
  const groups = await site.creditGroups("company", remaining);
  expect(groups).toMatchObject([[{ source: "kurta" }, { source: "second" }]]);
  const [group] = groups;
  assert.isDefined(group);
  const [first, ...rest] = group;
  assert.isDefined(first);
  const request = { ...creditOf("company"), lines: [first, ...rest] as const };
  expect(await site.issue(request)).toBeNull();
  expect(await site.remaining("company")).toEqual([]);
  const restore = await site.backUp();
  await site.settle();
  const credit = await site.issue(request);
  assert.isNotNull(credit);
  await restore();
  await site.attach("company");
  expect(await site.issue(request)).toEqual(credit);
  expect(await site.remaining("company")).toEqual([]);
  const { document, html } = await site.ask("invoices.get", { id: credit.id }, site.asStaff);
  expect(document.taxOn).toBe("2026-12-26");
  expect(document.registration).toMatchObject({ place: "IN" });
  expect(document.payment).toBeUndefined();
  expect(document.calculation).toBeUndefined();
  expect(html).not.toContain("Tax calculation");
  expect(document.lines).toMatchObject([
    { invoice: "RJ/26-27/I00001", source: "kurta", calculation: "review-42" },
    { invoice: "RJ/26-27/I00002", source: "second", calculation: "review-43" },
  ]);
  expect(html).toContain("RJ/26-27/I00001 · review-42");
  expect(html).toContain("RJ/26-27/I00002 · review-43");
});

it("groups queued and issued credits by the original buyer and seller registration", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  const order = orderOf("shared");
  const receipt = (source: string, buyer: string, taxNumber = seller.taxNumber) =>
    site.request({
      ...order,
      once: `receipt:${source}`,
      kind: "invoice",
      issuer: id,
      place: { country: "IN", region: "RJ" },
      buyer: { ...order.buyer, name: buyer },
      sale: {
        seller: { ...seller, taxNumber },
        registration: null,
        payment: source,
        calculation: "shared-quote",
        taxOn: "2026-12-26",
      },
      lines: [{ ...kurta, source }],
    });
  await receipt("first", "Meera Sharma");
  await site.settle();
  await receipt("second", "Arjun Rao");
  await receipt("third", "Meera Sharma");
  await receipt("fourth", "Meera Sharma", "08AABCR1234M2Z5");
  const groups = async () => site.creditGroups("shared", await site.remaining("shared"));
  const expected = [
    [{ source: "first" }, { source: "third" }],
    [{ source: "second" }],
    [{ source: "fourth" }],
  ];
  expect(await groups()).toMatchObject(expected);
  await site.settle();
  expect(await groups()).toMatchObject(expected);
  await expect(
    site.issue({ ...creditOf("shared"), lines: { back: 539_640 } }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await site.remaining("shared")).toMatchObject([
    { source: "first", invoice: "RJ/26-27/I00001" },
    { source: "second", invoice: "RJ/26-27/I00002" },
    { source: "third", invoice: "RJ/26-27/I00003" },
    { source: "fourth", invoice: "RJ/26-27/I00004" },
  ]);
});

it("replays a queued refund once against the correct buyer after issuance and restore", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  await site.issue(orderOf("pair"));
  const late = {
    ...orderOf("pair"),
    once: "second",
    kind: "invoice" as const,
    issuer: id,
    place: { country: "IN", region: "RJ" },
    buyer: { kind: "individual" as const, name: "Arjun Rao", place: null },
    sale: {
      seller,
      registration: null,
      calculation: "pair-quote",
      payment: "cash-2",
      taxOn: "2026-12-26",
    },
    lines: [{ ...kurta, source: "late" }] as const,
  };
  await site.request(late);
  const credit = { ...creditOf("pair"), lines: late.lines, reason: "Return" };
  expect(await site.issue(credit)).toBeNull();
  expect(await site.issue(credit)).toBeNull();
  expect(await site.remaining("pair")).toMatchObject([{ source: "kurta", gross: 134_910 }]);
  const restore = await site.backUp();
  await site.settle();
  const note = await site.issue(credit);
  assert.isNotNull(note);
  await restore();
  expect(await site.attach("pair")).toMatchObject({ number: "RJ/26-27/I00001" });
  expect(await site.issue(credit)).toEqual(note);
  expect(await site.ask("invoices.issuers", {}, site.asStaff)).toMatchObject({ waiting: 0 });
  const copies = await site.copies("pair");
  expect(copies.toSorted((a, b) => a.number.localeCompare(b.number))).toMatchObject([
    {
      number: "RJ/26-27/C00001",
      buyer: { name: "Arjun Rao" },
      payment: "cash-2",
      reason: "Return",
      corrects: [{ number: "RJ/26-27/I00002" }],
      lines: [{ source: "late", invoice: "RJ/26-27/I00002", gross: 134_910 }],
    },
    { number: "RJ/26-27/I00001", buyer: { name: "Meera Sharma" } },
    { number: "RJ/26-27/I00002", buyer: { name: "Arjun Rao" } },
  ]);
  expect(await site.remaining("pair")).toMatchObject([
    { source: "kurta", invoice: "RJ/26-27/I00001", gross: 134_910 },
  ]);
});
