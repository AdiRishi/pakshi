import { type InputOf, job } from "@repo/module/contract";
import { Jobs } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Zip from "effect/encoding/Zip";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { assert, expect, it } from "vitest";

import type { invoices } from "../../src/contract/index.ts";
import { businessOrder, creditOf, definition, openSite, orderOf } from "../site.ts";

type Question = InputOf<typeof invoices, "download">;

const everything = { search: null, kind: null, issuer: null, days: null };
const all = { ...everything, cursor: null };

it("keeps the invoice page private and serves the archived PDF after printer recovery", async () => {
  const site = await openSite();
  await site.saveIssuer();
  site.browser.isDown = true;
  const invoice = await site.issue(orderOf("one"));
  await site.settle();
  expect(await site.attach("one")).toMatchObject({ number: "RJ/26-27/I00001", file: null });

  assert.isNotNull(invoice);
  const { url } = invoice;
  const response = await site.open(url);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
  const page = await response.text();
  expect(page).toContain("Meera Sharma");
  expect(page).toContain("RJ/26-27/I00001");
  const instead = await site.open(`${url}/pdf`);
  expect(instead.status).toBe(303);
  const note = await (await site.open(instead.headers.get("Location") ?? "")).text();
  expect(note).toContain(invoice.number);
  const wrong = url.slice(0, -1) + (url.endsWith("0") ? "1" : "0");
  expect((await site.open(wrong)).status).toBe(404);

  // The clock finds it by itself.
  site.browser.isDown = false;
  site.clock.now += 2 * 3_600_000;
  await site.tick();
  const pdf = await site.open(`${url}/pdf`);
  expect(pdf.headers.get("Content-Type")).toBe("application/pdf");
  expect(await site.attach("one")).toMatchObject({ file: { name: "RJ-26-27-I00001.pdf" } });
  site.browser.isDown = true;
  const printed = await pdf.bytes();
  expect(new TextDecoder().decode(printed)).toContain(invoice.number);
  expect(await (await site.open(`${url}/pdf`)).bytes()).toEqual(printed);
  expect((await site.open(`${wrong}/pdf`)).status).toBe(404);
});

it("exports only the selected invoices and expires the link after one hour", async () => {
  const site = await openSite();
  await site.saveIssuer();
  await site.issue(orderOf("one"));
  await site.issue(
    orderOf("two", { buyer: { kind: "individual", name: "Arjun Rao", place: null } }),
  );
  await site.settle();
  const { items, total } = await site.ask(
    "invoices.list",
    { ...all, search: "arjun", total: true },
    site.asStaff,
  );
  expect(items.map(({ number, buyer }) => [number, buyer])).toEqual([
    ["RJ/26-27/I00002", "Arjun Rao"],
  ]);
  expect(total).toBe(1);

  const download = (chosen: Question["chosen"]) =>
    site.ask("invoices.download", { chosen }, site.asStaff);
  const namesIn = async ({ url }: { url: string }) =>
    Stream.succeed(await (await site.open(url)).bytes()).pipe(
      Stream.pipeThroughChannel(Zip.decode()),
      Stream.map(({ header }) => header.path),
      Stream.runCollect,
      Effect.runPromise,
    );
  const { url } = await download({ ...everything, except: [] });
  const [two] = items;
  assert.isDefined(two);
  expect(await namesIn(await download({ ...everything, except: [two.id] }))).toEqual([
    "RJ-26-27-I00001.pdf",
    "invoices.csv",
  ]);
  expect(await namesIn(await download({ ids: [two.id] }))).toEqual([
    "RJ-26-27-I00002.pdf",
    "invoices.csv",
  ]);
  await site.issue(orderOf("three"));
  await site.settle();
  site.clock.now += 3_599_000;
  expect(await namesIn({ url })).toEqual([
    "RJ-26-27-I00001.pdf",
    "RJ-26-27-I00002.pdf",
    "invoices.csv",
  ]);
  site.clock.now += 1000;
  expect((await site.open(url)).status).toBe(404);
});

it("gives no number twice after the database went back", async () => {
  const site = await openSite();
  await site.saveIssuer();
  await site.issue(orderOf("one"));
  await site.settle();
  const goBack = await site.backUp();
  site.clock.now += 60_000;
  const later = await site.issue(orderOf("two"));
  await site.settle();
  await goBack();

  // The payment of the second order is found again, and somebody else buys something.
  expect(await site.issue(orderOf("two"))).toBeNull();
  expect(await site.issue(orderOf("three"))).toBeNull();
  await site.settle();
  expect(await site.issue(orderOf("two"))).toEqual(later);
  expect(await site.issue(orderOf("three"))).toMatchObject({ number: "RJ/26-27/I00003" });
  expect((await site.open(later?.url ?? "")).status).toBe(200);
});

