import type { InputOf } from "@repo/module/contract";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import type { money as contract } from "../../src/contract/staff.ts";
import { ProviderUnclear, type Settled } from "../../src/provider/index.ts";
import { browserOf, listOf } from "../people.ts";
import { day, mira, money, openSite, type TestSite } from "../site.ts";

const email = "asha@home.example";
const all = { search: "", show: "all", cursor: null } as const;

/** What somebody has on their screen when they press the button. */
async function lookAtRefund(site: TestSite, payment: string) {
  const { seen, left } = await site.staff("money.prepare_refund", { payment, left: null });
  return (amount: number, keep: boolean, once: string) =>
    site.staff("money.refund", { payment, amount: money(amount), keep, left, seen, once });
}
const wentBack = async (site: TestSite) =>
  (await site.bank.refunds()).map(({ minorUnits }) => minorUnits);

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
  expect(await site.staff("money.prepare_refund", { payment: deposit, left: null })).toMatchObject({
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
    message: expect.stringContaining("£7.00 went back already"),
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
  expect(await site.staff("money.prepare_refund", { payment: locker, left: null })).toMatchObject({
    cancels: { memberships: ["A locker"], usual: money(500), most: money(800) },
  });
  await (
    await lookAtRefund(site, locker)
  )(500, false, "click");
  await site.settleDown();
  expect((await wentBack(site)).reduce((sum, minorUnits) => sum + minorUnits, 0)).toBe(500);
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
    const { story } = await site.staff(
      "money.payment",
      { id: deposit },
      { staff: { ...mira, language } },
    );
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
  const find = (search: string, show: "all" | "bills" | "refunded" = "all") =>
    site.staff("money.payments", { ...all, search, show });
  for (const search of ["DEPOSIT", "£50", "50,00 GBP", deposit])
    expect(await find(search)).toMatchObject({ items: [{ id: deposit, standing: "paid" }] });
  expect(await find("", "bills")).toMatchObject({
    items: [{ id: bill, standing: "open", link: expect.stringContaining("/pakshi/pay/") }],
  });
  expect(await find(email, "refunded")).toMatchObject({ items: [], nextCursor: null });
});

it("narrows and sorts the lists of payments and memberships", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const small = await asha.buy({ title: "Tea", amount: 300 });
  await site.advance(day);
  const large = await asha.buy({ title: "Lunch", amount: 1200 });
  const { id: cash } = await site.staff("money.ask", {
    title: "Room",
    amount: money(900),
    buyer: { name: "Ben", email: null },
    language: null,
    due: null,
    sends: false,
    once: "room",
  });
  await site.staff("money.record", {
    payment: cash,
    way: "cash",
    day: new Date(site.now()).toISOString().slice(0, 10),
    buyer: null,
  });
  await asha.start({ title: "A gift", amount: 500 });
  const idsOf = async (more: Partial<InputOf<typeof contract, "payments">>) =>
    (await site.staff("money.payments", { ...all, ...more })).items.map(({ id }) => id);
  const paid = { standing: "paid" };
  expect(await idsOf({ where: paid, orderBy: [["amount", "asc"]] })).toEqual([small, cash, large]);
  expect(await idsOf({ where: { way: "cash" } })).toEqual([cash]);
  expect(await idsOf({ where: { ...paid, amountGBP: { gte: money(900) } } })).toHaveLength(2);
  const today = { at: { gte: { $date: new Date(site.now() - 1000).toISOString() } } };
  expect(await idsOf({ where: { ...paid, ...today } })).not.toContain(small);
  // The next page goes on after the first, also between equal amounts.
  const page = { ...all, where: paid, orderBy: [["amount", "desc"]], limit: 2 } as const;
  const { nextCursor, total } = await site.staff("money.payments", { ...page, total: true });
  expect(total).toBe(3);
  expect(await idsOf({ ...page, cursor: nextCursor })).toEqual([small]);

  const club = { opens: { videos: "all" } } as const;
  await asha.buy({ title: "Monthly", every: "month", amount: 1000, ...club });
  await browserOf(site, "ben").buy({ title: "Yearly", every: "year", amount: 9000, ...club });
  const { items } = await site.staff("money.memberships", {
    ...all,
    show: "running",
    where: { every: "year" },
  });
  expect(items.map(({ title }) => title)).toEqual(["Yearly"]);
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
  const sale = await asha.buy({ title: "＝1+1; more", amount: 700 });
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
  const time = { from: 0, until: site.now() + day };
  const lines = (await site.staff("money.export", { ...time, by: "sale" })).csv
    .trim()
    .split("\r\n");
  expect(lines).toHaveLength(3);
  // A spreadsheet must not run what a buyer wrote.
  expect(lines[1]).toContain(
    `2027-03-11,payment,7.00,GBP,"'＝1+1; more",,asha@home.example,pretend,`,
  );
  expect(lines[2]).toContain(",refund,-2.00,GBP,");
});

it("says in the file for the bookkeeper what the bank got for each payment, and when", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const id = await asha.buy({ title: "A course", amount: 5000 });
  await asha.buy({ title: "A class", amount: 1000 });
  await (
    await lookAtRefund(site, id)
  )(2000, true, "click");
  await site.advance(day);
  // It arrived after the last payout.
  await asha.buy({ title: "A workshop", amount: 700 });
  await site.hourly();
  const { csv } = await site.staff("money.export", {
    from: 0,
    until: site.now() + day,
    by: "sale",
  });
  const [head = "", ...lines] = csv.trim().split("\r\n");
  const columns = head.split(",");
  const parts = (line: string) => {
    const cells = line.split(",");
    const at = (name: string) => cells[columns.indexOf(name)];
    return ["Title", "Amount", "Fee", "Arrived in the bank", "Payout", "Paid out on"].map(at);
  };
  // Two of them arrived at the same moment, and nothing says which one comes first.
  expect(new Set(lines.map(parts))).toEqual(
    new Set([
      ["A course", "50.00", "0.50", "49.50", "PAYOUT 2027-03-11", "2027-03-11"],
      ["A class", "10.00", "0.10", "9.90", "PAYOUT 2027-03-11", "2027-03-11"],
      ["A course", "-20.00", "0.00", "-20.00", "PAYOUT 2027-03-11", "2027-03-11"],
      ["A workshop", "7.00", "", "", "", ""],
    ]),
  );
});

