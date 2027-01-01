import { invoices, type IssuerForm } from "@repo/invoices/contract";
import { contract } from "@repo/module/contract";
import { answerTo, ask, defineModule } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { browserOf, createRecord } from "../people.ts";
import { documentsOf, jaipur, openSchool, saveIssuer, school, vat, withTax } from "../school.ts";
import { day, definition, mira, money, openSite, type TestSite } from "../site.ts";
import { at, charged, club, gold, linkIn, silver, warnsFirst } from "../subscriptions.ts";

const employer = {
  kind: "business",
  name: "Lagoon Textiles Ltd",
  place: {
    line1: "8 Royal Road",
    line2: "Suite 4",
    city: "Port Louis",
    region: "",
    postcode: "11328",
    country: "MU",
  },
  taxNumber: { name: "VAT", number: "20456789" },
  otherNumbers: [{ name: "BRN", number: "C07012345" }],
} as const;
const employee = { name: "Asha Verma", email: "asha@home.example", place: null };

it("invoices the employer on the winning checkout and gives the employee the workshop", async () => {
  const site = await openSite({ definition: withTax({ name: "GST", percent: 18 }) });
  await saveIssuer(site, jaipur);
  await site.bank.feel({ closes: false });
  const asha = browserOf(site, "asha");
  const workshop = {
    title: "Voice workshop",
    amount: 50_000,
    currency: "INR",
    taxCode: "999293",
    opens: { workshops: "all" },
  } as const;
  const { id, url } = await asha.start({ ...workshop, buyer: { ...employee, billing: employer } });
  const state = { country: "IN", region: "MH" };
  const first = asha.checkoutIn(await asha.agree(url, state));
  assert.isNotNull(first);
  expect(asha.checkoutIn(await asha.agree(url, state))).toBe(first);

  // The bank can still take the first payment after she switches to a personal purchase.
  expect(await asha.start({ ...workshop, buyer: employee })).toEqual({ id, url });
  const second = asha.checkoutIn(await asha.agree(url, { ...state, region: "RJ" }));
  assert.isNotNull(second);
  expect(second).not.toBe(first);
  expect(await site.bank.pay(first, { days: 2 })).toBe(true);
  await site.release(definition);
  await site.advance(3 * day);

  expect(await site.has("asha", "workshops")).toBe(true);
  expect(await asha.payment(id)).toMatchObject({
    status: "paid",
    accountId: "asha",
    buyer: { name: "Asha Verma", email: employee.email },
  });
  expect(site.emails).toMatchObject([
    { to: employee.email, subject: "Your receipt: Voice workshop", attached: ["INV-0001.pdf"] },
  ]);
  expect(await documentsOf(site, id)).toMatchObject([
    {
      buyer: employer,
      place: state,
      lines: [{ code: "999293" }],
      taxes: [{ name: "IGST", amount: 7627 }],
    },
  ]);
  await site.call("payments.refund", {
    payment: id,
    record: null,
    amount: money(10_000, "INR"),
    keep: true,
    once: "part",
  });
  await site.settleDown();
  expect((await documentsOf(site, id)).at(-1)).toMatchObject({
    kind: "credit_note",
    buyer: employer,
    place: state,
    gross: 10_000,
  });
});

it("leaves a guest's checkout personal when they start again without the company", async () => {
  const site = await openSchool();
  const guest = browserOf(site, null, "guest-1");
  const sale = { title: "Workshop", amount: 1200 };
  const { id, url } = await guest.start({ ...sale, buyer: { ...employee, billing: employer } });
  const page = await guest.get(url);
  expect(page.html).not.toContain(employer.name);
  expect(await guest.start({ ...sale, buyer: employee })).toEqual({ id, url });
  expect(guest.checkoutIn(await guest.press(url, page))).toBeNull();
  await guest.payAt(url);
  expect(await documentsOf(site, id)).toMatchObject([
    { buyer: { kind: "individual", name: "Asha Verma", place: null } },
  ]);
});

it("bills the current buyer when staff take cash after an abandoned business checkout", async () => {
  const site = await openSchool();
  const asha = browserOf(site, "asha");
  const { id, url } = await asha.start({ buyer: { ...employee, billing: employer } });
  await asha.agree(url);
  await asha.start({ buyer: employee });
  await site.staff("money.record", { payment: id, way: "cash", day: "2027-03-10", buyer: null });
  await site.settleDown();
  expect(await documentsOf(site, id)).toMatchObject([
    { buyer: { kind: "individual", name: "Asha Verma" } },
  ]);
});

