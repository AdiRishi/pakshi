import { accounts } from "@repo/accounts/contract";
import { tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Struct from "effect/Struct";
import { assert, expect, it } from "vitest";

import type { PaymentProvider } from "../../src/provider/index.ts";
import { browserOf, business, checkBooks, createRecord, listOf } from "../people.ts";
import { openSchool } from "../school.ts";
import { day, definition, minute, money, openSite, type TestSite } from "../site.ts";

const at = (text: string) => Date.parse(`${text}Z`);
const club = { title: "The club", every: "month", opens: { videos: "all" }, amount: 1200 } as const;
const gold = { ...club, title: "Gold", opens: { videos: "all", workshops: "all" }, amount: 3000 };

it("goes on from yesterday's database without charging anybody twice", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const ben = browserOf(site, "ben");
  const cara = browserOf(site, "cara");
  const eve = browserOf(site, "eve");
  const fay = browserOf(site, "fay");
  for (const member of [asha, ben, eve, fay]) await member.buy(club);
  const gift = await cara.buy({ title: "A gift", amount: 700 });
  await site.advanceTo(at("2027-04-09T20:00"));
  const class_ = { title: "A class", creates: { bookings: [{ day: "2027-05-01" }] }, amount: 2500 };
  const booking = await cara.start(class_);
  const upgrade = await eve.start(gold);

  const restore = await site.backUp();
  // Everything from here on is lost, and only the bank remembers it.
  await site.advanceTo(at("2027-04-10T07:00"));
  await site.bank.feel({ charges: "declined" });
  await site.advanceTo(at("2027-04-10T08:30"));
  await site.bank.feel({ charges: "paid" });
  for (const member of [ben, asha]) {
    const [plan] = await member.plans();
    const page = await member.get(plan?.manageUrl ?? "");
    const link = /href="([^"]*\/pakshi\/pay\/\w+)"/u.exec(page.html)?.[1] ?? "";
    await member.payAt(link);
  }
  await cara.payAt(booking.url);
  await site.call("payments.refund", {
    payment: gift,
    record: null,
    amount: money(300),
    keep: true,
    once: "nice",
  });
  await eve.payAt(upgrade.url);
  const lost = await fay.buy(gold);
  const paid = (await site.bank.payments()).map(({ reference }) => reference).toSorted();
  await site.advanceTo(at("2027-04-11T09:00"));
  expect((await site.bank.payments()).map(({ reference }) => reference).toSorted()).toEqual(paid);

  await restore();
  expect(await asha.plans()).toMatchObject([{ paidUntil: { $date: "2027-04-10T08:00:00.000Z" } }]);
  await site.advance(3 * day);

  expect((await site.bank.payments()).map(({ reference }) => reference).toSorted()).toEqual(paid);
  for (const member of [asha, ben])
    expect(await member.plans()).toMatchObject([
      {
        renewal: "held",
        paidUntil: { $date: "2027-05-10T08:00:00.000Z" },
        lastPaymentFailed: false,
      },
    ]);
  expect(await eve.plans()).toMatchObject([{ title: "Gold", renewal: "held" }]);
  expect(await site.has("eve", "workshops")).toBe(true);
  expect(await listOf(site, "bookings")).toHaveLength(1);
  expect(await cara.payment(booking.id)).toMatchObject({ status: "paid" });
  expect(await cara.payment(gift)).toMatchObject({ status: "paid", refunded: money(300) });
  expect(await site.bank.refunds()).toHaveLength(1);

  // Nobody can know what these were for, so staff decide.
  expect(await fay.payment(lost)).toBeNull();
  expect(await fay.plans()).toEqual([]);
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { payment: gift, words: expect.stringContaining("Pakshi gave £3.00 back") },
    { words: expect.stringContaining("fay@home.example paid £30.00") },
  ]);
  const { bank, ours } = await checkBooks(site);
  const unknown = Object.entries(bank).filter(([reference]) => !(reference in ours));
  expect(unknown.map(([, amount]) => amount)).toEqual([3000]);
  expect(Object.entries(ours).every(([reference, amount]) => bank[reference] === amount)).toBe(
    true,
  );
  expect(site.failures).toEqual([]);

  await site.advanceTo(at("2027-05-11T09:00"));
  expect((await site.bank.payments()).map(({ reference }) => reference).toSorted()).toEqual(paid);
});

