import type { InputOf } from "@repo/module/contract";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import type { money as contract } from "../../src/contract/staff.ts";
import { ProviderUnclear, type Settled } from "../../src/provider/index.ts";
import { browserOf, listOf } from "../people.ts";
import { day, minute, mira, money, openSite, type TestSite } from "../site.ts";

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
    expect.stringMatching(/pay.*Deposit/u),
    expect.stringContaining("arrived"),
    expect.stringMatching(/£7\.00 goes back.*Mira.*Studio/u),
    expect.stringMatching(/£7\.00 went back/u),
  ]);
  expect(await told("fr")).toEqual([
    expect.stringMatching(/payer.*Deposit/u),
    expect.stringContaining("arrivé"),
    expect.stringMatching(/Remboursement.*7,00\s*£.*Mira.*Studio/u),
    expect.stringMatching(/7,00\s*£.*remboursés/u),
  ]);
});

it("finds payments by buyer name, title, amount or ID and filters bills and refunds", async () => {
  const site = await openSite();
  const { guest, deposit } = await bookStay(site);
  const { id: bill } = await guest.start({
    for: { stays: (await listOf(site, "stays"))[0]?.id ?? "" },
    once: "sauna",
    amount: 800,
    title: "Sauna",
    buyer: { name: "Asha Patel", email, place: null },
  });
  const find = (search: string, show: "all" | "bills" | "refunded" = "all") =>
    site.staff("money.payments", { ...all, search, show });
  for (const search of ["DEPOSIT", "£50", "50,00 GBP", deposit])
    expect(await find(search)).toMatchObject({ items: [{ id: deposit, standing: "paid" }] });
  expect(await find("patel")).toMatchObject({ items: [{ id: bill }] });
  expect(await find("", "bills")).toMatchObject({
    items: [{ id: bill, standing: "open", link: expect.stringContaining("/pakshi/pay/") }],
  });
  expect(await find(email, "refunded")).toMatchObject({ items: [], nextCursor: null });
});

it("finds an amount only in the currency that staff typed", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const pounds = await asha.buy({ title: "A class", amount: 1250 });
  const rupees = await asha.buy({ title: "A lesson", amount: 1250, currency: "INR" });
  const find = async (search: string) =>
    (await site.staff("money.payments", { ...all, search })).items.map(({ id }) => id).toSorted();
  expect(await find("12.50 GBP")).toEqual([pounds]);
  expect(await find("inr 12.50")).toEqual([rupees]);
  expect(await find("12.50")).toEqual([pounds, rupees].toSorted());
  expect(await find("£12.50")).toEqual([pounds, rupees].toSorted());
});

it("keeps every paid sale when a page ends between two equal prices", async () => {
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
  const other = await asha.buy({ title: "Coffee", amount: 900 });
  const page = { ...all, where: paid, orderBy: [["amount", "desc"]], limit: 2 } as const;
  const { items, nextCursor, total } = await site.staff("money.payments", { ...page, total: true });
  expect(total).toBe(4);
  const next = await idsOf({ ...page, cursor: nextCursor });
  expect(items.map(({ amount }) => amount)).toEqual([money(1200), money(900)]);
  expect(new Set([items[1]?.id, next[0]])).toEqual(new Set([cash, other]));
  expect(next.slice(1)).toEqual([small]);
});