it("goes on with the numbers after the database went back to before there was an issuer", async () => {
  const site = await openSite();
  const goBack = await site.backUp();
  site.clock.now += 60_000;
  await site.saveIssuer();
  const invoice = await site.issue(orderOf("one"));
  await site.settle();
  await goBack();

  // Staff see an empty form and write the business down again.
  await site.saveIssuer();
  expect(await site.issue(orderOf("two"))).toMatchObject({ number: "RJ/26-27/I00002" });
  expect((await site.open(invoice?.url ?? "")).status).toBe(200);
});

it("lets payments staff dismiss a restored invoice number clash without retrying it", async () => {
  const site = await openSite();
  const startOver = await site.backUp();
  await site.saveIssuer();
  const first = await site.issue(orderOf("one"));
  await site.settle();
  const restoreFirst = await site.backUp();

  // A new archive starts the same series before the first database comes back.
  await startOver();
  await site.moveBucket([]);
  await site.saveIssuer();
  const second = await site.issue(orderOf("two"));
  await site.settle();
  assert.isNotNull(first);
  assert.isNotNull(second);
  expect(second.id).not.toBe(first.id);
  expect(second.number).toBe(first.number);
  await restoreFirst();
  await site.issue(orderOf("three"));
  await site.settle();

  const problems = () => site.ask("attention.list", {}, site.asPayments);
  const listed = await problems();
  expect(listed).toMatchObject([
    {
      title: "Two documents have the number RJ/26-27/I00001",
      detail: expect.stringContaining("Ask your accountant which of the two needs a credit note."),
      failedJobs: { canRunAgain: false },
    },
  ]);
  const failure = listed[0]?.failedJobs;
  assert.isDefined(failure);
  const { ids } = failure;
  await expect(site.ask("jobs.run_again", { ids }, site.asPayments)).rejects.toMatchObject({
    code: "not_found",
  });
  await site.ask("jobs.dismiss", { ids }, site.asPayments);
  expect(await problems()).toEqual([]);
  expect(await site.attention()).toMatchObject([{ opens: { place: "issuers" } }]);
});

it("leaves an unrecognized invoice clash version with settings staff", async () => {
  const site = await openSite();
  const clash = job("invoices.same_number", {
    number: Schema.String,
    source: Schema.optionalKey(Schema.String),
  });
  await site.during(
    Jobs.use(({ giveUp }) =>
      giveUp(
        clash,
        { number: "B-42" },
        {
          key: "other",
          error: "Duplicate number",
          says: null,
          canRunAgain: false,
        },
      ),
    ),
  );
  expect(await site.ask("attention.list", {}, site.asPayments)).toEqual([]);
  expect(await site.attention()).toMatchObject([
    { title: "Something that Pakshi does by itself failed" },
  ]);
});

it("lets payments staff retry a credit note once both parcels are invoiced", async () => {
  const site = await openSite();
  await site.issue(orderOf("one", { once: "parcel-1" }));
  await site.issue({ ...creditOf("one"), lines: { back: 150_000 } });
  await site.saveIssuer();
  await site.settle();
  const [problem] = await site.ask("attention.list", {}, site.asPayments);
  assert.isDefined(problem?.failedJobs);
  expect(problem.failedJobs.canRunAgain).toBe(true);

  await site.issue(orderOf("one", { once: "parcel-2" }));
  await site.ask("jobs.run_again", { ids: problem.failedJobs.ids }, site.asPayments);
  await site.settle();
  expect(await site.copies("one")).toContainEqual(
    expect.objectContaining({ number: "RJ/26-27/C00001", gross: 150_000 }),
  );
  expect(await site.attention()).toEqual([]);
});

