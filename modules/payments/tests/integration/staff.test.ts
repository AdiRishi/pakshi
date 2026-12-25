import type { Json } from "@repo/definition";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { browserOf, listOf } from "../people.ts";
import { day, money, openSite, type TestSite } from "../site.ts";

const email = "asha@home.example";
const all = { search: "", show: "all", cursor: null };
const readPrepared = Schema.decodeUnknownSync(Schema.Struct({ seen: Schema.String }));
const readFile = Schema.decodeUnknownSync(
  Schema.Struct({ name: Schema.String, csv: Schema.String }),
);

/** What somebody has on their screen when they press the button. */
async function lookAtRefund(site: TestSite, payment: string) {
  const { seen } = readPrepared(await site.staff("money.prepare_refund", { payment }));
  return (amount: number, keep: boolean, once: string) =>
    site.staff("money.refund", { payment, amount: money(amount), keep, seen, once });
}
const wentBack = async (site: TestSite) => (await site.bank.refunds()).map(({ minor }) => minor);

async function bookStay(site: TestSite) {
  const guest = browserOf(site, null, "guest-1");
  const stay = { creates: { stays: [{ name: "Asha" }] }, amount: 5000, title: "Deposit", email };
  const deposit = await guest.buy(stay);
  const [saved] = await listOf(site, "stays");
  const record = saved?.id ?? "";
  await site.advance(day);
  await guest.buy({
    for: { stays: record },
    once: "rest",
    amount: 15_000,
    title: "The rest",
    email,
  });
  return { guest, deposit, record };
}

it("says what a refund would do, and then does that once", async () => {
  const site = await openSite();
  const { deposit, record } = await bookStay(site);
  expect(await site.staff("money.prepare_refund", { payment: deposit })).toMatchObject({
    left: money(5000),
    cancels: {
      records: [{ collection: "stays", id: record }],
      most: money(20_000),
      usual: money(20_000),
      others: [{ title: "The rest", amount: money(15_000) }],
    },
    byHandAt: null,
  });
  const refund = await lookAtRefund(site, deposit);
  await refund(20_000, false, "the-dialog");
  // The answer got lost, so they press it again.
  await refund(20_000, false, "the-dialog");
  await site.settleDown();
  expect(await wentBack(site)).toEqual([15_000, 5000]);
  expect(await listOf(site, "stays")).toEqual([]);
});

it("refuses the second of two colleagues who refund at the same time", async () => {
  const site = await openSite();
  const { deposit } = await bookStay(site);
  const [mira, olga] = [await lookAtRefund(site, deposit), await lookAtRefund(site, deposit)];
  await mira(700, true, "of-mira");
  await expect(olga(5000, true, "of-olga")).rejects.toMatchObject({
    code: "condition",
    words: { en: expect.stringContaining("Look at the amounts again") },
  });
  await site.settleDown();
  expect(await wentBack(site)).toEqual([700]);
});

it("doesn't give back what else was paid for a locker unless staff write that amount", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const locker = await asha.buy({
    title: "A locker",
    every: "month",
    amount: 500,
    creates: { lockers: [{ number: 4 }] },
  });
  const [saved] = await listOf(site, "lockers");
  await asha.buy({ for: { lockers: saved?.id ?? "" }, once: "lock", amount: 300, title: "A lock" });
  expect(await site.staff("money.prepare_refund", { payment: locker })).toMatchObject({
    cancels: { memberships: ["A locker"], usual: money(500), most: money(800) },
  });
  await (
    await lookAtRefund(site, locker)
  )(500, false, "click");
  await site.settleDown();
  expect((await wentBack(site)).reduce((sum, minor) => sum + minor, 0)).toBe(500);
  expect(await listOf(site, "lockers")).toEqual([]);
  expect(await asha.plans()).toEqual([]);
});

it("tells the story of a payment in both languages", async () => {
  const site = await openSite();
  const { deposit } = await bookStay(site);
  await (
    await lookAtRefund(site, deposit)
  )(700, true, "click");
  await site.settleDown();
  const told = async (language: "en" | "fr") => {
    const { story } = Schema.decodeUnknownSync(
      Schema.Struct({ story: Schema.Array(Schema.Struct({ words: Schema.String })) }),
    )(await site.staff("money.payment", { id: deposit }, language));
    return story.map(({ words }) => words);
  };
  expect(await told("en")).toEqual([
    "Somebody wants to pay for “Deposit”.",
    "The money arrived.",
    "£7.00 goes back. Mira asked for it in Studio.",
    "£7.00 went back.",
  ]);
  expect((await told("fr")).slice(0, 2)).toEqual([
    "Quelqu'un veut payer « Deposit ».",
    "L'argent est arrivé.",
  ]);
});