it("gives money back that somebody asks for after a restore, beside what went back before it", async () => {
  const site = await openSite();
  const cara = browserOf(site, "cara");
  const gift = await cara.buy({ title: "A gift", amount: 10_000 });
  await site.advance(day);
  const giveBack = async (minorUnits: number, once: string) => {
    const wanted = { payment: gift, record: null, amount: money(minorUnits), keep: true, once };
    await site.call("payments.refund", wanted);
    await site.settleDown();
  };
  const restore = await site.backUp();
  await giveBack(300, "nice");
  await restore();
  await giveBack(5000, "half");
  // The site's own work from before the restore runs again, and that went back already.
  await giveBack(300, "nice");
  expect((await site.bank.refunds()).map(({ minorUnits }) => minorUnits)).toEqual([300, 5000]);
  expect(await cara.payment(gift)).toMatchObject({ refunded: money(5300) });

  // Until the bank says what went back, nobody can work out how much is left.
  await site.advance(minute);
  await restore();
  await site.bank.feel({ answers: false });
  await expect(giveBack(100, "late")).rejects.toMatchObject({ code: "condition" });
});

it.each([1, 3])("recognizes bank retry %i when the backup predates the request", async (retry) => {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const payment = await buyer.buy({ amount: 1200 });
  const request = { payment, record: null, amount: money(300), keep: true, once: "late" };
  const restore = await site.backUp();
  await site.bank.feel({ refunds: "refused" });
  await site.call("payments.refund", request);
  await site.settleDown();
  if (retry === 3) {
    await site.advance(day / 24);
    await site.advance(day);
  }
  await site.bank.feel({ refunds: "done" });
  await site.advance(3 * day);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 300 }]);
  await restore();
  await site.call("payments.refund", request);
  await site.settleDown();
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 300 }]);
  expect(await buyer.payment(payment)).toMatchObject({ refunded: money(300) });
});

async function refusedThroughSchedule() {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const payment = await buyer.buy({ amount: 1200 });
  const request = { payment, record: null, amount: money(300), keep: true, once: "late" };
  const restore = await site.backUp();
  await site.bank.feel({ refunds: "refused" });
  await site.call("payments.refund", request);
  await site.settleDown();
  await site.advance(day / 24);
  await site.advance(day);
  await site.advance(3 * day);
  const [alert] = await site.staff("money.alerts", {});
  assert(alert?.refund && alert.canTryAgain);
  const { refund } = alert;
  const retry = async () => {
    await site.staff("money.refund_again", { refund });
    await site.settleDown();
  };
  return { site, buyer, request, restore, retry, refund };
}

it("recognizes a staff retry even when the backup predates all the refusals", async () => {
  const { site, buyer, request, restore, retry } = await refusedThroughSchedule();
  await retry();
  await site.bank.feel({ refunds: "done" });
  await retry();
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 300 }]);
  await restore();
  await site.call("payments.refund", request);
  await site.settleDown();
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 300 }]);
  expect(await buyer.payment(request.payment)).toMatchObject({ refunded: money(300) });
});

it("leaves staff a manual resolution after the last recoverable retry", async () => {
  const { site, request, refund, retry } = await refusedThroughSchedule();
  await retry();
  await retry();
  await site.bank.feel({ refunds: "done" });
  await expect(retry()).rejects.toMatchObject({ code: "condition" });
  expect(await site.staff("money.alerts", {})).toMatchObject([{ refund, canTryAgain: false }]);
  await site.staff("money.refund_is_done", { refund });
  expect(await site.staff("money.payment", { id: request.payment })).toMatchObject({
    alerts: [],
    confirmed: money(300),
    left: money(900),
  });
  expect(await site.bank.refunds()).toEqual([]);
});

async function pendingBank({ history = true, providerSchedules = false } = {}) {
  let confirmed = false;
  const site = await openSite({
    providerSchedules,
    bankIs: (bank) => ({
      ...(!history && { history: null }),
      refund: (asked) => Effect.as(bank.refund(asked), { state: "processing" } as const),
      lookRefund: (asked) =>
        Effect.map(bank.lookRefund(asked), (found) =>
          found && !confirmed ? ({ state: "processing" } as const) : found,
        ),
      takenBack: (payment) => (confirmed ? bank.takenBack(payment) : Effect.succeed([])),
    }),
  });
  return {
    site,
    confirm: () => {
      confirmed = true;
    },
  };
}