it("requires both current and retired issuers to confirm their series after a move", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  const { id: retired } = await site.saveIssuer({
    isMain: false,
    legalName: "Rangrez Wholesale",
    taxNumber: "08AABCR1234M2Z5",
    invoiceFormat: "WHOLE/I",
    creditFormat: "WHOLE/C",
  });
  await site.issue(orderOf("one"));
  await site.issue(orderOf("wholesale", { issuer: retired }));
  await site.ask("invoices.remove_issuer", { id: retired }, site.asStaff);
  await site.settle();
  const files = await site.files();
  const goBack = await site.backUp();
  site.clock.now += 86_400_000;
  // Buyers have these, and the new site can't know it.
  for (const order of ["two", "three"]) await site.issue(orderOf(order));
  expect(await site.issue(creditOf("wholesale"))).toMatchObject({ number: "WHOLE/C00001" });
  await site.settle();
  await goBack();
  await site.moveBucket(files);

  expect(await site.issue(orderOf("four"))).toBeNull();
  await site.settle();
  expect(await site.attention()).toMatchObject([{ opens: { place: "issuers" } }]);
  const { toConfirm } = await site.ask("invoices.issuers", {}, site.asStaff);
  expect(toConfirm).toMatchObject([
    { id, next: { invoice: { count: 2 } } },
    { id: retired, next: { invoice: { count: 2 }, credit_note: { count: 1 } } },
  ]);

  const confirm = (invoice: number) =>
    site.ask(
      "invoices.confirm_numbers",
      {
        issuers: [
          { id, invoice, credit_note: 1 },
          { id: retired, invoice: 2, credit_note: 2 },
        ],
      },
      site.asStaff,
    );
  await expect(
    site.ask(
      "invoices.confirm_numbers",
      { issuers: [{ id, invoice: 4, credit_note: 1 }] },
      site.asStaff,
    ),
  ).rejects.toMatchObject({ code: "condition" });
  await expect(confirm(1)).rejects.toMatchObject({ code: "condition" });
  await confirm(4);
  await site.settle();
  expect(await site.issue(orderOf("four"))).toMatchObject({ number: "RJ/26-27/I00004" });
  expect(await site.issue(creditOf("wholesale"))).toMatchObject({ number: "WHOLE/C00002" });
  expect(await site.attention()).toEqual([]);
});

it("asks for the next number also if the backup is from before the first sale", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  const goBack = await site.backUp();
  site.clock.now += 86_400_000;
  for (const order of ["one", "two"]) await site.issue(orderOf(order));
  await site.settle();
  await goBack();
  await site.moveBucket([]);

  expect(await site.issue(orderOf("three"))).toBeNull();
  await site.settle();
  expect(await site.attention()).toMatchObject([{ opens: { place: "issuers" } }]);
  await site.ask(
    "invoices.confirm_numbers",
    { issuers: [{ id, invoice: 3, credit_note: 1 }] },
    site.asStaff,
  );
  await site.settle();
  expect(await site.issue(orderOf("three"))).toMatchObject({ number: "RJ/26-27/I00003" });
  // Studio still warns before staff begin with other letters.
  expect(await site.ask("invoices.issuers", {}, site.asStaff)).toMatchObject({
    toConfirm: [],
    mayHaveForgotten: true,
  });
});

it("requires confirmation when the restored archive is empty", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  const goBack = await site.backUp();
  await goBack();
  expect(await site.issue(orderOf("one"))).toBeNull();
  await site.settle();
  expect(await site.available("one")).toEqual([]);
  expect(await site.ask("invoices.issuers", {}, site.asStaff)).toMatchObject({
    toConfirm: [{ id, next: { invoice: { count: 1 } } }],
  });
  await site.ask(
    "invoices.confirm_numbers",
    { issuers: [{ id, invoice: 1, credit_note: 1 }] },
    site.asStaff,
  );
  await site.settle();
  expect(await site.issue(orderOf("one"))).toMatchObject({ number: "RJ/26-27/I00001" });
  expect(await site.attention()).toEqual([]);
});

it("doesn't hold up an email while the bucket is down, and gives no number twice", async () => {
  const site = await openSite();
  await site.saveIssuer();
  const goBack = await site.backUp();
  site.clock.now += 60_000;
  const invoice = await site.issue(orderOf("one"));
  assert.isNotNull(invoice);
  site.bucket.isDown = true;
  expect(await site.attach("one")).toBeNull();
  expect(await (await site.open(invoice.url)).text()).not.toContain(invoice.number);
  await expect(
    site.ask("invoices.download", { chosen: { ids: [invoice.id] } }, site.asStaff),
  ).rejects.toMatchObject({ code: "condition" });
  site.bucket.isDown = false;
  expect(await site.attach("one")).toMatchObject({ file: { name: "RJ-26-27-I00001.pdf" } });

  // The copy was there before anybody had the PDF.
  await goBack();
  await site.issue(orderOf("two"));
  await site.settle();
  expect(await site.issue(orderOf("two"))).toMatchObject({ number: "RJ/26-27/I00002" });
});