it("keeps the fixed-rate seller's registration when the employee lives abroad", async () => {
  const site = await openSite({ definition: vat });
  await saveIssuer(site, {
    ...school,
    collects: [
      {
        place: "FR",
        ratesOf: { country: "FR", region: "" },
        taxNumber: "FR40123456824",
        goodsUpTo: null,
      },
    ],
  });
  const place = {
    line1: "4 rue de Lyon",
    line2: "",
    city: "Paris",
    country: "FR",
    region: "",
    postcode: "75012",
  };
  const id = await browserOf(site, "asha").buy({
    buyer: { ...employee, place, billing: employer },
  });
  expect(await documentsOf(site, id)).toMatchObject([
    {
      buyer: employer,
      place: { country: "GB" },
      seller: { taxNumber: "GB123456789" },
      taxes: [{ name: "VAT", amount: 167 }],
    },
  ]);
});

it("uses the company's address and registrations on a guest's invoice", async () => {
  const site = await openSchool();
  const guest = browserOf(site, null, "guest-1");
  const billing = {
    ...employer,
    name: " Lagoon Textiles Ltd ",
    place: { ...employer.place, city: " Port Louis " },
  };
  const id = await guest.buy({ buyer: { ...employee, billing } });
  expect(await documentsOf(site, id)).toMatchObject([
    { buyer: employer, place: { country: "GB" } },
  ]);
  expect(site.emails[0]?.to).toBe(employee.email);
});

it("keeps billing on the plan even when the first period has no invoice", async () => {
  const site = await openSchool();
  const asha = browserOf(site, "asha");
  const id = await asha.buy({
    ...club,
    first: money(0),
    buyer: { ...employee, billing: employer },
  });
  expect(await documentsOf(site, id)).toEqual([]);
  await site.advance(32 * day);
  const { items } = await site.call("payments.all", {
    from: null,
    until: null,
    accountId: "asha",
    cursor: null,
  });
  const renewal = items.find(({ renewal }) => renewal);
  assert.isDefined(renewal);
  expect(await documentsOf(site, renewal.id)).toMatchObject([
    { buyer: employer, gross: 1200, taxes: [{ name: "VAT", amount: 200 }] },
  ]);
  expect(site.emails.at(-1)?.to).toBe(employee.email);
});

it.each([
  ["a blank legal name", { name: "  " }],
  ["a missing city", { place: { ...employer.place, city: "" } }],
  ["an invalid postcode", { place: { ...employer.place, postcode: "LS1 4AB" } }],
  ["the wrong tax label", { taxNumber: { name: "GSTIN", number: "20456789" } }],
  ["a blank tax number", { taxNumber: { name: "VAT", number: " " } }],
  ["an unrelated number", { otherNumbers: [{ name: "SIREN", number: "123 456 824" }] }],
  [
    "a duplicate registration",
    { otherNumbers: [...employer.otherNumbers, ...employer.otherNumbers] },
  ],
] as const)("rejects business billing with %s", async (_, change) => {
  const site = await openSchool();
  const guest = browserOf(site, null, "guest-1");
  await expect(
    guest.start({ buyer: { ...employee, billing: { ...employer, ...change } } }),
  ).rejects.toMatchObject({
    code: "invalid",
  });
});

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

async function payBeforeReceipt(site: TestSite) {
  const asha = browserOf(site, "asha");
  const { id, url } = await asha.start({ title: "A course", amount: 12_000 });
  const checkout = asha.checkoutIn(await asha.agree(url));
  assert.isNotNull(checkout);
  await site.bank.pay(checkout);
  await asha.get(`${new URL(url).pathname}/back`);
  expect(await asha.payment(id)).toMatchObject({ status: "paid" });
  expect(await documentsOf(site, id)).toEqual([]);
  return id;
}

it("keeps the sale's VAT on a delayed invoice and receipt and on a later partial credit", async () => {
  const site = await openSchool();
  const payment = await payBeforeReceipt(site);
  await site.release(withTax({ name: "GST", percent: 10 }));
  await site.settleDown();
  await site.call("payments.refund", {
    payment,
    record: null,
    amount: money(6000),
    keep: true,
    once: "half",
  });
  await site.settleDown();

  expect(await documentsOf(site, payment)).toMatchObject([
    { gross: 12_000, net: 10_000, taxes: [{ name: "VAT", rate: 200_000, amount: 2000 }] },
    { gross: 6000, net: 5000, taxes: [{ name: "VAT", rate: 200_000, amount: 1000 }] },
  ]);
  expect(site.emails[0]?.text).toContain("20% VAT");
});

it("uses the tax of the new billing period while the renewal waits for the bank", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({ ...club, amount: 12_000 });
  await site.release(vat);
  await saveIssuer(site);
  await site.bank.feel({ chargeDays: 2 });
  await site.advance(31 * day);
  expect(await site.bank.charges()).toHaveLength(1);
  await site.release(definition);
  await site.advance(3 * day);

  const { items } = await site.call("payments.all", {
    from: null,
    until: null,
    accountId: null,
    cursor: null,
  });
  const renewal = items.find(({ renewal }) => renewal);
  assert.isDefined(renewal);
  expect(await documentsOf(site, renewal.id)).toMatchObject([
    { gross: 12_000, net: 10_000, taxes: [{ name: "VAT", amount: 2000 }] },
  ]);
});

