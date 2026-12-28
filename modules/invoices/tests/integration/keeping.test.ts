import type { InputOf } from "@repo/module/contract";
import * as Effect from "effect/Effect";
import * as Zip from "effect/encoding/Zip";
import * as Stream from "effect/Stream";
import { assert, expect, it } from "vitest";

import type { invoices } from "../../src/contract/index.ts";
import { creditOf, definition, openSite, orderOf } from "../site.ts";

type Question = InputOf<typeof invoices, "download">;

const all = { search: null, cursor: null, kind: null, issuer: null, days: null };

it("shows a document to whoever has its address, also while nobody can make a PDF", async () => {
  const site = await openSite();
  await site.saveIssuer();
  site.browser.isDown = true;
  const invoice = await site.issue(orderOf("one"));
  await site.settle();
  expect(await site.attach("one")).toMatchObject({ number: "RJ/26-27/I00001", file: null });

  const url = invoice?.url ?? "";
  const page = await (await site.open(url)).text();
  expect(page).toContain("Tax invoice");
  expect(page).toContain("RJ/26-27/I00001");
  const instead = await site.open(`${url}/pdf`);
  expect(instead.status).toBe(303);
  const note = await (await site.open(instead.headers.get("Location") ?? "")).text();
  expect(note).toContain("The PDF can&#39;t be made right now.");
  expect((await site.open(url.replace(/.$/u, "x"))).status).toBe(404);

  // The clock finds it by itself.
  site.browser.isDown = false;
  site.clock.now += 2 * 3_600_000;
  await site.tick();
  const pdf = await site.open(`${url}/pdf`);
  expect(pdf.headers.get("Content-Type")).toBe("application/pdf");
  expect(await site.attach("one")).toMatchObject({ file: { name: "RJ-26-27-I00001.pdf" } });
  site.browser.isDown = true;
  expect(await (await site.open(`${url}/pdf`)).bytes()).toEqual(await pdf.bytes());
});

it("packs what somebody chose into one file, for an hour", async () => {
  const site = await openSite();
  await site.saveIssuer();
  await site.issue(orderOf("one"));
  await site.issue(orderOf("two", { buyer: { name: "Arjun Rao", place: null, taxNumber: null } }));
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

  const { cursor: _, ...everything } = all;
  const namesIn = async (chosen: Question["chosen"]) => {
    const { url } = await site.ask("invoices.download", { chosen }, site.asStaff);
    const names = await Stream.succeed(await (await site.open(url)).bytes()).pipe(
      Stream.pipeThroughChannel(Zip.decode()),
      Stream.map(({ header }) => header.path),
      Stream.runCollect,
      Effect.runPromise,
    );
    return { url, names };
  };
  const { url, names } = await namesIn({ ...everything, except: [] });
  expect(names).toEqual(["RJ-26-27-I00001.pdf", "RJ-26-27-I00002.pdf", "invoices.csv"]);
  const [two] = items;
  expect((await namesIn({ ...everything, except: [two?.id ?? ""] })).names).toEqual([
    "RJ-26-27-I00001.pdf",
    "invoices.csv",
  ]);
  expect((await namesIn({ ids: [two?.id ?? ""] })).names).toEqual([
    "RJ-26-27-I00002.pdf",
    "invoices.csv",
  ]);
  site.clock.now += 3_600_000;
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

it("asks which number comes next after a backup was put into a new site", async () => {
  const site = await openSite();
  const { id } = await site.saveIssuer();
  await site.issue(orderOf("one"));
  await site.settle();
  const files = await site.files();
  const goBack = await site.backUp();
  site.clock.now += 86_400_000;
  // Buyers have these, and the new site can't know it.
  for (const order of ["two", "three"]) await site.issue(orderOf(order));
  await site.settle();
  await goBack();
  await site.moveBucket(files);

  expect(await site.issue(orderOf("four"))).toBeNull();
  await site.settle();
  expect(await site.attention()).toMatchObject([{ title: "Which invoice number comes next?" }]);
  const { toConfirm } = await site.ask("invoices.issuers", {}, site.asStaff);
  expect(toConfirm).toMatchObject([{ id, next: { invoice: { count: 2 } } }]);

  const confirm = (invoice: number) =>
    site.ask(
      "invoices.confirm_numbers",
      { issuers: [{ id, invoice, credit_note: 1 }] },
      site.asStaff,
    );
  await expect(
    site.ask("invoices.confirm_numbers", { issuers: [] }, site.asStaff),
  ).rejects.toMatchObject({ code: "condition" });
  await expect(confirm(1)).rejects.toThrow(/only go higher/u);
  await confirm(4);
  await site.settle();
  expect(await site.issue(orderOf("four"))).toMatchObject({ number: "RJ/26-27/I00004" });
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
  expect(await site.attention()).toMatchObject([{ title: "Which invoice number comes next?" }]);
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
  await site.issue(orderOf("one"));
  await site.settle();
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

it("says the same on an issued document, whatever the site says later", async () => {
  const site = await openSite();
  await site.saveIssuer();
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
    expect(page).not.toContain("Proof of purchase");
  }
});

it("waits for a tax office before the buyer has the document", async () => {
  const site = await openSite({ registers: true });
  await site.saveIssuer();
  const invoice = await site.issue(orderOf("one"));
  await site.settle();
  const url = invoice?.url ?? "";
  expect(await (await site.open(url)).text()).toContain("The tax office is registering it.");
  expect(await site.attach("one")).toBeNull();
  expect((await site.open(`${url}/pdf`)).headers.get("Content-Type")).not.toBe("application/pdf");

  assert.isNotNull(invoice);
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
  await site.settle();
  expect(await (await site.open(url)).text()).toContain("IRN-7781");
  await restore();
  await site.attach("one");
  expect(await (await site.open(url)).text()).toContain("IRN-7781");
  expect(await site.begin(invoice.id)).toMatchObject({ action: "done" });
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
      title: "A tax office refused 1 document",
      opens: { place: "invoices", show: "held" },
    },
  ]);

  const correction = await site.correct("refused", refused.number);
  expect(await site.attention()).toMatchObject([{ title: "A tax office refused 1 document" }]);
  await site.begin(correction.invoice.id);
  await site.register(correction.invoice.id);
  await site.settle();
  expect(await site.attention()).toEqual([]);
  await site.begin(correction.credit_note.id);
  await site.reject(correction.credit_note.id);
  await site.settle();
  expect(await site.attention()).toMatchObject([{ title: "A tax office refused 1 document" }]);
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
  expect(await site.attention()).toMatchObject([{ title: "A tax office refused 2 documents" }]);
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