async function pendingRetry(site: TestSite, payment: string) {
  const request = { payment, record: null, amount: money(300), keep: true, once: "late" };
  await site.bank.feel({ refunds: "refused" });
  await site.call("payments.refund", request);
  await site.settleDown();
  await site.bank.feel({ refunds: "done" });
  await site.advance(day / 24);
  const [pending] = await site.bank.refunds();
  assert(pending);
  return { request, pending };
}

async function recoveredCheckout(source: "history" | "backup" | "link") {
  const { site, confirm } = await pendingBank({ history: source === "history" });
  const buyer = browserOf(site, "asha");
  const { id: payment, url } = await buyer.start(club);
  if (source === "backup") await buyer.payAt(url);
  const restore = await site.backUp();
  if (source !== "backup") await buyer.payAt(url);
  const { request, pending } = await pendingRetry(site, payment);
  await restore();
  site.sleepUntil(site.now() + minute);
  if (source === "link") await buyer.payAt(url);
  else await site.job("payments.compare", {});
  await site.settleDown();
  expect(await buyer.payment(payment)).toMatchObject({ status: "paid", amount: money(1200) });
  return { site, buyer, request, pending, confirm };
}

async function recoveredRenewal(collector: "provider" | "automatic") {
  const { site, confirm } = await pendingBank({ providerSchedules: collector === "provider" });
  const buyer = browserOf(site, "asha");
  const first = await buyer.buy(club);
  const [plan] = await buyer.plans();
  assert(plan);
  expect(plan.renewal).toBe(collector);
  await site.advanceTo(at("2027-04-09T08:00"));
  const restore = await site.backUp();
  await site.advanceTo(at("2027-04-10T09:00"));
  const membership = await site.staff("money.membership", { id: plan.id });
  const renewal = membership.payments.find(({ id }) => id !== first);
  assert(renewal);
  const { request, pending } = await pendingRetry(site, renewal.id);
  await restore();
  site.sleepUntil(site.now() + minute);
  if (collector === "provider") await site.job("payments.schedule", { id: plan.id });
  else await site.job("payments.compare", {});
  await site.settleDown();
  expect(await buyer.payment(renewal.id)).toMatchObject({ status: "paid", amount: money(1200) });
  expect(await site.bank.charges()).toHaveLength(1);
  return { site, buyer, request, pending, confirm };
}

const recoveredSales = [
  { sale: "checkout in the backup", recover: () => recoveredCheckout("backup") },
  { sale: "checkout found in provider history", recover: () => recoveredCheckout("history") },
  { sale: "reopened checkout without provider history", recover: () => recoveredCheckout("link") },
  { sale: "provider-billed renewal", recover: () => recoveredRenewal("provider") },
  { sale: "Pakshi-billed renewal", recover: () => recoveredRenewal("automatic") },
];

it.each(recoveredSales)(
  "keeps the membership while the refund is pending on a $sale",
  async ({ recover }) => {
    const { site, buyer, request } = await recover();
    await expect(site.call("payments.refund", { ...request, keep: false })).rejects.toMatchObject({
      code: "condition",
    });
    expect(await buyer.plans()).toMatchObject([{ title: "The club" }]);
  },
);

it.each(recoveredSales)("confirms one £3 refund after restoring a $sale", async ({ recover }) => {
  const { site, request, pending, confirm } = await recover();
  const { payment } = request;
  await site.call("payments.refund", request);
  await site.settleDown();
  expect(await site.bank.refunds()).toMatchObject([{ id: pending.id, minorUnits: 300 }]);
  expect(await site.staff("money.payment", { id: payment })).toMatchObject({
    confirmed: money(0),
    goingBack: money(300),
  });
  confirm();
  await site.advance(day);
  expect(await site.staff("money.payment", { id: payment })).toMatchObject({
    confirmed: money(300),
    goingBack: money(0),
    left: money(900),
  });
  expect(await site.bank.refunds()).toMatchObject([{ id: pending.id, minorUnits: 300 }]);
});