it("restores the business billing address and buyer-country numbers on the private copy", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  const restore = await site.backUp();
  await site.request(businessOrder(id));
  await site.settle();
  const invoice = await site.attach("company");
  assert.isNotNull(invoice);
  const checkCopy = (page: string) => {
    expect(page).toContain("Lagoon Textiles Ltd");
    expect(page).toContain("8 Royal Road");
    expect(page).toContain("Suite 4");
    expect(page).toContain("Port Louis");
    expect(page).toContain("Rajasthan, India");
    expect(page).toContain("VAT 20456789");
    expect(page).toContain("BRN C07012345");
    expect(page).toContain("GSTIN 08AABCR1234M1Z5");
    expect(page).not.toContain("GSTIN 20456789");
    expect(page).toContain("Mauritius");
    expect(page).toContain("₹1,349.10");
    expect(page).toContain("review-42");
  };
  checkCopy(await (await site.open(invoice.url)).text());
  await restore();
  expect(await site.attach("company")).toMatchObject({ id: invoice.id, number: invoice.number });
  checkCopy(await (await site.open(invoice.url)).text());
  const pdf = await site.open(`${invoice.url}/pdf`);
  checkCopy(new TextDecoder().decode(await pdf.bytes()));
  expect(await site.copies("company")).toMatchObject([
    {
      calculation: "review-42",
      currency: "INR",
      place: { country: "IN", region: "RJ" },
      buyer: {
        kind: "business",
        name: "Lagoon Textiles Ltd",
        place: { country: "MU" },
        taxNumber: { name: "VAT", number: "20456789" },
        otherNumbers: [{ name: "BRN", number: "C07012345" }],
      },
      lines: [{ net: 128486, gross: 134910 }],
    },
  ]);
});

it("keeps the legal heading and registration labels on buyer copies across a release", async () => {
  const site = await openSite();
  await site.saveIssuer({ otherNumbers: [{ name: "CIN", number: "CIN123456" }] });
  const invoice = await site.issue(orderOf("one"));
  await site.release({
    ...definition,
    texts: { en: { "invoices.title.tax_invoice": "Proof of purchase" } },
  });
  const second = await site.issue(orderOf("two"));
  await site.settle();
  for (const url of [invoice?.url, second?.url]) {
    const page = await (await site.open(url ?? "")).text();
    expect(page).toContain("Tax invoice");
    expect(page).toContain("GSTIN 08AABCR1234M1Z5");
    expect(page).toContain("CIN123456");
    expect(page).not.toContain("CIN CIN123456");
    expect(page).not.toContain("Proof of purchase");
  }
});

it("waits for a tax office before the buyer has the document", async () => {
  const site = await openSite({ registers: true });
  await site.saveIssuer();
  const invoice = await site.issue(orderOf("one"));
  await site.settle();
  assert.isNotNull(invoice);
  const { url } = invoice;
  const waiting = await site.open(url);
  expect(waiting.status).toBe(200);
  expect(await waiting.text()).not.toContain(invoice.number);
  expect(await site.copies("one")).toEqual([]);
  expect(await site.available("one")).toEqual([]);
  expect(await site.attach("one")).toBeNull();
  expect((await site.open(`${url}/pdf`)).headers.get("Content-Type")).not.toBe("application/pdf");

  await expect(
    site.ask("invoices.download", { chosen: { ids: [invoice.id] } }, site.asStaff),
  ).rejects.toMatchObject({ code: "condition" });
  const restore = await site.backUp();
  site.clock.now += 3 * 86_400_000;
  expect(await site.begin(invoice.id)).toMatchObject({ action: "submit", submission: invoice.id });
  expect(await site.begin(invoice.id)).toMatchObject({
    action: "reconcile",
    submission: invoice.id,
  });
  await site.register(invoice.id);
  await site.register(invoice.id);
  expect(await site.available("one")).toEqual([]);
  await site.settle();
  expect(await site.available("one")).toEqual([invoice]);
  expect(await site.copies("one")).toMatchObject([{ number: invoice.number, gross: 134_910 }]);
  const registered = await (await site.open(url)).text();
  expect(registered).toContain("IRN-7781");
  expect(registered).toContain("Code of the tax office");
  expect(registered).toContain("<svg");
  await restore();
  await site.attach("one");
  expect(await (await site.open(url)).text()).toContain("IRN-7781");
  expect(await site.begin(invoice.id)).toMatchObject({ action: "done" });
  expect(await site.available("one")).toEqual([invoice]);
  expect(await site.attach("one")).toMatchObject({ file: { name: "RJ-26-27-I00001.pdf" } });
});