it("puts all that a payout had into the file by payout, also from the month before", async () => {
  let reference = "";
  const payout = (id: string, on: string) => ({ id, at: new Date(`${on}T00:00:00Z`) });
  const april = payout("PAYOUT-APRIL", "2027-04-01");
  const euros = (minorUnits: number) => ({ minorUnits, currency: "EUR" });
  const euroMoney = (minorUnits: number) => ({ $money: [minorUnits, "EUR"] });
  const site = await openSite({
    bankIs: {
      payouts: () => {
        const about = { payment: reference, title: null, payout: april };
        const settled: Settled[] = [
          { ...about, id: "1", kind: "payment", refund: null, amount: euros(5830), fee: 170 },
          // The buyer's bank sent a refund back, and the books don't count that one any more.
          { ...about, id: "2", kind: "back", refund: "re_1", amount: euros(-400), fee: 0 },
          { ...about, id: "3", kind: "back", refund: "re_1", amount: euros(400), fee: 0 },
          {
            id: "4",
            kind: "other",
            payment: null,
            refund: null,
            amount: euros(-90),
            fee: 0,
            title: "Fee of the account",
            payout: april,
          },
        ];
        return Effect.succeed({ settled, until: new Date("2027-04-02T00:00:00Z") });
      },
    },
  });
  await site.advanceTo(Date.parse("2027-03-31T20:00:00Z"));
  await browserOf(site, "asha").buy({ title: "A course", amount: 5000 });
  reference = (await site.bank.payments())[0]?.reference ?? "";
  await site.advance(2 * day);

  const midnight = (on: string) => Date.parse(`${on}T00:00:00+01:00`);
  const inApril = { from: midnight("2027-04-01"), until: midnight("2027-05-01") };
  const file = async (by: "sale" | "payout") =>
    (await site.staff("money.export", { ...inApril, by })).csv.trim().split("\r\n").slice(1);
  const byPayout = await file("payout");
  expect(byPayout.map((line) => line.split(",").slice(0, 5))).toEqual([
    ["2027-03-31", "payment", "50.00", "GBP", "A course"],
    ["2027-04-01", "other", "-4.00", "EUR", "Not in the books: re_1"],
    ["2027-04-01", "other", "4.00", "EUR", "Not in the books: re_1"],
    ["2027-04-01", "other", "-0.90", "EUR", "Not in the books: Fee of the account"],
    ["2027-04-01", "payout", "", "", "All of this payout"],
  ]);
  expect(byPayout.at(-1)?.split(",").slice(-5)).toEqual([
    "1.70",
    "55.70",
    "EUR",
    "PAYOUT-APRIL",
    "2027-04-01",
  ]);
  const { from, until } = inApril;
  const steps = [from, midnight("2027-04-02"), midnight("2027-04-03")];
  expect(await site.staff("money.payouts", { steps, until })).toEqual([
    {
      currency: "EUR",
      received: euroMoney(5570),
      fees: euroMoney(170),
      count: 1,
      overTime: [euroMoney(5570), euroMoney(0), euroMoney(0)],
      latest: [
        {
          id: "PAYOUT-APRIL",
          provider: "pretend",
          at: april.at.getTime(),
          received: euroMoney(5570),
          fees: euroMoney(170),
          payments: 1,
        },
      ],
    },
  ]);
  // The books of April don't have the sale of March, and still have what nobody knows.
  expect(await file("sale")).toHaveLength(3);
});

it("tells staff once the payouts can't be read for three days, until they can again", async () => {
  let isBroken = true;
  const site = await openSite({
    bankIs: {
      payouts: () =>
        isBroken
          ? Effect.fail(new ProviderUnclear({ message: "Not allowed.", keyRefused: false }))
          : Effect.succeed({ settled: [], until: new Date("2027-03-20T00:00:00Z") }),
    },
  });
  await browserOf(site, "asha").buy({ title: "A course", amount: 5000 });
  await site.advance(2 * day);
  expect(await site.staff("money.alerts", {})).toEqual([]);
  await site.advance(2 * day);
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { words: expect.stringContaining("what Pretend has paid out since March 10, 2027") },
  ]);
  isBroken = false;
  await site.hourly();
  expect(await site.staff("money.alerts", {})).toEqual([]);
});

it("shows the paid end of a held renewal on the membership and the buyer's account", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({ title: "The club", every: "month", opens: { videos: "all" } });
  const [plan] = await asha.plans();
  if (!plan) throw new Error("No membership");
  const restore = await site.backUp();
  await restore();
  const at = Date.parse("2027-04-10T08:00:00Z");
  const held = { id: plan.id, state: "held", at };
  const list = await site.staff("money.memberships", { ...all, show: "running" });
  expect(list.items).toMatchObject([held]);
  const ending = await site.staff("money.memberships", { ...all, show: "stopped" });
  expect(ending.items).toMatchObject([held]);
  expect(await site.staff("money.membership", { id: plan.id })).toMatchObject({
    ...held,
    next: { what: "end", at },
    card: null,
  });
  expect(await site.staff("money.about", { about: { accountId: "asha" } })).toMatchObject({
    memberships: [held],
  });
});
