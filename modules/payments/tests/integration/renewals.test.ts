import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import {
  ProviderUnclear,
  type ChargeStanding,
  type Checkout,
  type SavedMethod,
} from "../../src/provider/index.ts";
import { browserOf, listOf, notify } from "../people.ts";
import { day, definition, money, openSite } from "../site.ts";
import {
  askedEarly,
  booksAgree,
  club,
  silver,
  warnsFirst,
  at,
  eventsOf,
  charged,
  linkIn,
} from "../subscriptions.ts";

it("renews every month until the buyer stops it, and tells about each payment", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  expect(await site.has("asha", "videos")).toBe(true);
  const [plan] = await asha.plans();
  expect(plan).toMatchObject({
    title: "The club",
    amount: money(1200),
    paidUntil: { $date: "2027-04-10T08:00:00.000Z" },
    renewal: "automatic",
    lastPaymentFailed: false,
  });

  await site.advanceTo(at("2027-05-11T09:00"));
  expect(await charged(site)).toEqual([1200, 1200, 1200]);
  expect(eventsOf(site).toSorted()).toEqual([
    "access.started",
    "payment.paid",
    "payment.paid",
    "payment.paid",
    "subscription.renewed",
    "subscription.renewed",
  ]);
  const paid = site.events.filter(({ name }) => name === "payment.paid");
  const renewed = site.events.filter(({ name }) => name === "subscription.renewed");
  expect(paid).toMatchObject([
    { event: { payment: { renewal: false, source: "site" } } },
    { event: { payment: { renewal: true }, created: {} } },
    { event: { payment: { renewal: true }, created: {} } },
  ]);
  expect(renewed.map(({ event }) => event["payment"])).toEqual(
    paid.slice(1).map(({ event }) => event["payment"]),
  );
  expect(renewed).toMatchObject([
    { event: { subscription: { id: plan?.id, paidUntil: { $date: "2027-05-10T08:00:00.000Z" } } } },
    { event: { subscription: { id: plan?.id, paidUntil: { $date: "2027-06-10T08:00:00.000Z" } } } },
  ]);
  expect(site.emails).toHaveLength(3);

  const manage = plan?.manageUrl ?? "";
  expect((await asha.get(manage)).text).toContain("£12.00 will be charged on 10 June 2027");
  await asha.send(manage, [["do", "stop"]]);
  expect(await asha.plans()).toMatchObject([{ renewal: "off" }]);
  await site.advanceTo(at("2027-06-09T09:00"));
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advanceTo(at("2027-06-11T09:00"));
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await asha.plans()).toEqual([]);
  expect(await charged(site)).toHaveLength(3);
  expect(eventsOf(site).slice(6).toSorted()).toEqual([
    "access.ended",
    "subscription.cancelled",
    "subscription.ended",
  ]);
  await booksAgree(site);
});

it("writes a month before a further year and a week before a free time ends, with the way to stop it", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const ben = browserOf(site, "ben");
  await asha.buy({ ...club, every: "year", amount: 12_000 });
  await ben.buy({ ...silver, first: money(0) });
  const warnings = () =>
    site.emails
      .filter(({ subject }) => subject.startsWith("Coming up"))
      .map(({ to, text }) => ({ to, text }));

  await site.advance(26 * day);
  const [plan] = await ben.plans();
  expect(warnings()).toMatchObject([
    { to: "ben@home.example", text: expect.stringContaining(plan?.manageUrl ?? "") },
  ]);
  expect(await charged(site)).toEqual([12_000]);
  // The months that follow cost what the last one did, so nobody needs to hear of them.
  await site.advance(300 * day);
  expect(warnings()).toHaveLength(1);
  await site.advance(15 * day);
  expect(warnings().map(({ to }) => to)).toEqual(["ben@home.example", "asha@home.example"]);
  await site.advance(365 * day);
  expect(warnings()).toHaveLength(3);
  expect(site.failures).toEqual([]);
});

it("writes two months before a further year to a buyer in France", async () => {
  const site = await openSite();
  const place = {
    line1: "4 rue des Tisserands",
    line2: "",
    city: "Lyon",
    region: "",
    postcode: "69001",
    country: "FR",
  };
  const claire = browserOf(site, "claire");
  await claire.buy({ ...club, every: "year", buyer: { name: "Claire", email: null, place } });
  const before = site.emails.length;
  await site.advance(300 * day);
  expect(site.emails).toHaveLength(before);
  await site.advance(8 * day);
  expect(site.emails.at(-1)?.subject).toContain("Coming up");
});