it("forgets a document once the law allows it", async () => {
  const site = await openSite();
  await site.saveIssuer();
  const invoice = await site.issue(orderOf("one"));
  await site.settle();
  expect(await site.files()).toHaveLength(2);
  site.clock.now = Date.parse("2034-12-25T09:00:00Z");
  await site.tick();
  expect((await site.open(invoice?.url ?? "")).status).toBe(200);
  site.clock.now = Date.parse("2034-12-26T09:00:00Z");
  await site.tick();
  expect((await site.open(invoice?.url ?? "")).status).toBe(404);
  expect(await site.files()).toHaveLength(2);
  site.clock.now = Date.parse("2035-01-02T09:00:00Z");
  await site.tick();
  expect(await site.files()).toHaveLength(2);
  site.clock.now = Date.parse("2035-01-03T09:00:00Z");
  await site.tick();
  expect(await site.files()).toEqual([]);
});

it("holds a rejected submission and keeps the rejection after restore", async () => {
  const site = await openSite({ registers: true });
  await site.saveIssuer();
  const invoice = await site.issue(orderOf("rejected"));
  assert.isNotNull(invoice);
  await site.settle();
  const restore = await site.backUp();
  await site.begin(invoice.id);
  await site.reject(invoice.id);
  await site.settle();
  await restore();
  expect(await site.attach("rejected")).toBeNull();
  expect(await site.ask("invoices.get", { id: invoice.id }, site.asStaff)).toMatchObject({
    isReady: false,
    fiscalisation: { status: "rejected", reason: "Missing buyer reference" },
  });
  expect((await site.ask("invoices.list", all, site.asStaff)).items).toMatchObject([
    { isReady: false, isArchived: true, fiscalStatus: "rejected" },
  ]);
  expect(await site.begin(invoice.id)).toMatchObject({ action: "done" });
  await expect(site.register(invoice.id)).rejects.toMatchObject({ code: "condition" });
});

it("issues no correction numbers until the tax office answers", async () => {
  const site = await openSite({ registers: true });
  await site.saveIssuer();
  const invoice = await site.issue(orderOf("waiting"));
  assert.isNotNull(invoice);
  const correct = () => site.correct("waiting", invoice.number);
  await expect(correct()).rejects.toMatchObject({ code: "condition" });
  await site.begin(invoice.id);
  await expect(correct()).rejects.toMatchObject({ code: "condition" });
  expect((await site.ask("invoices.list", all, site.asStaff)).items).toHaveLength(1);
  await site.register(invoice.id);
  expect(await correct()).toMatchObject({
    credit_note: { number: "RJ/26-27/C00001" },
    invoice: { number: "RJ/26-27/I00002" },
  });
});

it("lists what is on hold, and tells staff of a refusal until another invoice takes its place", async () => {
  const site = await openSite({ registers: true });
  await site.saveIssuer();
  const sent = await site.issue(orderOf("sent"));
  const refused = await site.issue(orderOf("refused"));
  assert.isNotNull(sent);
  assert.isNotNull(refused);
  await site.settle();
  await site.begin(sent.id);
  await site.register(sent.id);
  await site.begin(refused.id);
  await site.reject(refused.id);
  await site.settle();
  const numbers = async (isReady: boolean) =>
    (await site.ask("invoices.list", { ...all, isReady }, site.asStaff)).items.map(
      ({ number }) => number,
    );
  expect(await numbers(true)).toEqual([sent.number]);
  expect(await numbers(false)).toEqual([refused.number]);
  expect(await site.attention()).toMatchObject([
    {
      section: "problem",
      opens: { place: "invoices", show: "held" },
    },
  ]);

  const correction = await site.correct("refused", refused.number);
  expect(await site.attention()).toMatchObject([{ opens: { place: "invoices", show: "held" } }]);
  await site.begin(correction.invoice.id);
  await site.register(correction.invoice.id);
  await site.settle();
  expect(await site.attention()).toEqual([]);
  await site.begin(correction.credit_note.id);
  await site.reject(correction.credit_note.id);
  await site.settle();
  expect(await site.attention()).toMatchObject([{ opens: { place: "invoices", show: "held" } }]);
  expect(
    await site.ask("invoices.about", { source: "shop", sourceId: "refused" }, site.asStaff),
  ).toMatchObject([
    { number: "RJ/26-27/I00002", fiscalStatus: "rejected", corrects: [] },
    { number: "RJ/26-27/C00001", corrects: ["RJ/26-27/I00002"] },
    { number: "RJ/26-27/I00003", corrects: ["RJ/26-27/I00002", "RJ/26-27/C00001"] },
  ]);
});