it("keeps a recovered retry pending while the original merchant is disconnected", async () => {
  const { site, request, pending, confirm } = await recoveredCheckout("history");
  await site.call("payments.refund", request);
  await site.settleDown();
  site.retireProvider("pretend");
  await site.advance(day / 24);
  expect(await site.staff("money.payment", { id: request.payment })).toMatchObject({
    refunds: [{ state: "processing", amount: money(300) }],
    alerts: [{ words: expect.stringMatching(/reconnect.*pretend.*£3\.00/i) }],
  });
  site.reconnectProvider("pretend");
  confirm();
  await site.advance(day);
  expect(await site.staff("money.payment", { id: request.payment })).toMatchObject({
    confirmed: money(300),
    goingBack: money(0),
    alerts: [],
  });
  expect(await site.bank.refunds()).toMatchObject([{ id: pending.id, minorUnits: 300 }]);
});

it("doesn't turn a recovered transfer into a cancellation or another refund", async () => {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const payment = await buyer.buy(club);
  const request = { payment, record: null, amount: money(300), keep: true, once: "late" };
  const restore = await site.backUp();
  await site.call("payments.refund", request);
  await site.settleDown();
  await restore();
  await expect(site.call("payments.refund", { ...request, keep: false })).rejects.toMatchObject({
    code: "condition",
  });
  await expect(site.call("payments.refund", { ...request, amount: null })).rejects.toMatchObject({
    code: "condition",
  });
  await expect(
    site.call("payments.refund", { ...request, amount: money(500) }),
  ).rejects.toMatchObject({ code: "condition" });
  for (const amount of [money(200), money(300, "INR")])
    await expect(site.call("payments.refund", { ...request, amount })).rejects.toMatchObject({
      code: "invalid",
    });
  await site.call("payments.refund", request);
  await site.advance(day);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 300, currency: "GBP" }]);
  expect(await buyer.payment(payment)).toMatchObject({ refunded: money(300) });
  expect(await buyer.plans()).toMatchObject([{ title: "The club" }]);
  expect(await site.has("asha", "videos")).toBe(true);
});

it("doesn't let a buyer pay again on a page from before the restore", async () => {
  const site = await openSite();
  const cara = browserOf(site, "cara");
  const { id, url } = await cara.start({ title: "A gift", amount: 700 });
  await site.advance(day);
  const restore = await site.backUp();
  await cara.payAt(url);
  await site.advance(day);
  await restore();
  const answer = await cara.agree(url);
  expect(cara.checkoutIn(answer)).toBeNull();
  expect(await site.bank.payments()).toHaveLength(1);
  expect(await cara.payment(id)).toMatchObject({ status: "paid" });
});

it("doesn't charge while it is cut off from the bank, and catches up afterwards", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.advanceTo(at("2027-04-10T07:59"));
  await site.bank.feel({ answers: false });
  await site.advance(day);
  expect(await site.has("asha", "videos")).toBe(true);
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { words: expect.stringContaining("can't find out whether this was paid") },
  ]);
  await site.bank.feel({ answers: true });
  await site.advance(5 * 60 * minute);
  expect(await site.bank.charges()).toHaveLength(1);
  expect(await asha.plans()).toMatchObject([{ paidUntil: { $date: "2027-05-10T08:00:00.000Z" } }]);
  expect(await site.staff("money.alerts", {})).toEqual([]);
});

it("leaves a plan to staff if its money was taken back since the backup", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.advance(day);
  const restore = await site.backUp();
  site.sleepUntil(site.now() + 60 * minute);
  const [payment] = await site.bank.payments();
  await site.bank.takeBack(payment?.reference ?? "", "dispute", club.amount);
  await restore();
  // The month is over before the hourly comparison, so the renewal is the first to look.
  site.sleepUntil(at("2027-04-10T09:00"));
  const [plan] = await asha.plans();
  assert.isDefined(plan);
  await site.job("payments.renew", { id: plan.id });
  await site.settleDown();
  expect(await site.staff("money.membership", { id: plan.id })).toMatchObject({
    state: "paused",
    next: { what: "decide", by: "staff" },
  });
  expect(await site.bank.charges()).toEqual([]);
  expect(await site.bank.payments()).toHaveLength(1);
});