it("asks the bank to allow the usual price when the first one is lower", async () => {
  const asked: Checkout[] = [];
  const open = (checkout: Checkout) => {
    asked.push(checkout);
    return Effect.fail(new ProviderUnclear({ message: "Try later.", keyRefused: false }));
  };
  const site = await openSite({ bankIs: { open } });
  const asha = browserOf(site, "asha");
  await asha.agree((await asha.start({ ...club, first: money(100) })).url);
  expect(asked).toMatchObject([
    {
      amount: { minorUnits: 100 },
      agreement: { amount: { minorUnits: 1200 }, most: { minorUnits: 1200 } },
    },
  ]);
});

it("gives a free month once, also to somebody who stops and starts again", async () => {
  const site = await openSite();
  const trial = { ...club, first: money(0) };
  const asha = browserOf(site, "asha");
  await asha.buy(trial);
  expect(await site.has("asha", "videos")).toBe(true);
  expect(await charged(site)).toEqual([]);
  await asha.send((await asha.plans())[0]?.manageUrl ?? "", [["do", "stop"]]);
  const { url } = await asha.start(trial);
  expect((await asha.get(url)).text).toContain("To pay on 10 April 2027 £12.00");
  await asha.payAt(url);
  await site.advanceTo(at("2027-04-11T09:00"));
  expect(await charged(site)).toEqual([1200]);
  await booksAgree(site);
});

it("emails one link after a free month if the provider can't keep a card for nothing", async () => {
  const site = await openSite({ bankIs: warnsFirst });
  const asha = browserOf(site, "asha");
  const { url } = await asha.start({ ...club, first: money(0) });
  expect((await asha.get(url)).text).toContain(
    "Nothing is charged today. It's free until 10 April 2027.",
  );
  expect((await asha.get(url)).text).toContain("nothing is charged without you");
  await asha.payAt(url);
  await site.advanceTo(at("2027-04-08T09:00"));
  expect(site.emails.at(-1)?.subject).toBe("Time to pay: The club");
  expect(await asha.plans()).toMatchObject([{ renewal: "by_link" }]);
  await asha.payAt(linkIn(site));
  expect(await asha.plans()).toMatchObject([{ renewal: "automatic" }]);
  await booksAgree(site);
});

it("tries a card that failed three more times, and ends a week after the paid time", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({
    title: "A locker",
    every: "month",
    amount: 500,
    creates: { lockers: [{ number: 4 }] },
    opens: { videos: "all" },
  });
  await site.bank.feel({ charges: "declined" });
  await site.advanceTo(at("2027-04-11T09:00"));
  expect(await asha.plans()).toMatchObject([{ lastPaymentFailed: true }]);
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advanceTo(at("2027-04-16T10:00"));
  expect(await site.bank.charges()).toHaveLength(4);
  expect(await listOf(site, "lockers")).toHaveLength(1);
  await site.advanceTo(at("2027-04-17T10:00"));
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await listOf(site, "lockers")).toEqual([]);
  expect(eventsOf(site).filter((name) => name.startsWith("subscription"))).toEqual([
    "subscription.payment_failed",
    "subscription.ended",
  ]);
  expect(site.events.find(({ name }) => name === "subscription.ended")?.event).toMatchObject({
    removed: { lockers: [{ number: 4 }] },
  });
  expect(site.emails.at(-1)?.subject).toBe('"A locker" has ended');
  await site.advance(40 * day);
  expect(await charged(site)).toEqual([500]);
  await booksAgree(site);
});

it("counts a declined renewal once when the bank sends its notice about it too", async () => {
  const site = await openSite();
  await browserOf(site, "asha").buy(club);
  await site.bank.feel({ charges: "declined" });
  for (const date of ["10", "11", "13", "15"]) {
    await site.advanceTo(at(`2027-04-${date}T09:00`));
    for (const { id } of await site.bank.charges()) expect(await notify(site, { id })).toBe(200);
    await site.settleDown();
  }
  expect(await site.bank.charges()).toHaveLength(4);
  const failed = site.emails.filter(({ subject }) =>
    subject.startsWith("Your payment didn't work"),
  );
  expect(failed).toHaveLength(4);
  await site.advanceTo(at("2027-04-16T09:00"));
  expect(await site.has("asha", "videos")).toBe(true);
  await booksAgree(site);
});