it("finds a payment by a name, a title or an amount, page by page", async () => {
  const site = await openSite();
  const { guest, deposit } = await bookStay(site);
  const { id: bill } = await guest.start({
    for: { stays: (await listOf(site, "stays"))[0]?.id ?? "" },
    once: "sauna",
    amount: 800,
    title: "Sauna",
    email,
  });
  const find = async (search: string, show = "all") =>
    site.staff("money.payments", { ...all, search, show });
  for (const search of ["DEPOSIT", "£50", "50,00 GBP", deposit])
    expect(await find(search)).toMatchObject({ items: [{ id: deposit, standing: "paid" }] });
  expect(await find("", "bills")).toMatchObject({
    items: [{ id: bill, standing: "open", link: expect.stringContaining("/pakshi/pay/") }],
  });
  expect(await find(email, "refunded")).toMatchObject({ items: [], nextCursor: null });
});

it("shows what was paid for a record, what is open and what comes next", async () => {
  const site = await openSite();
  const { guest, record } = await bookStay(site);
  await guest.start({ for: { stays: record }, once: "sauna", amount: 800, title: "Sauna", email });
  const about = { record: { collection: "stays", id: record } };
  expect(await site.staff("money.about", { about })).toMatchObject({
    paid: [money(20_000)],
    open: [{ title: "Sauna", amount: money(800) }],
    payments: [{ title: "The rest" }, { title: "Deposit" }],
    memberships: [],
  });
  const asha = browserOf(site, "asha");
  await asha.buy({ title: "The club", every: "month", opens: { videos: "all" } });
  // Her account has the address that the guest paid with.
  expect(await site.staff("money.about", { about: { accountId: "asha" } })).toMatchObject({
    paid: [money(21_000)],
    memberships: [{ title: "The club", state: "active" }],
  });
});

it("ends a membership at once, or at the end of what is paid", async () => {
  const site = await openSite();
  const [asha, ben] = [browserOf(site, "asha"), browserOf(site, "ben")];
  const club = { title: "The club", every: "month", opens: { videos: "all" } } as const;
  await asha.buy(club);
  await ben.buy(club);
  const stop = async (who: typeof asha, now: boolean) => {
    const [plan] = await who.plans();
    await site.staff("money.stop", { membership: plan?.id ?? "", now });
    await site.settleDown();
    return plan?.id ?? "";
  };
  const later = await stop(asha, false);
  const over = await stop(ben, true);
  expect(await site.has("asha", "videos")).toBe(true);
  expect(await site.has("ben", "videos")).toBe(false);
  expect(await site.staff("money.membership", { id: later })).toMatchObject({
    state: "stopped",
    next: { what: "end" },
  });
  expect(await site.staff("money.membership", { id: over })).toMatchObject({
    state: "over",
    next: null,
    story: expect.arrayContaining([expect.objectContaining({ words: "Mira ended it in Studio." })]),
  });
  await site.advance(40 * day);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await wentBack(site)).toEqual([]);
});

it("keeps payments with test keys out of sums and the bookkeeper's file", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  site.useAccount("test:first");
  const trial = await asha.buy({ title: "A trial", every: "month", opens: { videos: "all" } });
  site.useAccount("first");
  await site.advance(day);
  const sale = await asha.buy({ title: "=1+1", amount: 700 });
  expect(await site.staff("money.payments", all)).toMatchObject({
    items: [
      { id: sale, isTest: false },
      { id: trial, isTest: true },
    ],
  });
  expect(await site.staff("money.memberships", { ...all, show: "running" })).toMatchObject({
    items: [{ title: "A trial", isTest: true }],
  });
  expect(await site.staff("money.about", { about: { accountId: "asha" } })).toMatchObject({
    paid: [money(700)],
  });
  await (
    await lookAtRefund(site, sale)
  )(200, true, "click");
  const time: Json = { from: 0, until: site.now() + day };
  const lines = readFile(await site.staff("money.export", time))
    .csv.trim()
    .split("\r\n");
  expect(lines).toHaveLength(3);
  // A spreadsheet must not run what a buyer wrote.
  expect(lines[1]).toContain("2027-03-11,payment,7.00,GBP,'=1+1,,asha@home.example,pretend,");
  expect(lines[2]).toContain(",refund,-2.00,GBP,");
});