it("keeps refusals visible through successive corrections until a replacement is archived", async () => {
  const site = await openSite({ registers: true });
  await site.saveIssuer();
  const original = await site.issue(orderOf("twice"));
  assert.isNotNull(original);
  await site.begin(original.id);
  await site.reject(original.id);
  const first = await site.correct("twice", original.number);
  await site.begin(first.invoice.id);
  await site.reject(first.invoice.id);
  const second = await site.correct("twice", first.invoice.number);
  await site.begin(second.invoice.id);
  await site.register(second.invoice.id);
  expect(await site.attention()).toMatchObject([
    { title: expect.stringMatching(/\b2\b/u), opens: { place: "invoices", show: "held" } },
  ]);
  await site.settle();
  expect(await site.attention()).toEqual([]);
});

it("never publishes an unarchived number across an interrupted restore", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  const restore = await site.backUp();
  site.bucket.isDown = true;
  const lost = await site.issue(orderOf("lost"));
  assert.isNotNull(lost);
  await site.settle();
  expect(await site.attach("lost")).toBeNull();
  expect(await (await site.open(lost.url)).text()).not.toContain(lost.number);
  await restore();
  expect(await site.issue(orderOf("second"))).toBeNull();
  await site.settle();
  expect(await site.attach("second")).toBeNull();
  site.bucket.isDown = false;
  expect(await site.attach("second")).toBeNull();
  await site.ask(
    "invoices.confirm_numbers",
    { issuers: [{ id, invoice: 2, credit_note: 1 }] },
    site.asStaff,
  );
  await site.settle();
  expect(await site.attach("second")).toMatchObject({ number: "RJ/26-27/I00002" });
});

it("keeps a reserved serial when archival stops after an earlier invoice was delivered", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  await site.issue(orderOf("first"));
  await site.settle();
  const restore = await site.backUp();
  site.bucket.stopCopy = true;
  await site.issue(orderOf("second"));
  await site.settle();
  expect(await site.attach("second")).toBeNull();
  await restore();
  site.bucket.stopCopy = false;
  await site.issue(orderOf("third"));
  await site.settle();
  expect(await site.ask("invoices.issuers", {}, site.asStaff)).toMatchObject({
    toConfirm: [{ id, next: { invoice: { count: 3 } } }],
  });
  const confirm = (invoice: number) =>
    site.ask(
      "invoices.confirm_numbers",
      { issuers: [{ id, invoice, credit_note: 1 }] },
      site.asStaff,
    );
  await expect(confirm(2)).rejects.toMatchObject({ code: "condition" });
  await confirm(3);
  expect(await site.attach("third")).toMatchObject({ number: "RJ/26-27/I00003" });
});

it("resumes an unanswered submission by its original reference after losing the local job", async () => {
  const site = await openSite({ registers: "queued" });
  await site.saveIssuer();
  await site.tick();
  const restore = await site.backUp();
  site.clock.now += 60_000;
  site.office.losesReply = true;
  const invoice = await site.issue(orderOf("uncertain"));
  assert.isNotNull(invoice);
  const submit = site.inTransit();
  expect(await submit()).toBe(false);
  await site.settle();
  expect(await site.ask("invoices.get", { id: invoice.id }, site.asStaff)).toMatchObject({
    fiscalisation: { status: "unknown" },
  });
  await restore();
  site.office.losesReply = false;
  site.clock.now += 86_400_000;
  await site.tick();
  expect(await site.attach("uncertain")).toMatchObject({
    number: invoice.number,
    url: invoice.url,
  });
  expect(await (await site.open(invoice.url)).text()).toContain(`IRN-${invoice.id}`);
});