it("counts a charge once that the bank tries again by itself", async () => {
  let standing: ChargeStanding | null = null;
  // Razorpay tries up to three more times under the same name.
  const site = await openSite({
    bankIs: (real) => ({
      lookCharge: (charge) => (standing ? Effect.succeed(standing) : real.lookCharge(charge)),
    }),
  });
  await site.bank.feel({ charges: "declined" });
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.advanceTo(at("2027-04-10T09:00"));
  const [charge] = await site.bank.charges();
  assert.isDefined(charge);
  const hears = async (next: ChargeStanding) => {
    standing = next;
    expect(await notify(site, { id: charge.id })).toBe(200);
    await site.settleDown();
  };
  await hears({ state: "processing" });
  await hears({ state: "failed", reason: { because: "declined", said: null } });
  const failed = site.emails.filter(({ subject }) =>
    subject.startsWith("Your payment didn't work"),
  );
  expect(failed).toHaveLength(1);
  // Pakshi's own next try is still a day after the first failure.
  await site.advanceTo(at("2027-04-11T07:00"));
  expect(await site.bank.charges()).toEqual([charge]);
});

it("leaves a charge alone when an old notice about the one before it arrives", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.bank.feel({ charges: "declined" });
  await site.advanceTo(at("2027-04-10T09:00"));
  const [first] = await site.bank.charges();
  await site.bank.feel({ charges: "paid", chargeDays: 9 });
  await site.advanceTo(at("2027-04-11T09:00"));
  await notify(site, { id: first?.id ?? "" });
  // The bank answers after the week in which an unpaid plan goes on.
  await site.advanceTo(at("2027-04-18T09:00"));
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advanceTo(at("2027-04-21T09:00"));
  expect(await asha.plans()).toMatchObject([{ paidUntil: { $date: "2027-05-10T08:00:00.000Z" } }]);
  await booksAgree(site);
});

it("lets the buyer pay with another card after a failure, and renews with that one", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.bank.feel({ charges: "declined" });
  await site.advanceTo(at("2027-04-12T09:00"));
  const email = site.emails.at(-1)?.text ?? "";
  const link = /https:\S+\/pakshi\/pay\/\w+/u.exec(email)?.[0] ?? "";
  await site.bank.feel({ charges: "paid" });
  await asha.payAt(link);
  const [, replacement] = await site.bank.checkouts();
  assert.isDefined(replacement);
  // The renewal date stays, whichever day it was paid on.
  expect(await asha.plans()).toMatchObject([
    { paidUntil: { $date: "2027-05-10T08:00:00.000Z" }, lastPaymentFailed: false },
  ]);
  await site.advanceTo(at("2027-05-11T09:00"));
  expect(await charged(site)).toEqual([1200, 1200, 1200]);
  const successful = (await site.bank.charges()).filter(({ outcome }) => outcome === "paid");
  expect(successful).toMatchObject([
    { method: `card-of-${replacement.id}`, madeAt: at("2027-05-10T08:00") },
  ]);
  await booksAgree(site);
});

it("emails a link for each renewal if the bank wants the buyer every time", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({ ...club, currency: "MUR", amount: 50_000 });
  expect(await asha.plans()).toMatchObject([{ renewal: "by_link" }]);
  await site.advanceTo(at("2027-04-07T10:00"));
  expect(site.emails.at(-1)?.subject).toBe("Time to pay: The club");
  const link = /https:\S+\/pakshi\/pay\/\w+/u.exec(site.emails.at(-1)?.text ?? "")?.[0] ?? "";
  await asha.payAt(link);
  expect(await asha.plans()).toMatchObject([{ paidUntil: { $date: "2027-05-10T08:00:00.000Z" } }]);
  await site.advanceTo(at("2027-05-18T09:00"));
  // Three days before, on the day, and then it is over.
  expect(site.emails.slice(-3).map(({ subject }) => subject)).toEqual([
    "Time to pay: The club",
    "Time to pay: The club",
    '"The club" has ended',
  ]);
  expect(await charged(site)).toHaveLength(2);
  await booksAgree(site);
});