it("keeps the VAT of the first charge for a smaller plan through a declined card and retry", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({ ...gold, every: "year", amount: 12_000 });
  const id = await asha.buy({ ...silver, every: "year", amount: 6000 });
  expect(await charged(site)).toEqual([12_000]);

  await site.release(vat);
  await saveIssuer(site);
  await site.bank.feel({ charges: "declined" });
  await site.advanceTo(at("2028-03-10T10:00"));
  expect(await asha.payment(id)).toMatchObject({ status: "failed" });
  await site.release(definition);
  await site.bank.feel({ charges: "paid" });
  await site.advance(2 * day);

  expect(await charged(site)).toEqual([12_000, 6000]);
  expect(await documentsOf(site, id)).toMatchObject([
    { gross: 6000, net: 5000, taxes: [{ name: "VAT", amount: 1000 }] },
  ]);
  expect(site.emails.at(-1)?.text).toContain("20% VAT");
});

it("leaves VAT off when the first link for a smaller plan went out without it", async () => {
  const site = await openSite({ definition: vat, bankIs: warnsFirst });
  await saveIssuer(site);
  const asha = browserOf(site, "asha");
  await asha.buy(gold);
  const id = await asha.buy(silver);
  await site.release(definition);
  await site.advanceTo(at("2027-04-08T09:00"));
  const link = linkIn(site);
  await site.release(vat);
  await asha.payAt(link);

  expect(await asha.payment(id)).toMatchObject({ status: "paid", amount: money(1200) });
  expect(await documentsOf(site, id)).toEqual([]);
  expect(site.emails.at(-1)?.text).not.toContain("VAT");
});

it.each(["before", "after"])(
  "recovers the first charge for a smaller plan from a backup %s billing",
  async (when) => {
    const site = await openSite({ definition: withTax({ name: "VAT", percent: 10 }) });
    await saveIssuer(site);
    const asha = browserOf(site, "asha");
    await asha.buy(gold);
    const id = await asha.buy(silver);
    await site.release(vat);
    await site.advanceTo(at("2027-04-09T09:00"));
    const before = await site.backUp();
    await site.bank.feel({ chargeDays: 2 });
    await site.advanceTo(at("2027-04-10T09:00"));
    expect(await asha.payment(id)).toMatchObject({ status: "processing" });
    const restore = when === "before" ? before : await site.backUp();
    await restore();
    await site.job("invoices.catch_up", {});
    if (when === "before") await site.hourly();
    await site.release(definition);
    await site.advance(3 * day);

    expect(await charged(site)).toEqual([3000, 1200]);
    expect(await asha.payment(id)).toMatchObject({ status: "paid" });
    expect(await documentsOf(site, id)).toMatchObject([
      { gross: 1200, net: 1000, taxes: [{ name: "VAT", amount: 200 }] },
    ]);
  },
);

it("leaves the invoice as it is when a bank takes the money of a dispute", async () => {
  const site = await openSchool();
  const payment = await browserOf(site, "asha").buy({ title: "A class", amount: 1200 });
  const [paid] = await site.bank.payments();
  const original = await documentsOf(site, payment);
  expect(original).toMatchObject([
    { number: "INV-0001", net: 1000, gross: 1200, taxes: [{ name: "VAT", amount: 200 }] },
  ]);
  assert.isDefined(paid);
  await site.bank.takeBack(paid.reference, "dispute", 1200);
  await site.hourly();
  expect(await site.staff("money.payment", { id: payment })).toMatchObject({
    retained: money(0),
    refunds: [{ amount: money(1200) }],
  });
  expect(await documentsOf(site, payment)).toEqual(original);
});

it("tells of money that goes back for something that never had an invoice", async () => {
  const site = await openSite();
  const payment = await payBeforeReceipt(site);
  await site.release(vat);
  await saveIssuer(site);
  await site.settleDown();
  expect(await documentsOf(site, payment)).toEqual([]);
  expect(site.emails[0]?.text).not.toContain("VAT");
  await site.call("payments.refund", {
    payment,
    record: null,
    amount: null,
    keep: null,
    once: null,
  });
  await site.settleDown();
  expect(site.emails.at(-1)).toMatchObject({
    subject: "Your money goes back: A course",
    attached: [],
  });
  expect(site.events.map(({ name }) => name)).toEqual([
    "payment.paid",
    "refund.approved",
    "refund.succeeded",
  ]);
  expect(await documentsOf(site, payment)).toEqual([]);
});