it.each([
  { result: "fails", bounces: true, renewal: "automatic", alerts: [] },
  {
    result: "settles",
    bounces: false,
    renewal: "by_link",
    alerts: [{ words: expect.stringContaining("asha@home.example paid £20.00") }],
  },
])(
  "waits for an unknown debit that $result days after restore",
  async ({ bounces, renewal, alerts }) => {
    const site = await openSite();
    const asha = browserOf(site, "asha");
    const restore = await site.backUp();
    const id = await asha.buy({ title: "Workshop", amount: 2000 }, { days: 4, bounces });
    await site.advance(minute);
    await restore();
    await site.hourly();
    expect(await asha.payment(id)).toBeNull();
    expect(await site.staff("money.alerts", {})).toEqual([]);

    await asha.buy(club);
    await site.advance(2 * day);
    expect(await site.staff("money.alerts", {})).toEqual([]);
    expect(await asha.plans()).toMatchObject([{ renewal: "automatic" }]);

    await site.advance(3 * day);
    await site.hourly();
    expect(await site.staff("money.alerts", {})).toMatchObject(alerts);
    expect(await asha.plans()).toMatchObject([{ renewal }]);
  },
);

it.each([
  { saved: "sale", result: "paid", bounces: false },
  { saved: "checkout", result: "paid", bounces: false },
  { saved: "sale", result: "failed", bounces: true },
  { saved: "checkout", result: "failed", bounces: true },
])(
  "tracks a delayed payment until it is $result after restoring the $saved",
  async ({ saved, result, bounces }) => {
    const site = await openSite();
    const asha = browserOf(site, "asha");
    const { id, url } = await asha.start({ title: "Workshop", amount: 2000 });
    if (saved === "checkout") await asha.agree(url);
    const restore = await site.backUp();
    await asha.payAt(url, { days: 4, bounces });
    await site.advance(minute);
    await restore();
    await site.hourly();
    expect(await asha.payment(id)).toMatchObject({ status: "processing" });
    expect(asha.checkoutIn(await asha.agree(url))).toBeNull();
    await site.advance(5 * day);
    expect(await asha.payment(id)).toMatchObject({ status: result, amount: money(2000) });
    expect(await site.bank.payments()).toHaveLength(bounces ? 0 : 1);
    expect(await site.staff("money.alerts", {})).toEqual([]);
  },
);

it("says whose sale it lost and what went back of it, and is silent if all of it did", async () => {
  const site = await openSchool();
  const restore = await site.backUp();
  const asha = browserOf(site, "asha");
  const kept = await asha.buy({ title: "A course", amount: 2500 });
  const undone = await asha.buy({ title: "A workshop", amount: 1200 });
  const refund = { record: null, keep: true, once: "nice" };
  await site.call("payments.refund", { ...refund, payment: kept, amount: money(1000) });
  await site.call("payments.refund", { ...refund, payment: undone, amount: null });
  await site.settleDown();
  await restore();
  await site.hourly();
  const words = async () => {
    const alerts = await site.staff("money.alerts", {});
    return alerts.map(({ title, words }) => ({ title, words }));
  };
  expect(await words()).toMatchObject([
    { title: null, words: expect.stringMatching(/asha@home.example paid £25.00.*£10.00 of it/u) },
  ]);

  // The invoices come back from the bucket a little later, because the buyer has them.
  await site.job("invoices.catch_up", {});
  expect(await words()).toMatchObject([
    { title: "A course, asha@home.example", words: expect.stringContaining("on invoice INV-0001") },
  ]);
  await site.hourly();
  expect(await words()).toHaveLength(1);
});

it("follows what happens to a sale that it lost, until nobody has to do anything", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const restore = await site.backUp();
  await asha.buy({ title: "A course", amount: 2500 });
  const [paid] = await site.bank.payments();
  const reference = paid?.reference ?? "";
  await restore();
  await site.hourly();
  const words = async () => (await site.staff("money.alerts", {})).map((one) => one.words);
  expect(await words()).toEqual([expect.stringContaining("give the money back there")]);

  // Staff do as the alert says, in two parts.
  await site.bank.takeBack(reference, "refund", 1000);
  await site.hourly();
  expect(await words()).toEqual([expect.stringContaining("£10.00 of it went back already")]);
  await site.bank.takeBack(reference, "refund", 1500);
  await site.hourly();
  expect(await words()).toEqual([]);
  await site.hourly();
  expect(await words()).toEqual([]);
});