it("asks the buyer when the bank ends the agreement, and keeps access while a charge is on its way", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.bank.feel({ chargeDays: 9 });
  await site.advanceTo(at("2027-04-18T12:00"));
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advanceTo(at("2027-04-20T09:00"));
  expect(await charged(site)).toEqual([1200, 1200]);

  await site.bank.feel({ chargeDays: 0, charges: "revoked" });
  await site.advanceTo(at("2027-05-10T12:00"));
  expect(await asha.plans()).toMatchObject([{ renewal: "by_link", lastPaymentFailed: true }]);
  await site.advanceTo(at("2027-05-16T12:00"));
  expect(await site.bank.charges()).toHaveLength(2);
  await site.advanceTo(at("2027-05-18T12:00"));
  expect(await site.has("asha", "videos")).toBe(false);
  await booksAgree(site);
});

it("saves another card without a charge, uses it, and has the old one forgotten", async () => {
  const forgotten: string[] = [];
  const forget = ({ reference }: SavedMethod) => Effect.sync(() => void forgotten.push(reference));
  const site = await openSite({ bankIs: { forget } });
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  const manage = (await asha.plans())[0]?.manageUrl ?? "";
  const checkout = asha.checkoutIn(await asha.send(manage, [["do", "card"]])) ?? "";
  await site.bank.pay(checkout);
  const back = await asha.get(`${new URL(manage).pathname}/back`);
  expect(back.location).toContain("done=cardSaved");
  await site.advanceTo(at("2027-04-11T09:00"));
  expect(await site.bank.charges()).toMatchObject([{ method: `card-of-${checkout}` }]);
  expect(await charged(site)).toEqual([1200, 1200]);
  const [first] = await site.bank.checkouts();
  expect(forgotten).toEqual([`card-of-${first?.id}`]);
});

it("waits for the money of a buyer who paid by link in the last days", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({ ...club, currency: "MUR", amount: 50_000 });
  await site.advanceTo(at("2027-04-15T09:00"));
  const link = /https:\S+\/pakshi\/pay\/\w+/u.exec(site.emails.at(-1)?.text ?? "")?.[0] ?? "";
  await asha.payAt(link, { days: 4 });
  await site.advanceTo(at("2027-04-18T09:00"));
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advanceTo(at("2027-04-20T09:00"));
  expect(await asha.plans()).toMatchObject([{ paidUntil: { $date: "2027-05-10T08:00:00.000Z" } }]);
  await booksAgree(site);
});

it("sends no link for a month whose debit is on its way when the buyer asks to pay another way", async () => {
  const { site, asha } = await askedEarly(silver, 3);
  const [plan] = await asha.plans();
  site.emails.length = 0;
  await asha.send(plan?.manageUrl ?? "", [["do", "card"]]);
  await site.settleDown();
  await site.advanceTo(at("2027-04-13T08:00"));
  expect(site.emails.map(({ subject }) => subject)).toEqual(["Your receipt: Silver"]);
  expect(await charged(site)).toEqual([1200, 1200]);
  await site.advanceTo(at("2027-05-07T08:00"));
  expect(site.emails.at(-1)?.subject).toBe("Time to pay: Silver");
});

it("charges alone again after the buyer approved one payment", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.bank.feel({ charges: "wants_buyer" });
  await site.advanceTo(at("2027-04-11T09:00"));
  expect(await asha.plans()).toMatchObject([{ renewal: "by_link", lastPaymentFailed: false }]);
  const link = /https:\S+\/pakshi\/pay\/\w+/u.exec(site.emails.at(-1)?.text ?? "")?.[0] ?? "";
  await asha.payAt(link);
  await site.bank.feel({ charges: "paid" });
  await site.advanceTo(at("2027-05-11T09:00"));
  expect(await asha.plans()).toMatchObject([{ renewal: "automatic" }]);
  expect(await charged(site)).toEqual([1200, 1200, 1200]);
  await booksAgree(site);
});

it("charges nothing to a card that another merchant account keeps", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  site.useAccount("second");
  await site.advance(day);
  expect(await asha.plans()).toMatchObject([{ renewal: "by_link" }]);
  await site.advanceTo(at("2027-04-08T09:00"));
  expect(site.emails.at(-1)?.subject).toBe("Time to pay: The club");
  expect(await site.bank.charges()).toEqual([]);
});

