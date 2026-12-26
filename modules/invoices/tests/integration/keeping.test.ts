import type { InputOf } from "@repo/module/contract";
import { expect, it } from "vitest";

import type { invoices } from "../../src/contract/index.ts";
import { openSite, orderOf } from "../site.ts";

type Question = InputOf<typeof invoices, "download">;

const all = { search: null, cursor: null, kind: null, issuer: null, days: null };

it("shows a document to whoever has its address, also while nobody can make a PDF", async () => {
  const site = await openSite();
  await site.saveIssuer();
  site.browser.isDown = true;
  const invoice = await site.issue(orderOf("one"));
  await site.settle();
  expect(site.problems).toEqual(["invoices.keep"]);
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
  expect(site.browser.printed).toBe(1);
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
    const zip = await (await site.open(url)).text();
    return { url, names: [...new Set(zip.match(/RJ-26-27-I\d+\.pdf/gu))] };
  };
  const { url, names } = await namesIn({ ...everything, except: [] });
  expect(names).toEqual(["RJ-26-27-I00001.pdf", "RJ-26-27-I00002.pdf"]);
  const [two] = items;
  expect((await namesIn({ ...everything, except: [two?.id ?? ""] })).names).toEqual([
    "RJ-26-27-I00001.pdf",
  ]);
  expect((await namesIn({ ids: [two?.id ?? ""] })).names).toEqual(["RJ-26-27-I00002.pdf"]);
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

it("waits for a tax office before the buyer has the document", async () => {
  const site = await openSite({ registers: true });
  await site.saveIssuer();
  const invoice = await site.issue(orderOf("one"));
  await site.settle();
  const url = invoice?.url ?? "";
  expect(await (await site.open(url)).text()).toContain("The tax office is registering it.");
  expect(await site.attach("one")).toMatchObject({ file: null });
  expect(site.browser.printed).toBe(0);

  await site.register(invoice?.id ?? "");
  await site.settle();
  expect(await (await site.open(url)).text()).toContain("IRN-7781");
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
  expect(await site.files()).toEqual([]);
});