it("waits for the bank before it calls a disputed sale that it lost done", async () => {
  const site = await openSite();
  const restore = await site.backUp();
  await browserOf(site, "asha").buy({ title: "A course", amount: 2500 });
  const [paid] = await site.bank.payments();
  await site.bank.takeBack(paid?.reference ?? "", "dispute", 2500);
  await restore();
  await site.hourly();
  const words = async () => (await site.staff("money.alerts", {})).map((one) => one.words);
  expect(await words()).toEqual([expect.stringContaining("before the bank has decided")]);
  await site.advance(40 * day);
  const [dispute] = await site.bank.refunds();
  await site.bank.decide(dispute?.id ?? "", "won");
  await site.hourly();
  const [after] = await words();
  expect(after).toContain("asha@home.example paid £25.00");
  expect(after).not.toContain("decided");
});

it("doesn't ask staff to give back money for a sale that it finds again", async () => {
  const site = await openSite();
  const pay = (payment: string) =>
    site.staff("money.record", { payment, way: "cash", day: "2027-03-10", buyer: null });
  const mistake = async (payment: string) => {
    const { left } = await site.staff("money.payment", { id: payment });
    const wrong = { payment, left, reason: "Another Asha", outcome: "owed", due: null } as const;
    return site.staff("money.was_a_mistake", wrong);
  };
  const asha = browserOf(site, "asha");
  const { id } = await asha.start({ title: "A course", amount: 2500 });
  await pay(id);
  const restore = await site.backUp();
  const { instead } = await mistake(id);
  const bill = await site.staff("money.payment", { id: instead ?? "" });
  await asha.payAt(bill.link ?? "");
  await restore();
  await site.hourly();
  expect(await site.staff("money.alerts", {})).toHaveLength(2);

  // The mistake is gone from the books too, so staff take the money away once more.
  await mistake(id);
  await site.hourly();
  await site.settleDown();
  expect(await site.staff("money.payment", { id: instead ?? "" })).toMatchObject({
    standing: "paid",
  });
  expect(await site.staff("money.alerts", {})).toEqual([
    expect.objectContaining({ words: expect.stringContaining("nobody but you knows which cash") }),
  ]);
});

it("finds the money of a bill that somebody had tried to pay many times before", async () => {
  const site = await openSite();
  const { url, id } = await site.staff("money.ask", {
    title: "Piano lesson",
    amount: money(3000),
    buyer: { name: null, email: "asha@home.example" },
    sends: false,
    language: null,
    due: null,
    once: "bill",
  });
  const asha = browserOf(site, null, "guest-1");
  for (let time = 0; time < 15; time += 1) {
    await asha.agree(url);
    await site.advance(4 * day);
  }
  const restore = await site.backUp();
  await asha.payAt(url);
  await site.advance(minute);
  await restore();
  await site.job("payments.compare", {});
  await site.settleDown();
  expect(await site.staff("money.payment", { id })).toMatchObject({ standing: "paid" });
  expect(await site.bank.payments()).toHaveLength(1);
});

it("lets nobody try more often than a restored database could find again", async () => {
  const site = await openSite();
  const asha = browserOf(site, null, "guest-1");
  const { url } = await site.staff("money.ask", {
    title: "Piano lesson",
    amount: money(3000),
    buyer: { name: null, email: "asha@home.example" },
    sends: false,
    language: null,
    due: null,
    once: "bill",
  });
  for (let time = 0; time < 12; time += 1) {
    expect(asha.checkoutIn(await asha.agree(url))).not.toBeNull();
    await site.advance(day);
  }
  expect((await asha.agree(url)).text).toContain("many times without paying");
  await site.advance(20 * day);
  await asha.payAt(url);
  expect(await site.bank.payments()).toHaveLength(1);
});