it("gives a credit note also after the tax was taken out of the site's code", async () => {
  const site = await openSchool();
  const payment = await payBeforeReceipt(site);
  await site.release(definition);
  await site.settleDown();
  expect(await documentsOf(site, payment)).toMatchObject([
    { gross: 12_000, net: 10_000, taxes: [{ name: "VAT", amount: 2000 }] },
  ]);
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

  await site.release(definition);
  await site.rows("ALTER TABLE broken RENAME TO invoices_series");
  await site.settleDown();
  expect(site.emails.at(-1)).toMatchObject({ attached: ["INV-0001.pdf"] });
});

it("issues the credit note of a refund that came before its invoice could be issued", async () => {
  const site = await openSchool();
  await site.rows("ALTER TABLE invoices_series RENAME TO broken");
  const asha = browserOf(site, "asha");
  const payment = await asha.buy({ title: "A class", amount: 1200 });
  await asha.refund(payment);
  await site.settleDown();
  expect(site.emails.map(({ subject }) => subject)).toEqual([
    "Your receipt: A class",
    "Your money goes back: A class",
  ]);

  await site.rows("ALTER TABLE broken RENAME TO invoices_series");
  await site.settleDown();
  expect(await documentsOf(site, payment)).toMatchObject([
    { number: "INV-0001", gross: 1200 },
    { number: "CN-0001", gross: 1200, corrects: [{ number: "INV-0001" }] },
  ]);
  await site.settleDown();
  expect(await documentsOf(site, payment)).toHaveLength(2);
});

/** An Indian school whose next number of this kind is the last that fits into the 16 characters there. */
async function openFullSeries(full: "invoice" | "credit_note") {
  const site = await openSite({ definition: withTax({ name: "GST", percent: 18 }) });
  const issuer = {
    ...jaipur,
    yearStarts: 1,
    invoiceFormat: "RJP/{year}/I",
    creditFormat: "RJP/{year}/C",
  };
  const save = (id: string | null, formats: Partial<IssuerForm>, last: number | null) =>
    site.during(
      ask(invoices, "save_issuer", {
        id,
        issuer: { ...issuer, ...formats },
        next: { invoice: null, credit_note: null, [full]: last },
      }),
    );
  const { id } = await save(null, {}, 999_999);
  await site.tick();
  const asha = browserOf(site, "asha");
  const buy = () =>
    asha.buy(
      { title: "A class", amount: 11_800, currency: "INR" },
      { answers: { country: "IN", region: "RJ" } },
    );
  const failed = async () =>
    (await site.home("attention.list", {})).flatMap(({ title, failedJobs }) =>
      failedJobs ? [{ title, ids: failedJobs.ids }] : [],
    );
  return {
    site,
    asha,
    buy,
    /** Staff choose a format that leaves room for more numbers. */
    shorten: () =>
      save(id, { [full === "invoice" ? "invoiceFormat" : "creditFormat"]: "RJP/{year}-" }, null),
    failed,
    /** Nothing runs for so long. Then the clock looks at once for everything that it missed. */
    sleep: async (days: number) => {
      site.sleepUntil(site.now() + days * day);
      await site.tick();
    },
  };
}
const missing = "A buyer hasn't got an invoice or credit note";

it("issues both documents when staff say so, months after the sale and the refund", async () => {
  const { site, asha, buy, shorten, failed, sleep } = await openFullSeries("invoice");
  await buy();
  const payment = await buy();
  await sleep(70);
  await asha.refund(payment);
  await site.settleDown();
  await sleep(70);
  const waiting = await failed();
  expect(waiting).toMatchObject([{ title: missing }]);

  await shorten();
  await site.hourly();
  const before = site.emails.length;
  expect(await documentsOf(site, payment)).toEqual([]);
  for (const id of waiting.flatMap(({ ids }) => ids)) {
    await site.home("jobs.run_again", { ids: [id] });
    await site.settleDown();
  }
  expect(await documentsOf(site, payment)).toMatchObject([
    { number: "RJP/2027-0001", gross: 11_800 },
    { number: "RJP/2027/C0001", gross: 11_800, corrects: [{ number: "RJP/2027-0001" }] },
  ]);
  expect(site.emails.slice(before).map(({ subject }) => subject)).toEqual([
    "Invoice RJP/2027-0001 for A class",
    "Credit note RJP/2027/C0001 for A class",
  ]);
  expect(await failed()).toEqual([]);
});