it("waits for the bank's answer before it ends a plan", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.bank.feel({ charges: "declined" });
  await site.advanceTo(at("2027-04-14T09:00"));
  await site.bank.feel({ charges: "paid", chargeDays: 4 });
  await site.advanceTo(at("2027-04-18T09:00"));
  expect(await asha.plans()).toHaveLength(1);
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advanceTo(at("2027-04-20T09:00"));
  expect(await asha.plans()).toMatchObject([
    { lastPaymentFailed: false, paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
  await booksAgree(site);
});

it("charges for one month after Pakshi was away for three", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  site.sleepUntil(at("2027-07-01T09:00"));
  await site.advance(day);
  expect(await charged(site)).toEqual([1200, 1200]);
  const [plan] = await asha.plans();
  expect(plan?.paidUntil.$date).toContain("2027-08-01T");
  await booksAgree(site);
});

it("charges on time after the site moved to another merchant account", async () => {
  const site = await openSite();
  await site.hourly();
  site.useAccount("second");
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.advanceTo(at("2027-04-11T09:00"));
  expect(await charged(site)).toEqual([1200, 1200]);
  expect(await asha.plans()).toMatchObject([{ paidUntil: { $date: "2027-05-10T08:00:00.000Z" } }]);
  await booksAgree(site);
});

async function switchToLinks() {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.release({ ...definition, payments: { currencies: { GBP: "by_link" } } });
  site.retireProvider("pretend");
  await site.advance(day);
  await site.advanceTo(at("2027-04-08T09:00"));
  return { site, asha };
}

it("sends a renewal link after the school retires its automatic provider", async () => {
  const { site, asha } = await switchToLinks();
  expect(await asha.plans()).toMatchObject([{ renewal: "by_link" }]);
  expect(linkIn(site)).not.toBe("");
  const restore = await site.backUp();
  await restore();
  await site.advanceTo(at("2027-04-20T09:00"));
  expect(await asha.plans()).toEqual([]);
  expect(await site.bank.charges()).toEqual([]);
});

it("keeps renewing by link after restoring a payment made with the new provider", async () => {
  const { site, asha } = await switchToLinks();
  await asha.payAt(linkIn(site));
  const restore = await site.backUp();

  await restore();
  const [plan] = await asha.plans();
  if (!plan) throw new Error("Missing April membership");
  expect(plan).toMatchObject({
    renewal: "by_link",
    paidUntil: { $date: "2027-05-10T08:00:00.000Z" },
  });
  const list = { search: "", cursor: null };
  expect(await site.staff("money.memberships", { ...list, show: "running" })).toMatchObject({
    items: [{ id: plan.id, state: "active" }],
  });
  expect(await site.staff("money.memberships", { ...list, show: "stopped" })).toMatchObject({
    items: [],
  });
  expect(await site.staff("money.membership", { id: plan.id })).toMatchObject({
    state: "active",
    next: { what: "remind" },
    card: null,
  });
  await site.advanceTo(at("2027-05-08T09:00"));
  await asha.payAt(linkIn(site));
  expect(await asha.plans()).toMatchObject([
    { renewal: "by_link", paidUntil: { $date: "2027-06-10T08:00:00.000Z" } },
  ]);
  expect(await charged(site)).toEqual([1200, 1200, 1200]);
  expect(await site.bank.charges()).toEqual([]);
});

it("requests cancellation for both unused mandates even when the bank needs another day", async () => {
  const pending = new Set<string>();
  const cancelled = new Set<string>();
  let confirmed = false;
  const forget = Effect.fnUntraced(function* ({ reference }: SavedMethod) {
    if (!confirmed) {
      pending.add(reference);
      return yield* new ProviderUnclear({ message: "Cancellation pending", keyRefused: false });
    }
    pending.delete(reference);
    cancelled.add(reference);
  });
  const site = await openSite({ bankIs: { forget } });
  for (const buyer of [browserOf(site, "asha"), browserOf(site, "ben")]) {
    await buyer.buy(club);
    const [plan] = await buyer.plans();
    await buyer.send(plan?.manageUrl ?? "", [["do", "stop"]]);
  }
  await site.advance(32 * day);
  expect(pending.size).toBe(2);
  confirmed = true;
  await site.advance(day);
  expect(pending.size).toBe(0);
  expect(cancelled.size).toBe(2);
});