it("compares its books in steps, however many payments are open", async () => {
  const site = await openSite();
  const cara = browserOf(site, "cara");
  for (let member = 0; member < 60; member += 1) await browserOf(site, `member${member}`).buy(club);
  const open = [];
  for (let gift = 0; gift < 500; gift += 1)
    open.push(await cara.start({ title: `Gift ${gift}`, amount: 700 }));
  const restore = await site.backUp();
  const lost = open.slice(0, 50);
  for (const { url } of lost) await cara.payAt(url);
  await site.advance(minute);
  await restore();

  await site.job("payments.compare", {});
  // The next runs find the rest.
  await site.settleDown();
  for (const { id } of lost) expect(await cara.payment(id)).toMatchObject({ status: "paid" });
  expect(await site.bank.payments()).toHaveLength(110);
  expect(site.failures).toEqual([]);
});

it("ends a comparison although many payments that the bank lists never arrive", async () => {
  const site = await openSite();
  const cara = browserOf(site, "cara");
  await site.advance(minute);
  for (let gift = 0; gift < 12; gift += 1) {
    const { url } = await cara.start({ title: `Gift ${gift}`, amount: 700 });
    await site.bank.pay(cara.checkoutIn(await cara.agree(url)) ?? "", { days: 3, bounces: true });
  }
  const { id, url } = await cara.start({ title: "Concert", amount: 1800 });
  const restore = await site.backUp();
  await cara.payAt(url);
  site.sleepUntil(site.now() + 60 * minute);
  await restore();
  expect(await cara.payment(id)).toMatchObject({ status: "unpaid" });
  await site.job("payments.compare", {});
  await site.settleDown();
  expect(await cara.payment(id)).toMatchObject({ status: "paid", amount: money(1800) });
  expect(await site.bank.payments()).toMatchObject([{ minorUnits: 1800 }]);
  expect(site.failures).toEqual([]);
});

/** Anna starts paying every month after the backup, for a plan that named nobody. */
async function openLostPlan() {
  const site = await openSite();
  const stay = await createRecord(site, "stays", { name: "Loft" });
  const { id, url } = await business(site).start({
    title: "Monthly",
    for: { stays: stay },
    every: "month",
  });
  const restore = await site.backUp();
  await browserOf(site, null, "guest-1").payAt(url, { answers: { email: "anna@home.example" } });
  site.emails.length = 0;
  return { site, restore, id };
}

it("finds in the history of the bank who bought a plan after the backup", async () => {
  const { site, restore, id } = await openLostPlan();
  await restore();
  await site.advance(day);
  expect(await site.staff("money.payment", { id })).toMatchObject({
    standing: "paid",
    buyer: { email: "anna@home.example" },
  });
  expect(await site.staff("money.alerts", {})).toEqual([]);
  // She typed the address, and it can be somebody else's. So signing in with it gives nobody the plan.
  await site.during(
    tell(accounts, "moved", { guest: null, account: "anna", email: "anna@home.example" }),
  );
  expect(await browserOf(site, "anna").plans()).toEqual([]);
  await site.advance(31 * day);
  expect(site.emails).toEqual([]);
  expect(await site.bank.payments()).toHaveLength(1);
});

it("ends a plan of which nobody knows the buyer, and tells staff where to look", async () => {
  const { site, restore } = await openLostPlan();
  await site.rows("UPDATE pretend_bank SET value = json_set(value, '$.email', NULL)");
  await restore();
  await site.advance(day);
  await site.advance(40 * day);
  const paid = await site.bank.payments();
  expect(paid).toHaveLength(1);
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { title: "Monthly", words: expect.stringContaining(paid[0]?.reference ?? "") },
  ]);
  const ended = await site.staff("money.memberships", { search: "", show: "over", cursor: null });
  expect(ended.items).toMatchObject([{ title: "Monthly", state: "over" }]);
});

it("preserves the unused monthly credit quoted for an annual upgrade after a restore", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.advance(10 * day);
  const upgrade = await asha.start({ ...club, every: "year", amount: 12_000 });
  const restore = await site.backUp();
  const page = await asha.get(upgrade.url);
  await site.advance(45 * minute);
  const checkout = asha.checkoutIn(await asha.press(upgrade.url, page));
  if (!checkout) throw new Error("Missing upgrade checkout");
  await site.bank.pay(checkout);
  expect(await site.bank.payments()).toMatchObject([{ minorUnits: 1200 }, { minorUnits: 11_188 }]);
  await restore();
  await site.advance(2 * day);
  expect(await site.staff("money.alerts", {})).toEqual([]);
  expect(await site.staff("money.payment", { id: upgrade.id })).toMatchObject({
    standing: "paid",
    amount: money(11_188),
    credit: money(812),
  });
  expect(await asha.plans()).toMatchObject([
    { every: "year", renewal: "held", paidUntil: { $date: "2028-03-20T09:00:00.000Z" } },
  ]);
});