it("issues a credit note when staff say so, months after the refund", async () => {
  const { site, asha, buy, shorten, failed, sleep } = await openFullSeries("credit_note");
  await asha.refund(await buy());
  await site.settleDown();
  const payment = await buy();
  await asha.refund(payment);
  await site.settleDown();
  await sleep(70);
  const waiting = await failed();
  expect(waiting).toMatchObject([{ title: missing }]);

  await shorten();
  for (const { ids } of waiting) await site.home("jobs.run_again", { ids });
  await site.settleDown();
  expect(await documentsOf(site, payment)).toMatchObject([
    { kind: "invoice" },
    { number: "RJP/2027-0001", gross: 11_800 },
  ]);
  expect(site.emails.at(-1)).toMatchObject({
    subject: "Credit note RJP/2027-0001 for A class",
    attached: ["RJP-2027-0001.pdf"],
  });
});

it("never issues an invoice that staff dismissed, not even for a refund", async () => {
  const { site, asha, buy, shorten, failed, sleep } = await openFullSeries("invoice");
  await buy();
  const payment = await buy();
  await shorten();
  await site.hourly();
  for (const { ids } of await failed()) await site.home("jobs.dismiss", { ids });
  await site.hourly();
  await asha.refund(payment);
  await sleep(70);
  expect(await failed()).toEqual([]);
  expect(await documentsOf(site, payment)).toEqual([]);
  expect(site.emails.at(-1)).toMatchObject({
    subject: "Your money goes back: A class",
    attached: [],
  });
});