it("recovers a credit note's registration number without a QR code after a lost reply", async () => {
  const site = await openSite({ registers: "queued" });
  await site.saveIssuer();
  const invoice = await site.issue(orderOf("returned"));
  assert.isNotNull(invoice);
  await site.settle();
  const restore = await site.backUp();

  site.office.withCode = false;
  site.office.losesReply = true;
  const credit = await site.issue(creditOf("returned"));
  assert.isNotNull(credit);
  const deliver = site.inTransit();
  expect(await deliver()).toBe(false);
  const number = `IRN-${credit.id}`;
  expect(site.office.registered.get(credit.id)).toEqual({ number });
  expect(await site.available("returned")).toEqual([invoice]);
  expect(await site.ask("invoices.get", { id: credit.id }, site.asStaff)).toMatchObject({
    fiscalisation: { status: "unknown", authority: "office", submission: credit.id },
  });

  site.office.losesReply = false;
  site.office.withCode = true;
  expect(await deliver()).toBe(true);
  expect(await site.ask("invoices.get", { id: credit.id }, site.asStaff)).toMatchObject({
    fiscalisation: { status: "accepted", authority: "office", submission: credit.id },
    isArchived: false,
  });
  expect(await site.available("returned")).toEqual([invoice]);
  await site.settle();
  await restore();
  await site.attach("returned");
  expect(await site.available("returned")).toEqual([invoice, credit]);
  expect(await site.begin(credit.id)).toEqual({ action: "done", submission: credit.id });
  expect([...site.office.registered.keys()]).toEqual([invoice.id, credit.id]);
  site.browser.isDown = true;
  const pdf = await site.open(`${credit.url}/pdf`);
  expect(pdf.headers.get("Content-Type")).toBe("application/pdf");
  const printed = new TextDecoder().decode(await pdf.bytes());
  for (const copy of [await (await site.open(credit.url)).text(), printed]) {
    expect(copy).toContain(credit.number);
    expect(copy).toContain(number);
    expect(copy).not.toContain("Code of the tax office");
    expect(copy).not.toContain("<svg");
  }
});

it("resumes a pending registration only after staff confirm the restored numbers", async () => {
  const site = await openSite({ registers: "queued" });
  const { id } = await site.saveIssuer();
  await site.settle();
  const restore = await site.backUp();
  site.clock.now += 60_000;
  const invoice = await site.issue(orderOf("pending"));
  assert.isNotNull(invoice);
  expect(await site.attach("pending")).toBeNull();
  const deliver = site.inTransit();
  await restore();
  await site.moveBucket(await site.files());
  await site.attach("pending");
  expect(await deliver()).toBe(false);
  await site.settle();
  expect(await site.ask("invoices.get", { id: invoice.id }, site.asStaff)).toMatchObject({
    fiscalisation: { status: "pending" },
  });
  await site.ask(
    "invoices.confirm_numbers",
    { issuers: [{ id, invoice: 2, credit_note: 1 }] },
    site.asStaff,
  );
  await site.settle();
  expect(await site.attach("pending")).toMatchObject({ number: invoice.number });
  expect(await deliver()).toBe(true);
});

it("retries a registration after the archive becomes available again", async () => {
  const site = await openSite({ registers: "queued" });
  await site.saveIssuer();
  await site.settle();
  const invoice = await site.issue(orderOf("held"));
  assert.isNotNull(invoice);
  const deliver = site.inTransit();
  site.bucket.isDown = true;
  expect(await deliver()).toBe(false);
  expect(await site.attach("held")).toBeNull();
  site.bucket.isDown = false;
  expect(await deliver()).toBe(true);
  await site.settle();
  expect(await site.attach("held")).toMatchObject({ number: invoice.number });
  expect(await deliver()).toBe(true);
  await site.settle();
  expect(await site.available("held")).toEqual([invoice]);
  expect(await (await site.open(invoice.url)).text()).toContain(`IRN-${invoice.id}`);
});

it("can credit a recovered invoice whose issuer did not exist at backup time", async () => {
  const site = await openSite();
  const restore = await site.backUp();
  site.clock.now += 60_000;
  await site.saveIssuer();
  await site.issue(orderOf("old"));
  await site.settle();
  await restore();
  expect(await site.attach("old")).toMatchObject({ number: "RJ/26-27/I00001" });
  expect(await site.issue(creditOf("old"))).toMatchObject({ number: "RJ/26-27/C00001" });
  expect((await site.ask("invoices.issuers", {}, site.asStaff)).issuers).toEqual([]);
});