it("leaves an upgrade unresolved when the original quote time was lost", async () => {
  const site = await openSite({
    bankIs: (provider) => ({
      open: (checkout) => provider.open(Struct.omit(checkout, ["quotedAt"])),
    }),
  });
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.advance(10 * day);
  const upgrade = await asha.start({ ...club, every: "year", amount: 12_000 });
  const restore = await site.backUp();
  await asha.agree(upgrade.url);
  await site.advance(45 * minute);
  await asha.payAt(upgrade.url);
  await restore();
  await site.advance(2 * day);
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { payment: upgrade.id, words: expect.stringContaining("£111.89") },
  ]);
  expect(await asha.plans()).toMatchObject([{ every: "month", renewal: "held" }]);
  expect(await site.staff("money.payment", { id: upgrade.id })).toMatchObject({ link: null });
  expect(asha.checkoutIn(await asha.agree(upgrade.url))).toBeNull();
  expect(await site.bank.refunds()).toEqual([]);
});

it("clears a recovered sale refunded behind ten older unresolved disputes", async () => {
  const site = await openSite({
    definition: { ...definition, payments: { currencies: { GBP: "pretend" } } },
  });
  const asha = browserOf(site, "asha");
  const alerts = () => site.staff("money.alerts", {});
  const restore = await site.backUp();
  for (let n = 0; n < 10; n++) await asha.buy({ title: `Gift ${n}`, amount: 1200 });
  await site.advance(minute);
  await restore();
  await site.hourly();
  for (const { reference } of await site.bank.payments())
    expect(await site.bank.takeBack(reference, "dispute", 1200)).toBe(true);
  await site.hourly();
  const disputes = (await alerts()).map(({ about }) => about).toSorted();
  expect(disputes).toHaveLength(10);

  await site.advance(minute);
  const again = await site.backUp();
  await asha.buy({ title: "Another gift", amount: 1400 });
  const paid = (await site.bank.payments()).find(({ minorUnits }) => minorUnits === 1400);
  assert.isDefined(paid);
  await site.advance(minute);
  await again();
  await site.hourly();
  expect(await alerts()).toHaveLength(11);
  expect(await site.bank.takeBack(paid.reference, "refund", 1400)).toBe(true);
  await site.advance(3 * day);
  await site.hourly();
  expect((await alerts()).map(({ about }) => about).toSorted()).toEqual(disputes);
});

it.each(["history", "queued check"])(
  "keeps an unknown payment open when another merchant reports a refund via %s",
  async (check) => {
    let bank: Partial<PaymentProvider> = {};
    const site = await openSite({
      definition: { ...definition, payments: { currencies: { GBP: "pretend" } } },
      bankIs: () => bank,
    });
    const restore = await site.backUp();
    await browserOf(site, "asha").buy({ title: "A lesson", amount: 1200 });
    const [checkout] = await site.bank.checkouts();
    const [paid] = await site.bank.payments();
    assert.isDefined(checkout);
    assert.isDefined(paid);
    await restore();
    await site.hourly();
    const alerts = () => site.staff("money.alerts", {});
    const [open] = await alerts();
    assert.isDefined(open);
    expect(open.words).toContain("£12.00");

    site.useAccount("second");
    const amount = { minorUnits: 1200, currency: "GBP" };
    bank = {
      history: () => Effect.succeed({ paid: [], takenBack: [paid.reference] }),
      takenBack: () =>
        Effect.succeed([
          { id: "other", why: "refund", amount, at: new Date(site.now()), decided: null },
        ]),
    };
    const compare = () =>
      check === "history"
        ? site.hourly()
        : site.job("payments.compare_taken_back", { id: checkout.id });
    await compare();
    expect(await alerts()).toEqual([open]);

    site.useAccount("first");
    bank = {};
    await site.bank.takeBack(paid.reference, "refund", 1200);
    await compare();
    expect(await alerts()).toEqual([]);
  },
);