it("asks a buyer in India for their state, because the tax depends on it", async () => {
  const site = await openSite({ definition: withTax({ name: "GST", percent: 18 }) });
  await saveIssuer(site, jaipur);
  const asha = browserOf(site, "asha");
  const sale = { title: "A course", taxCode: "999293", amount: 50_000, currency: "INR" };
  const { id, url } = await asha.start(sale);
  await site.release(definition);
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
  await site.release(withTax({ name: "GST", percent: 18 }));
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

const personal = {
  kind: "individual" as const,
  name: "Asha V.",
  place: school.place,
  withheld: false,
};
const correction = { reason: "Wrong buyer name", once: "dialog-1" };

const registered = { ...employer, taxNumber: { name: "VAT", number: "20456790" } };

it("corrects only the uncredited workshop billing and keeps the employee and agreed GST", async () => {
  const site = await openSite({ definition: withTax({ name: "GST", percent: 18 }) });
  await saveIssuer(site, jaipur);
  const asha = browserOf(site, "asha");
  const state = { country: "IN", region: "MH" };
  const payment = await asha.buy(
    {
      title: "Voice workshop",
      amount: 50_000,
      currency: "INR",
      buyer: { ...employee, billing: employer },
      opens: { workshops: "all" },
    },
    { answers: state },
  );
  const refund = { payment, record: null, keep: true };
  await site.call("payments.refund", { ...refund, amount: money(10_000, "INR"), once: "first" });
  await site.settleDown();

  const form = await site.staff("money.prepare_correction", { payment });
  expect(form).toMatchObject({ number: "INV-0001", buyer: employer });
  const input = {
    payment,
    number: form.number,
    buyer: registered,
    reason: "Correct VAT number",
    once: "registration",
  };
  const fixed = await site.staff("money.correct_invoice", input);
  expect(await site.staff("money.correct_invoice", input)).toEqual(fixed);
  await site.settleDown();
  expect(await site.staff("money.prepare_correction", { payment })).toMatchObject({
    number: "INV-0002",
    buyer: registered,
  });
  const paid = await site.staff("money.payment", { id: payment });
  expect(paid).toMatchObject({
    buyer: { name: employee.name, email: employee.email },
    accountId: "asha",
  });
  expect(paid.story.filter(({ words }) => words.includes(input.reason))).toMatchObject([
    { words: expect.stringContaining("Mira") },
  ]);
  expect(await site.has("asha", "workshops")).toBe(true);
  expect(await site.bank.refunds()).toHaveLength(1);
  expect(site.emails.slice(2)).toMatchObject([
    { to: employee.email, attached: ["INV-0002.pdf", "CN-0002.pdf"] },
  ]);

  await site.call("payments.refund", { ...refund, amount: money(5000, "INR"), once: "later" });
  await site.settleDown();
  expect(await documentsOf(site, payment)).toMatchObject([
    { number: "INV-0001", buyer: employer, gross: 50_000, place: state },
    { number: "CN-0001", buyer: employer, gross: 10_000 },
    { number: "CN-0002", buyer: employer, gross: 40_000, replacedBy: "INV-0002" },
    {
      number: "INV-0002",
      buyer: registered,
      gross: 40_000,
      place: state,
      taxes: [{ name: "IGST", amount: 6102 }],
    },
    {
      number: "CN-0003",
      buyer: registered,
      gross: 5000,
      place: state,
      corrects: [{ number: "INV-0002" }],
    },
  ]);
});

it("rejects an inapplicable company identifier or an unchanged normalized buyer", async () => {
  const site = await openSchool();
  const payment = await browserOf(site, "asha").buy({ buyer: { ...employee, billing: employer } });
  const input = { payment, number: "INV-0001", ...correction };
  for (const buyer of [
    { ...employer, taxNumber: { name: "GSTIN", number: "20456790" } },
    { ...employer, name: " Lagoon Textiles Ltd " },
  ]) {
    await expect(site.staff("money.correct_invoice", { ...input, buyer })).rejects.toMatchObject({
      code: "invalid",
    });
  }
  expect(await documentsOf(site, payment)).toMatchObject([{ buyer: employer }]);
});

it("bills the company on future renewals without changing the member or their approval", async () => {
  const site = await openSchool();
  const asha = browserOf(site, "asha");
  const payment = await asha.buy({ ...club, buyer: employee });
  const { subscription } = await site.staff("money.payment", { id: payment });
  assert.isNotNull(subscription);
  const membership = () => site.staff("money.membership", { id: subscription });
  const { consent } = await membership();
  assert.isNotNull(consent);
  await site.staff("money.correct_invoice", {
    payment,
    number: "INV-0001",
    buyer: employer,
    reason: "Bill the employer",
    once: "company",
  });
  await site.advance(32 * day);
  const plan = await membership();
  expect(plan).toMatchObject({
    accountId: "asha",
    buyer: { name: employee.name, email: employee.email },
    consent,
  });
  const [renewal] = plan.payments;
  assert.isDefined(renewal);
  expect(await documentsOf(site, renewal.id)).toMatchObject([
    { number: "INV-0003", buyer: employer, gross: 1200, place: { country: "GB" } },
  ]);
  expect(site.emails.at(-1)).toMatchObject({ to: employee.email, attached: ["INV-0003.pdf"] });
  expect(await site.has("asha", "videos")).toBe(true);
});

it("refuses to discard company registrations through a personal correction", async () => {
  const site = await openSchool();
  const payment = await browserOf(site, "asha").buy({ buyer: { ...employee, billing: employer } });
  await expect(
    site.staff("money.correct_invoice", {
      payment,
      number: "INV-0001",
      buyer: personal,
      ...correction,
    }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(await documentsOf(site, payment)).toMatchObject([{ buyer: employer }]);
});

it("keeps replacements and their attachments separate when two payments reuse a request ID", async () => {
  const site = await openSchool();
  const first = await browserOf(site, "asha").buy({ buyer: employee });
  const second = await browserOf(site, "ben").buy({});
  const correct = async (payment: string, number: string, name: string) => {
    const input = { payment, number, buyer: { ...personal, name }, ...correction };
    const fixed = await site.staff("money.correct_invoice", input);
    expect(await site.staff("money.correct_invoice", input)).toEqual(fixed);
    await site.settleDown();
    return fixed.number;
  };
  expect(await correct(first, "INV-0001", "Asha V.")).toBe("INV-0003");
  expect(await correct(second, "INV-0002", "Ben T.")).toBe("INV-0004");
  expect(site.emails.slice(2)).toMatchObject([
    { to: employee.email, attached: ["INV-0003.pdf", "CN-0001.pdf"] },
    { to: "ben@home.example", attached: ["INV-0004.pdf", "CN-0002.pdf"] },
  ]);
});

it("corrects an invoice that has the tax of another state, without moving any money", async () => {
  const site = await openSite({ definition: withTax({ name: "GST", percent: 18 }) });
  await saveIssuer(site, jaipur);
  const asha = browserOf(site, "asha");
  const { id, url } = await asha.start({ title: "A course", amount: 50_000, currency: "INR" });
  await asha.payAt(url, { answers: { country: "IN", region: "RJ" } });
  await site.settleDown();
  const refund = { payment: id, record: null, keep: true };
  await site.call("payments.refund", { ...refund, amount: money(10_000, "INR"), once: "nice" });
  await site.settleDown();
  const before = site.emails.length;

  const form = await site.staff("money.prepare_correction", { payment: id });
  expect(form).toMatchObject({
    number: "INV-0001",
    buyer: { kind: "individual", place: { country: "IN", region: "RJ" } },
  });
  const right = {
    payment: id,
    number: form.number,
    buyer: {
      kind: "individual" as const,
      name: "Asha Verma",
      place: { ...form.buyer.place, region: "MH" },
      withheld: true,
    },
    reason: "Asha lives in Pune",
    once: "dialog-1",
  };
  const fixed = await site.staff("money.correct_invoice", right);
  // Two clicks correct it once.
  expect(await site.staff("money.correct_invoice", right)).toEqual(fixed);
  // A colleague had the same dialog open.
  const ravi = { staff: { ...mira, id: "ravi", name: "Ravi" } };
  const other = { ...right, buyer: { ...right.buyer, name: "Asha V." }, once: "dialog-2" };
  expect(await site.staff("money.correct_invoice", other, ravi)).toEqual({
    ...fixed,
    colleague: "Mira",
  });
  await expect(
    site.staff("money.correct_invoice", { ...right, number: "INV-0002", once: "dialog-2" }),
  ).rejects.toMatchObject({ code: "invalid" });
  const { story } = await site.staff("money.payment", { id });
  expect(story.filter(({ words }) => words.includes("corrected the invoice"))).toHaveLength(1);
  await site.settleDown();
  const documents = await documentsOf(site, id);
  expect(documents.map(({ number, gross }) => [number, gross])).toEqual([
    ["INV-0001", 50_000],
    ["CN-0001", 10_000],
    ["CN-0002", 40_000],
    ["INV-0002", 40_000],
  ]);
  const [, , credit, invoice] = documents;
  expect(credit).toMatchObject({
    replacedBy: "INV-0002",
    corrects: [{ number: "INV-0001" }],
    taxes: [{ name: "CGST" }, { name: "SGST" }],
  });
  expect(invoice).toMatchObject({
    buyer: { name: "Asha Verma" },
    place: { region: "MH" },
    corrects: [{ number: "INV-0001" }, { number: "CN-0002" }],
    // 40,000 with 18% in it.
    taxes: [{ name: "IGST", rate: 180_000, amount: 6102 }],
    lines: [{ quantity: 1, gross: 40_000 }],
  });
  expect(site.emails.slice(before)).toMatchObject([
    { subject: "A new invoice: INV-0002", attached: ["INV-0002.pdf", "CN-0002.pdf"] },
  ]);
  expect(await site.bank.refunds()).toHaveLength(1);

  const about = { source: "payments", sourceId: id };
  const [wrong] = await site.during(ask(invoices, "about", about));
  expect(await site.during(ask(invoices, "get", { id: wrong?.id ?? "" }))).toMatchObject({
    isReplaced: true,
  });

  // What goes back from now on is about the new invoice, with its tax.
  await site.call("payments.refund", { ...refund, amount: money(5000, "INR"), once: "more" });
  await site.settleDown();
  expect((await documentsOf(site, id)).at(-1)).toMatchObject({
    gross: 5000,
    corrects: [{ number: "INV-0002" }],
    taxes: [{ name: "IGST" }],
  });
  expect(site.failures).toEqual([]);
});

async function openFrenchSchool() {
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
  return site;
}

it("accepts a company address instead of asking a guest for a second, personal address", async () => {
  const site = await openFrenchSchool();
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ email: "elodie@maison.example" });
  const form = await guest.agree(url, { forCompany: "true", looks: "billing" });
  const company = {
    forCompany: "true",
    companyName: "Studio des Lilas",
    billingCountry: "FR",
    billingLine1: "3 rue des Lilas",
    billingCity: "Nantes",
    billingPostcode: "44000",
  };
  const missing = await guest.press(url, form, company);
  expect(missing.html).toContain('id="wrong-billingNumber1"');
  await guest.payAt(url, { page: missing, answers: { ...company, billingNumber1: "123 456 824" } });
  expect(await documentsOf(site, id)).toMatchObject([
    {
      buyer: { name: "Studio des Lilas", otherNumbers: [{ name: "SIREN", number: "123 456 824" }] },
    },
  ]);
});

it("asks a buyer of a French business for their name and address, which they can keep", async () => {
  const site = await openFrenchSchool();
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

it("identifies a lost annual checkout by its invoice after the buyer switched offers", async () => {
  const site = await openSchool();
  const asha = browserOf(site, "asha");
  const stay = await createRecord(site, "stays", { name: "Asha" });
  const plan = { for: { stays: stay }, email: "asha@home.example" };
  const restore = await site.backUp();
  await asha.start({ ...plan, every: "month", amount: 1200 });
  const id = await asha.buy({ ...plan, title: "Annual membership", every: "year", amount: 12_000 });
  await restore();
  await site.hourly();
  await site.job("invoices.catch_up", {});
  expect(await documentsOf(site, id)).toMatchObject([{ number: "INV-0001", gross: 12_000 }]);
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { title: "Annual membership, asha@home.example", words: expect.stringContaining("INV-0001") },
  ]);
});

const office = defineModule(contract("local_office", { operations: {} }), {
  migrations: [],
  handlers: {},
  answers: [answerTo(invoices, "issued", () => Effect.succeed({ authority: "local" }))],
});

it("sends an unnumbered receipt, then the confirmed invoice once", async () => {
  const site = await openSite({ definition: vat, seller: office });
  await saveIssuer(site);
  const payment = await browserOf(site, "asha").buy({ title: "A class", amount: 1200 });
  expect(site.emails).toMatchObject([{ subject: "Your receipt: A class", attached: [] }]);
  expect(site.emails[0]?.text).not.toContain("INV-0001");
  const [invoice] = await site.during(
    ask(invoices, "about", { source: "payments", sourceId: payment }),
  );
  assert.isDefined(invoice);
  const registration = { id: invoice.id, authority: "local" };
  await site.during(ask(invoices, "begin_registration", registration));
  const answer = {
    ...registration,
    result: { status: "accepted", registration: { number: "TEST-7", code: "test" } },
  } as const;
  await site.during(ask(invoices, "record_registration", answer));
  await site.settleDown();
  await site.during(ask(invoices, "record_registration", answer));
  await site.settleDown();
  expect(site.emails).toMatchObject([
    { subject: "Your receipt: A class", attached: [] },
    { subject: "Invoice INV-0001 for A class", attached: ["INV-0001.pdf"] },
  ]);
});

async function pendingCorrection() {
  const site = await openSite({ definition: vat, seller: office });
  await saveIssuer(site);
  const payment = await browserOf(site, "asha").buy({ title: "A class", amount: 1200 });
  const documents = () =>
    site.during(ask(invoices, "about", { source: "payments", sourceId: payment }));
  const begin = (id: string) =>
    site.during(ask(invoices, "begin_registration", { id, authority: "local" }));
  const reject = (id: string) =>
    site.during(
      ask(invoices, "record_registration", {
        id,
        authority: "local",
        result: { status: "rejected", reason: "Missing buyer reference" },
      }),
    );
  const [original] = await documents();
  assert.isDefined(original);
  await begin(original.id);
  await reject(original.id);
  const replacement = await site.staff("money.correct_invoice", {
    payment,
    number: original.number,
    buyer: { ...personal, name: "Asha Verma" },
    reason: "Buyer name",
    once: "new-name",
  });
  const [, credit] = await documents();
  assert.isDefined(credit);
  await begin(credit.id);
  await begin(replacement.id);
  const accept = async (id: string) => {
    await site.during(
      ask(invoices, "record_registration", {
        id,
        authority: "local",
        result: { status: "accepted", registration: { number: `TEST-${id}`, code: "test" } },
      }),
    );
    await site.settleDown();
  };
  return { site, credit, replacement, accept, reject };
}

it("sends an approved replacement once even if its credit was refused overnight", async () => {
  const { site, credit, replacement, accept, reject } = await pendingCorrection();
  await reject(credit.id);
  await site.advance(12 * 3_600_000);
  expect(site.emails).toMatchObject([{ subject: "Your receipt: A class", attached: [] }]);
  await accept(replacement.id);
  await accept(replacement.id);
  expect(site.emails.slice(1)).toMatchObject([
    { subject: "A new invoice: INV-0002", attached: ["INV-0002.pdf"] },
  ]);
  expect(site.emails[1]?.text).not.toContain("credit note");
  expect(site.emails[1]?.text).not.toContain(credit.number);
  expect(site.failures).toEqual([]);
});

it("sends the correction credit once when it is approved after the replacement email", async () => {
  const { site, credit, replacement, accept } = await pendingCorrection();
  await accept(replacement.id);
  expect(site.emails.slice(1)).toMatchObject([
    { subject: "A new invoice: INV-0002", attached: ["INV-0002.pdf"] },
  ]);
  await accept(credit.id);
  await accept(credit.id);
  expect(site.emails.slice(2)).toMatchObject([
    { subject: "Credit note CN-0001 for A class", attached: ["CN-0001.pdf"] },
  ]);
  expect(site.emails[2]?.text).not.toContain("money");
  expect(site.failures).toEqual([]);
});

it("includes the credit in the replacement email when the credit is approved first", async () => {
  const { site, credit, replacement, accept } = await pendingCorrection();
  await accept(credit.id);
  expect(site.emails).toHaveLength(1);
  await accept(replacement.id);
  await accept(credit.id);
  expect(site.emails.slice(1)).toMatchObject([
    { subject: "A new invoice: INV-0002", attached: ["INV-0002.pdf", "CN-0001.pdf"] },
  ]);
  expect(site.failures).toEqual([]);
});

it("recovers only the school's own invoice when two schools issue INV-0001", async () => {
  const schools = await Promise.all(
    ["asha", "ben"].map(async (buyer) => {
      const site = await openSchool();
      const restore = await site.backUp();
      await browserOf(site, buyer).buy({ title: "A class", amount: 1200 });
      return { site, restore, buyer };
    }),
  );

  for (const { site, restore, buyer } of schools) {
    await restore();
    await site.job("invoices.catch_up", {});
    const { items } = await site.during(
      ask(invoices, "list", {
        search: null,
        kind: null,
        issuer: null,
        days: null,
        cursor: null,
      }),
    );
    expect(items).toMatchObject([{ number: "INV-0001", buyer: `${buyer}@home.example` }]);
  }
});