it("filters running memberships by billing interval", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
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

it("keeps a person’s purchase history private from staff who only read payments", async () => {
  const site = await openSite();
  const id = await browserOf(site, "asha").buy({ title: "Course" });
  const limited = { staff: { ...mira, permissions: ["payments.read"] as const } };
  await expect(
    site.staff("money.about", { about: { accountId: "asha" } }, limited),
  ).rejects.toMatchObject({ code: "not_allowed" });
  expect(await site.staff("money.payment", { id }, limited)).toMatchObject({ accountId: null });
  expect(await site.staff("money.payment", { id })).toMatchObject({ accountId: "asha" });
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

it("exports receipts, refunds and unsettled sales under the French headings", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const course = await asha.buy({
    title: "A course",
    amount: 5000,
    buyer: { name: "Verma, Asha", email, place: null },
  });
  site.sleepUntil(site.now() + minute);
  const lesson = await asha.buy({ title: "A class", amount: 1000 });
  await site.advance(day);
  const refund = await lookAtRefund(site, course);
  await refund(2000, true, "click");
  await site.advance(day);
  const workshop = await asha.buy({ title: "A workshop", amount: 700 });
  await site.hourly();

  const paid = await site.bank.payments();
  const reference = (amount: number) =>
    paid.find(({ minorUnits }) => minorUnits === amount)?.reference;
  const { name, csv } = await site.staff(
    "money.export",
    {
      from: Date.parse("2027-03-10T00:00:00Z"),
      until: Date.parse("2027-03-13T00:00:00Z"),
      by: "sale",
    },
    { staff: { ...mira, language: "fr" } },
  );
  expect(name).toBe("payments-2027-03-10-to-2027-03-12.csv");
  expect(csv.split("\r\n")).toEqual([
    "\uFEFFDate,Type,Montant,Devise,Titre,Nom,E-mail,Prestataire,Référence du prestataire,Paiement,Frais,Arrivé à la banque,Devise de la banque,Virement,Viré le",
    `2027-03-10,paiement,50.00,GBP,A course,"Verma, Asha",asha@home.example,pretend,${reference(5000)},${course},0.50,49.50,GBP,PAYOUT 2027-03-11,2027-03-11`,
    `2027-03-10,paiement,10.00,GBP,A class,,asha@home.example,pretend,${reference(1000)},${lesson},0.10,9.90,GBP,PAYOUT 2027-03-11,2027-03-11`,
    `2027-03-11,remboursement,-20.00,GBP,A course,"Verma, Asha",asha@home.example,pretend,${reference(5000)},${course},0.00,-20.00,GBP,PAYOUT 2027-03-12,2027-03-12`,
    `2027-03-12,paiement,7.00,GBP,A workshop,,asha@home.example,pretend,${reference(700)},${workshop},,,,,`,
    "",
  ]);
});

it("exports the whole April payout in euros including a March sale in pounds", async () => {
  let reference = "";
  const april = { id: "PAYOUT-APRIL", at: new Date("2027-04-01T00:30:00+01:00") };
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
        return Effect.succeed({ settled, failed: [], until: new Date("2027-04-02T00:00:00Z") });
      },
    },
  });
  await site.advanceTo(Date.parse("2027-03-31T20:00:00Z"));
  const course = await browserOf(site, "asha").buy({ title: "A course", amount: 5000 });
  reference = (await site.bank.payments())[0]?.reference ?? "";
  await site.advance(2 * day);

  const midnight = (on: string) => Date.parse(`${on}T00:00:00+01:00`);
  const inApril = { from: midnight("2027-04-01"), until: midnight("2027-05-01") };
  const { name, csv } = await site.staff("money.export", { ...inApril, by: "payout" });
  expect(name).toBe("payouts-2027-04-01-to-2027-04-30.csv");
  const other = [
    `2027-04-01,other,-4.00,EUR,Not in the books: re_1,,,pretend,${reference},,0.00,-4.00,EUR,PAYOUT-APRIL,2027-04-01`,
    `2027-04-01,other,4.00,EUR,Not in the books: re_1,,,pretend,${reference},,0.00,4.00,EUR,PAYOUT-APRIL,2027-04-01`,
    "2027-04-01,other,-0.90,EUR,Not in the books: Fee of the account,,,pretend,,,0.00,-0.90,EUR,PAYOUT-APRIL,2027-04-01",
  ];
  expect(csv.split("\r\n")).toEqual([
    "\uFEFFDate,Kind,Amount,Currency,Title,Name,Email,Provider,Provider's reference,Payment,Fee,Arrived in the bank,Currency of the bank,Payout,Paid out on",
    `2027-03-31,payment,50.00,GBP,A course,,asha@home.example,pretend,${reference},${course},1.70,56.60,EUR,PAYOUT-APRIL,2027-04-01`,
    ...other,
    "2027-04-01,payout,,,All of this payout,,,pretend,,,1.70,55.70,EUR,PAYOUT-APRIL,2027-04-01",
    "",
  ]);
  const { from, until } = inApril;
  const steps = [from, midnight("2027-04-02"), midnight("2027-04-03")];
  expect(await site.staff("money.payouts", { steps, until })).toEqual([
    {
      currency: "EUR",
      received: euroMoney(5570),
      fees: euroMoney(170),
      missing: euroMoney(0),
      count: 1,
      unchecked: 1,
      overTime: [euroMoney(5570), euroMoney(0), euroMoney(0)],
      latest: [
        {
          id: expect.any(String),
          reference: "PAYOUT-APRIL",
          state: "reported",
          failedAt: null,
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
  const sales = await site.staff("money.export", { ...inApril, by: "sale" });
  expect(sales.csv.split("\r\n").slice(1)).toEqual([...other, ""]);
});

it("tells staff once the payouts can't be read for three days, until they can again", async () => {
  let isBroken = true;
  const site = await openSite({
    bankIs: {
      payouts: () =>
        isBroken
          ? Effect.fail(new ProviderUnclear({ message: "Not allowed.", keyRefused: false }))
          : Effect.succeed({ settled: [], failed: [], until: new Date("2027-03-20T00:00:00Z") }),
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
  for (const show of ["stopped", "attention"] as const) {
    const { items } = await site.staff("money.memberships", { ...all, show });
    expect(items).toMatchObject([held]);
  }
  expect(await site.staff("money.membership", { id: plan.id })).toMatchObject({
    ...held,
    next: { what: "approve", at, by: "buyer" },
    access: { state: "open", until: at, unlessPaid: false },
    card: null,
    consent: null,
  });
  expect(await site.staff("money.about", { about: { accountId: "asha" } })).toMatchObject({
    memberships: [held],
  });
});

it("doesn't take money from earlier keys as proof that people can pay with the present ones", async () => {
  const site = await openSite();
  await browserOf(site, "asha").buy({ title: "Pottery course", amount: 12_000 });
  const paidAt = site.now();
  const lastIn = async (currency: string) =>
    (await site.staff("money.methods", {})).find((one) => one.currency === currency)?.lastPaidAt;
  expect(await lastIn("GBP")).toBe(paidAt);
  expect(await lastIn("INR")).toBeNull();
  site.useAccount("second");
  expect(await lastIn("GBP")).toBeNull();
});

it("starts nothing in a currency that the owner's account doesn't take, although its keys work", async () => {
  const taken = new Set(["GBP", "INR"]);
  const site = await openSite({ bankIs: { takes: (currency) => taken.has(currency) } });
  const { id: earlier } = await site.staff("money.ask", {
    title: "Violin, November",
    amount: money(150_000, "INR"),
    buyer: { name: null, email },
    language: null,
    due: "2027-03-20",
    sends: false,
    once: "earlier",
  });
  taken.delete("INR");
  const providers = await site.staff("money.providers", {});
  expect(providers.find(({ title }) => title === "pretend")).toEqual({
    title: "pretend",
    state: "ready",
    currencies: ["GBP"],
    untaken: ["INR"],
    missing: [],
    said: null,
    noticesTo: null,
  });
  const bill = (currency: string) =>
    site.staff("money.ask", {
      title: "Violin, December",
      amount: money(150_000, currency),
      buyer: { name: null, email },
      language: null,
      due: "2027-03-20",
      sends: false,
      once: currency,
    });
  const refused = {
    code: "cannot_pay",
    message: expect.stringContaining("Nobody can pay online in INR"),
  };
  await expect(bill("INR")).rejects.toMatchObject(refused);
  await expect(
    browserOf(site, "asha").start({ title: "Pottery", amount: 90_000, currency: "INR" }),
  ).rejects.toMatchObject(refused);
  await bill("GBP");
  expect((await site.staff("money.payments", { ...all, limit: 5 })).items).toHaveLength(2);
  const cash = { way: "cash", day: "2027-03-10", buyer: null, checked: false } as const;
  await site.staff("money.record", { payment: earlier, ...cash });
  expect(await site.staff("money.payment", { id: earlier })).toMatchObject({ standing: "paid" });
});
