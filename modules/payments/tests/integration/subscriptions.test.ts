import { deleteEntry, publish, saveDraft } from "@repo/data";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import {
  ProviderUnclear,
  type ChargeStanding,
  type Checkout,
  type SavedMethod,
} from "../../src/provider/index.ts";
import { browserOf, checkBooks, createRecord, listOf, notify, sorted } from "../people.ts";
import { day, definition, minute, money, openSite, type TestSite } from "../site.ts";

/** Both books say the same, only so many refunds were made, and staff have nothing to look at. */
const booksAgree = async (site: TestSite, refunds = 0) => {
  const { bank, ours } = await checkBooks(site);
  expect(ours).toEqual(bank);
  expect(await site.bank.refunds()).toHaveLength(refunds);
  expect(await site.staff("money.alerts", {})).toEqual([]);
  expect(site.failures).toEqual([]);
};
const club = { title: "The club", every: "month", opens: { videos: "all" }, amount: 1200 } as const;
const silver = { ...club, title: "Silver" } as const;
const gold = {
  title: "Gold",
  every: "month",
  opens: { videos: "all", workshops: "all" },
  amount: 3000,
} as const;
/** Banks in India warn the buyer, so Pakshi asks for the money a day and a half ahead. */
const warnsFirst = {
  renewals: { kind: "automatic", most: null, savesForNothing: false, takesHours: () => 37 },
} as const;

const at = (text: string) => Date.parse(`${text}Z`);
const eventsOf = (site: TestSite) => site.events.map(({ name }) => name);
const charged = async (site: TestSite) =>
  (await site.bank.payments()).map(({ minorUnits }) => minorUnits).filter(Boolean);

/** The link to pay in the last email. */
const linkIn = (site: TestSite) =>
  /https:\S+\/pakshi\/pay\/\w+/u.exec(site.emails.at(-1)?.text ?? "")?.[0] ?? "";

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
  ]);
  expect(site.events.at(-1)?.event).toMatchObject({ payment: { renewal: true }, created: {} });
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
  expect(eventsOf(site).slice(4).toSorted()).toEqual([
    "access.ended",
    "subscription.cancelled",
    "subscription.ended",
  ]);
  await booksAgree(site);
});

it("goes on when the buyer changes their mind before the end", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  const manage = (await asha.plans())[0]?.manageUrl ?? "";
  await asha.send(manage, [["do", "stop"]]);
  await site.advance(5 * day);
  await asha.send(manage, [["do", "keep"]]);
  await site.advanceTo(at("2027-04-11T09:00"));
  expect(await charged(site)).toEqual([1200, 1200]);
  expect(await site.has("asha", "videos")).toBe(true);
  await booksAgree(site);
});

it("charges another first price once, and takes no fee for joining off a bigger plan", async () => {
  const site = await openSite();
  const joins = { ...silver, first: money(4200) };
  const [asha, ravi] = [browserOf(site, "asha"), browserOf(site, "ravi")];
  const page = await asha.get((await asha.start(joins)).url);
  expect(page.text).toContain("To pay now £42.00");
  expect(page.text).toContain("Then £12.00 a month, from 10 April 2027 on");
  await asha.buy(joins, { days: 2, bounces: true });
  await site.advance(3 * day);
  await asha.buy(joins);
  await ravi.buy(joins);
  await site.advance(15 * day);
  // Half of the month is left: 1500 less 600, and none of the 3000 for joining.
  const upgrade = await ravi.payment(await ravi.buy({ ...gold, first: money(100) }));
  expect(upgrade?.amount.$money[0]).toBeGreaterThan(850);
  expect(upgrade?.amount.$money[0]).toBeLessThan(950);
  await site.advanceTo(at("2027-04-14T09:00"));
  expect(sorted(await charged(site)).filter((minorUnits) => minorUnits > 1000)).toEqual([
    1200, 3000, 4200, 4200,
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

it("emails a link after a free month if the provider can't keep a card for nothing", async () => {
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
  let standing: ChargeStanding = { state: "failed", reason: { because: "declined", said: null } };
  // Razorpay tries up to three more times under the same name.
  const site = await openSite({ bankIs: { lookCharge: () => Effect.sync(() => standing) } });
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.advanceTo(at("2027-04-10T09:00"));
  const [{ id } = { id: "" }] = await site.rows(
    "SELECT id FROM payments_attempts WHERE kind = 'charge'",
  );
  const hears = async (next: ChargeStanding) => {
    standing = next;
    await notify(site, { id: String(id) });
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
  expect(await site.rows("SELECT id FROM payments_attempts WHERE kind = 'charge'")).toHaveLength(1);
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
  // The renewal date stays, whichever day it was paid on.
  expect(await asha.plans()).toMatchObject([
    { paidUntil: { $date: "2027-05-10T08:00:00.000Z" }, lastPaymentFailed: false },
  ]);
  await site.advanceTo(at("2027-05-11T09:00"));
  expect(await charged(site)).toEqual([1200, 1200, 1200]);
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

it("moves from Silver to Gold for the difference, and gives it all back to both cards", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const first = await asha.buy(silver);
  await site.advanceTo(at("2027-03-25T21:00"));
  const { id, url } = await asha.start(gold);
  const page = await asha.get(url);
  expect(page.text).toContain('This takes the place of "Silver", which stops now.');
  // Half of the month is left: 1500 less 600. The hour of summer time makes a penny.
  await asha.payAt(url);
  const upgrade = await asha.payment(id);
  const paid = upgrade?.amount.$money[0] ?? 0;
  expect(paid).toBeGreaterThan(895);
  expect(paid).toBeLessThan(905);
  expect(await asha.plans()).toMatchObject([
    { title: "Gold", paidUntil: { $date: "2027-04-10T08:00:00.000Z" } },
  ]);
  expect(await site.has("asha", "workshops")).toBe(true);
  expect(eventsOf(site)).not.toContain("subscription.ended");
  expect(eventsOf(site)).not.toContain("access.ended");
  await booksAgree(site);

  await site.call("payments.refund", {
    payment: id,
    record: null,
    amount: null,
    keep: null,
    once: null,
  });
  await site.settleDown();
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await asha.payment(id)).toMatchObject({ status: "refunded", refunded: money(paid) });
  const old = (await asha.payment(first))?.refunded?.$money[0] ?? 0;
  expect(old).toBeGreaterThan(595);
  expect(old).toBeLessThan(605);
  expect(sorted((await site.bank.refunds()).map(({ minorUnits }) => minorUnits))).toEqual(
    sorted([old, paid]),
  );
  await booksAgree(site, 2);
  await site.advance(60 * day);
  expect(await charged(site)).toHaveLength(2);
});

it("waits with a smaller plan, and pays for Gold once when somebody comes back to it", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(gold);
  const smaller = await asha.start(silver);
  expect((await asha.get(smaller.url)).text).toContain("Nothing is charged today.");
  await asha.payAt(smaller.url);
  expect(await asha.plans()).toMatchObject([
    { title: "Silver", paidUntil: { $date: "2027-04-10T08:00:00.000Z" } },
  ]);
  expect(await site.has("asha", "workshops")).toBe(true);
  await site.advance(3 * day);
  await asha.payAt((await asha.start(gold)).url);
  expect(await asha.plans()).toMatchObject([{ title: "Gold" }]);
  expect(await charged(site)).toEqual([3000]);

  await asha.payAt((await asha.start(silver)).url);
  await site.advanceTo(at("2027-04-10T09:00"));
  expect(await charged(site)).toEqual([3000, 1200]);
  expect(await site.has("asha", "workshops")).toBe(false);
  expect(await site.has("asha", "videos")).toBe(true);
  expect(eventsOf(site).filter((name) => name.startsWith("subscription"))).toEqual([]);
  await site.advanceTo(at("2027-05-11T09:00"));
  expect(await charged(site)).toEqual([3000, 1200, 1200]);
  await booksAgree(site);
});

it("ends both plans when the money for the time that runs now goes back", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const paid = await asha.buy(gold);
  await asha.payAt((await asha.start(silver)).url);
  await site.call("payments.refund", {
    payment: paid,
    record: null,
    amount: null,
    keep: null,
    once: null,
  });
  await site.settleDown();
  expect(await asha.plans()).toEqual([]);
  expect(await site.has("asha", "videos")).toBe(false);
  await site.advance(60 * day);
  expect(await charged(site)).toEqual([3000]);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 3000 }]);
  await booksAgree(site, 1);
});

it("keeps the old plan if the buyer leaves or the payment for the new one fails", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(silver);
  await site.advanceTo(at("2027-04-09T09:00"));
  const { url } = await asha.start(gold);
  await asha.payAt(url, { days: 3, bounces: true });
  // The old one doesn't renew while the money for the new one is on its way.
  await site.advanceTo(at("2027-04-11T09:00"));
  expect(await charged(site)).toEqual([1200]);
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advanceTo(at("2027-04-13T09:00"));
  expect(await charged(site)).toEqual([1200, 1200]);
  expect(await asha.plans()).toMatchObject([{ title: "Silver", renewal: "automatic" }]);
  await booksAgree(site);
});

it("asks what happens to a plan beside the new one", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({ ...club, title: "Mornings", opens: { videos: "mornings" } });
  const { url } = await asha.start({ ...club, title: "Evenings", opens: { videos: "evenings" } });
  const unanswered = await asha.agree(url);
  expect(unanswered.text).toContain("Choose one of the two.");
  await asha.payAt(url, { answers: { beside: "stop" } });
  expect(await asha.plans()).toMatchObject([
    { title: "Mornings", renewal: "off" },
    { title: "Evenings", renewal: "automatic" },
  ]);
  await site.advanceTo(at("2027-04-11T09:00"));
  expect(await charged(site)).toEqual([1200, 1200, 1200]);
  expect(await asha.plans()).toMatchObject([{ title: "Evenings" }]);
  await booksAgree(site);
});

it("offers to stop a plan for what somebody owns by now, and charges nothing", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(gold);
  await asha.buy({ title: "All videos", opens: { videos: "all" }, amount: 9000 });
  const { url } = await asha.start(club);
  const page = await asha.agree(url);
  expect(page.location).toContain("/thanks");
  expect(await asha.plans()).toMatchObject([{ title: "Gold", renewal: "off" }]);
  expect(await charged(site)).toEqual([3000, 9000]);
});

it("hands a record from one buyer to another at the end of what is paid", async () => {
  const site = await openSite();
  const locker = await createRecord(site, "lockers", { number: 7 });
  const rent = {
    title: "Locker 7",
    every: "month",
    for: { lockers: locker },
    amount: 500,
  } as const;
  await browserOf(site, null, "ann").buy({ ...rent, email: "ann@home.example" });
  const ben = browserOf(site, null, "ben");
  const { url } = await ben.start({ ...rent, email: "ben@home.example" });
  const page = await ben.get(url);
  expect(page.text).toContain("Nothing is charged today.");
  expect(page.text).not.toContain("ann@home.example");
  await ben.payAt(url);
  await site.advanceTo(at("2027-04-11T09:00"));
  const paid = await site.call("payments.list", { record: { lockers: locker } });
  expect(paid).toMatchObject([
    { buyer: { email: "ann@home.example" } },
    { buyer: { email: "ben@home.example" } },
  ]);
  expect(
    await site.call("payments.list", { record: { lockers: locker } }, { visitor: ben.visitor }),
  ).toMatchObject([{ buyer: { email: "ben@home.example" } }]);
  // The record was there before anybody paid for it.
  expect(await listOf(site, "lockers")).toHaveLength(1);
  await booksAgree(site);
});

it("stops a subscription with its record, and gives nothing back for a deletion", async () => {
  const site = await openSite();
  const locker = await createRecord(site, "lockers", { number: 7 });
  const ann = browserOf(site, null, "ann");
  await ann.buy({
    title: "Locker 7",
    every: "month",
    for: { lockers: locker },
    email: "ann@x.example",
  });
  await site.data("data.write", {
    changes: [{ change: "delete", collection: "lockers", id: locker, if: null }],
  });
  await site.settleDown();
  expect(await ann.plans()).toEqual([]);
  expect(eventsOf(site)).toEqual(["payment.paid", "subscription.ended"]);
  await site.advance(60 * day);
  expect(await charged(site)).toEqual([1000]);
  expect(await site.bank.refunds()).toEqual([]);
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

it("closes the bill of a plan that failed when another one takes its place", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(silver);
  await site.bank.feel({ charges: "declined" });
  await site.advanceTo(at("2027-04-11T09:00"));
  const link = /https:\S+\/pakshi\/pay\/\w+/u.exec(site.emails.at(-1)?.text ?? "")?.[0] ?? "";
  await asha.buy(gold);
  expect((await asha.get(link)).text).toContain("This payment was cancelled");
  // Silver had run out, so Gold is a whole new month.
  expect(await charged(site)).toEqual([1200, 3000]);
  await site.advance(8 * day);
  expect(await asha.plans()).toMatchObject([{ title: "Gold" }]);
  expect(await site.has("asha", "videos")).toBe(true);
  await booksAgree(site);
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

it("gives back the second of two changes that were paid in two tabs", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(silver);
  await site.advance(day);
  const tabs = [
    await asha.start(gold),
    await asha.start({ ...gold, every: "year", amount: 30_000 }),
  ];
  const checkouts = [];
  for (const { url } of tabs) checkouts.push(asha.checkoutIn(await asha.agree(url)) ?? "");
  for (const checkout of checkouts) await site.bank.pay(checkout);
  await site.advance(day);
  expect(await asha.plans()).toHaveLength(1);
  const [, monthly = 0, yearly = 0] = await charged(site);
  expect((await site.bank.refunds()).map(({ minorUnits }) => minorUnits)).toHaveLength(1);
  expect([monthly, yearly]).toContain((await site.bank.refunds())[0]?.minorUnits);
  expect(site.emails.at(-1)?.subject).toContain("Your money goes back");
  await booksAgree(site, 1);
});

it("starts one plan when somebody pays for a month and for a year in two tabs", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const tabs = [await asha.start(club), await asha.start({ ...club, every: "year", amount: 9000 })];
  const checkouts = [];
  for (const { url } of tabs) checkouts.push(asha.checkoutIn(await asha.agree(url)) ?? "");
  for (const checkout of checkouts) await site.bank.pay(checkout);
  await site.advance(day);
  expect(await asha.plans()).toHaveLength(1);
  expect(await site.bank.refunds()).toHaveLength(1);
  await booksAgree(site, 1);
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

it("gives back a change whose credit is gone by the time the money comes", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const month = await asha.buy(silver);
  await site.advance(day);
  const { url } = await asha.start(gold);
  const checkout = asha.checkoutIn(await asha.agree(url)) ?? "";
  await site.call("payments.refund", {
    payment: month,
    record: null,
    amount: null,
    keep: true,
    once: null,
  });
  await site.bank.pay(checkout);
  await site.advance(day);
  expect(await asha.plans()).toMatchObject([{ title: "Silver", renewal: "automatic" }]);
  expect(await site.bank.refunds()).toHaveLength(2);
  expect(await site.has("asha", "workshops")).toBe(false);
  await booksAgree(site, 2);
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

it("pays for days of a bigger plan with unused time that is worth more", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({ ...silver, every: "year", amount: 12_000 });
  const { id, url } = await asha.start(gold);
  const page = await asha.get(url);
  expect(page.text).toContain("Nothing is charged today.");
  await asha.payAt(url);
  expect(await asha.payment(id)).toMatchObject({ status: "paid", amount: money(0) });
  const paid = site.events.filter(({ name }) => name === "payment.paid");
  expect(paid.at(-1)?.event).toMatchObject({ payment: { id, amount: money(0) } });
  // A year of Silver is four months of Gold, counted in the 31 days of this one.
  expect(await asha.plans()).toMatchObject([{ title: "Gold", renewal: "automatic" }]);
  await site.advanceTo(at("2027-07-10T09:00"));
  expect(await charged(site)).toEqual([12_000]);
  await site.advanceTo(at("2027-07-14T09:00"));
  expect(await charged(site)).toEqual([12_000, 3000]);
  await booksAgree(site);
});

it("credits nothing while the bank still has the last payment", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(silver);
  await site.bank.feel({ chargeDays: 3 });
  await site.advanceTo(at("2027-04-11T09:00"));
  await site.bank.feel({ chargeDays: 0 });
  const { url } = await asha.start(gold);
  expect((await asha.get(url)).text).toContain("To pay on 10 May 2027");
  await asha.payAt(url);
  await site.advanceTo(at("2027-05-11T09:00"));
  expect(await charged(site)).toEqual([1200, 1200, 3000]);
  expect(await site.bank.refunds()).toEqual([]);
  expect(await asha.plans()).toMatchObject([{ title: "Gold" }]);
  await booksAgree(site);
});

it("starts the next plan at once when the renewal that it waited for fails", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(silver);
  await site.bank.feel({ charges: "declined", chargeDays: 3 });
  await site.advanceTo(at("2027-04-11T09:00"));
  await site.bank.feel({ charges: "paid", chargeDays: 0 });
  await asha.payAt((await asha.start(gold)).url);
  expect(await charged(site)).toEqual([1200]);
  await site.advanceTo(at("2027-04-14T09:00"));
  expect(await charged(site)).toEqual([1200, 3000]);
  expect(await asha.plans()).toMatchObject([{ title: "Gold", lastPaymentFailed: false }]);
  expect(await site.has("asha", "workshops")).toBe(true);
  await site.advance(10 * day);
  expect(await charged(site)).toEqual([1200, 3000]);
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

/** Workshops paid in rupees until 10 April, courses paid in pounds until 25 April, and then both. */
async function agreeToBoth(site: TestSite) {
  const asha = browserOf(site, "asha");
  const monthly = { every: "month" } as const;
  await asha.buy({ ...monthly, title: "Workshops", opens: { workshops: "all" }, currency: "INR" });
  await site.advanceTo(at("2027-03-25T09:00"));
  await asha.buy({ ...monthly, title: "Courses", opens: { courses: "all" }, amount: 600 });
  const opens = { workshops: "all", courses: "all" };
  const { url } = await asha.start({ ...monthly, title: "Both", opens, amount: 3000 });
  expect((await asha.get(url)).text).toContain("To pay on 10 April 2027");
  await asha.payAt(url);
  return asha;
}

it("takes the time that is left of a plan off the first charge of one that starts later", async () => {
  const site = await openSite();
  const asha = await agreeToBoth(site);
  await site.advanceTo(at("2027-04-11T09:00"));
  const [, , both = 0] = await charged(site);
  // The date of the courses stays, so these are 15 of 31 days of £30, less the same of £6.
  expect(both).toBeGreaterThan(1155);
  expect(both).toBeLessThan(1170);
  expect(await asha.plans()).toMatchObject([
    { title: "Both", paidUntil: { $date: "2027-04-25T08:00:00.000Z" } },
  ]);
  await booksAgree(site);
});

it("keeps older plans open until the next one starts, also if that is paid before", async () => {
  const site = await openSite({ bankIs: warnsFirst });
  const asha = await agreeToBoth(site);
  await site.advanceTo(at("2027-04-07T10:00"));
  const link = linkIn(site);
  expect((await asha.get(link)).text).toContain("To pay now");
  await asha.payAt(link);
  await site.advanceTo(at("2027-04-10T07:00"));
  expect(await site.has("asha", "workshops")).toBe(true);
  expect(await site.has("asha", "courses")).toBe(true);
  await site.advanceTo(at("2027-04-20T09:00"));
  expect(await site.has("asha", "workshops")).toBe(true);
  expect(await site.has("asha", "courses")).toBe(true);
  expect(await asha.plans()).toMatchObject([
    { title: "Both", paidUntil: { $date: "2027-04-25T08:00:00.000Z" } },
  ]);
  const [, , both = 0] = await charged(site);
  expect(both).toBeGreaterThan(1155);
  expect(both).toBeLessThan(1170);
  await booksAgree(site);
});

it("leaves the time that is left of a plan alone if the later one is never paid", async () => {
  const site = await openSite();
  const asha = await agreeToBoth(site);
  await site.bank.feel({ charges: "declined" });
  await site.advanceTo(at("2027-04-18T09:00"));
  expect(await site.has("asha", "workshops")).toBe(false);
  expect(await site.has("asha", "courses")).toBe(true);
  expect(await asha.plans()).toMatchObject([{ title: "Courses", renewal: "off" }]);
  await site.advanceTo(at("2027-04-26T09:00"));
  expect(await site.has("asha", "courses")).toBe(false);
  expect(await charged(site)).toEqual([1000, 600]);
  await booksAgree(site);
});

it("keeps the month whose money was on its way when the buyer stopped the plan", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.bank.feel({ chargeDays: 3 });
  await site.advanceTo(at("2027-04-11T09:00"));
  const [plan] = await asha.plans();
  await asha.send(plan?.manageUrl ?? "", [["do", "stop"]]);
  await site.settleDown();
  expect((await asha.get(plan?.manageUrl ?? "")).text).toContain("It ends on 10 May 2027.");
  expect(site.emails.at(-1)?.text).toContain("It lasts until 10 May 2027");
  await site.advanceTo(at("2027-04-20T09:00"));
  expect(await site.bank.refunds()).toEqual([]);
  expect(await site.has("asha", "videos")).toBe(true);
  expect(await asha.plans()).toMatchObject([
    { renewal: "off", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
  await site.advanceTo(at("2027-05-11T09:00"));
  expect(await asha.plans()).toEqual([]);
  expect(await charged(site)).toEqual([1200, 1200]);
  await booksAgree(site);
});

it("asks for the next payment again after somebody stopped a plan and kept it", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({ ...club, currency: "MUR", amount: 50_000 });
  await site.advanceTo(at("2027-04-08T09:00"));
  const link = /https:\S+\/pakshi\/pay\/\w+/u.exec(site.emails.at(-1)?.text ?? "")?.[0] ?? "";
  const manage = (await asha.plans())[0]?.manageUrl ?? "";
  await asha.send(manage, [["do", "stop"]]);
  expect((await asha.get(link)).text).toContain("This payment was cancelled");
  await asha.send(manage, [["do", "keep"]]);
  await site.advanceTo(at("2027-04-11T09:00"));
  await asha.payAt(link);
  expect(await asha.plans()).toMatchObject([{ paidUntil: { $date: "2027-05-10T08:00:00.000Z" } }]);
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

it("gives back a renewal that was asked for before the buyer stopped the plan", async () => {
  const site = await openSite({ bankIs: warnsFirst });
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.bank.feel({ chargeDays: 2 });
  await site.advanceTo(at("2027-04-09T02:00"));
  expect(await site.bank.charges()).toHaveLength(1);
  const [plan] = await asha.plans();
  await site.call("payments.cancel", { id: plan?.id ?? "" }, { visitor: asha.visitor });
  await site.advanceTo(at("2027-04-12T09:00"));
  expect(await asha.plans()).toEqual([]);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 1200 }]);
  await booksAgree(site, 1);
});

/** Pakshi has asked for the money of the next month, which begins on 10 April at 8:00. */
async function askedEarly(plan: typeof silver | typeof gold, chargeDays = 2) {
  const site = await openSite({ bankIs: warnsFirst });
  const asha = browserOf(site, "asha");
  await asha.buy(plan);
  await site.bank.feel({ chargeDays });
  await site.advanceTo(at("2027-04-09T02:00"));
  expect(await charged(site)).toEqual([plan.amount]);
  expect(await site.bank.charges()).toHaveLength(1);
  return { site, asha };
}

it("starts a bigger plan now although the renewal of the old one was asked for", async () => {
  const { site, asha } = await askedEarly(silver);
  const { url } = await asha.start(gold);
  const page = await asha.get(url);
  expect(page.text).toContain('This takes the place of "Silver", which stops now.');
  expect(page.text).toContain("from 10 April 2027 on");
  await asha.payAt(url);
  for (const time of ["2027-04-09T03:00", "2027-04-10T09:00", "2027-04-20T09:00"]) {
    await site.advanceTo(at(time));
    expect(await site.has("asha", "workshops")).toBe(true);
  }
  expect(await asha.plans()).toMatchObject([
    { title: "Gold", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
  // The month of Silver that never began.
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 1200 }]);
  await booksAgree(site, 1);
});

it("starts a smaller plan when the paid time ends although the renewal was asked for", async () => {
  const { site, asha } = await askedEarly(gold);
  const manage = (await asha.plans())[0]?.manageUrl ?? "";
  const { url } = await asha.start(silver);
  const page = await asha.get(url);
  expect(page.text).toContain("To pay on 10 April 2027");
  expect(page.text).toContain('This takes the place of "Gold", which stops on 10 April 2027.');
  await asha.payAt(url);
  expect((await asha.get(manage)).text).toContain("It ends on 10 April 2027.");
  await site.settleDown();
  // That bank keeps no card while there is nothing to pay, so the first payment has a link.
  await asha.payAt(linkIn(site));
  await site.advanceTo(at("2027-04-10T09:00"));
  expect(await site.has("asha", "workshops")).toBe(false);
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advanceTo(at("2027-04-20T09:00"));
  expect(await asha.plans()).toMatchObject([
    { title: "Silver", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
  expect(sorted(await charged(site))).toEqual([1200, 3000, 3000]);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 3000 }]);
  await booksAgree(site, 1);
});

it("keeps to the dates on the page when the next month begins before the buyer agrees", async () => {
  const { site, asha } = await askedEarly(gold);
  await site.advanceTo(at("2027-04-10T07:50"));
  const { url } = await asha.start(silver);
  const page = await asha.get(url);
  expect(page.text).toContain('"Gold", which stops on 10 April 2027.');
  site.sleepUntil(at("2027-04-10T08:05"));
  await asha.press(url, page);
  await site.settleDown();
  await asha.payAt(linkIn(site));
  await site.advanceTo(at("2027-04-20T09:00"));
  expect(sorted(await charged(site))).toEqual([1200, 3000, 3000]);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 3000 }]);
  expect(await site.has("asha", "workshops")).toBe(false);
  await booksAgree(site, 1);
});

it("gives back a change of plan if the old one was renewed while the buyer paid", async () => {
  const { site, asha } = await askedEarly(silver, 1);
  const { url } = await asha.start(gold);
  const checkout = asha.checkoutIn(await asha.agree(url)) ?? "";
  await site.advance(20 * minute);
  // The money for Silver arrives before that for Gold.
  site.sleepUntil(at("2027-04-09T19:05"));
  const [renewal] = await site.bank.charges();
  await notify(site, { id: renewal?.id ?? "" });
  await site.settleDown();
  await site.bank.pay(checkout);
  await site.advanceTo(at("2027-04-20T09:00"));
  expect(await asha.plans()).toMatchObject([
    { title: "Silver", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
  await booksAgree(site, (await charged(site)).length - 2);
});

it("counts money that is still on its way when the buyer stops a plan and then keeps it", async () => {
  const { site, asha } = await askedEarly(silver);
  const manage = (await asha.plans())[0]?.manageUrl ?? "";
  await asha.send(manage, [["do", "stop"]]);
  await site.advance(day / 2);
  await asha.send(manage, [["do", "keep"]]);
  await site.advanceTo(at("2027-04-20T09:00"));
  expect(await site.has("asha", "videos")).toBe(true);
  expect(await asha.plans()).toMatchObject([
    { renewal: "automatic", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
  expect(await charged(site)).toEqual([1200, 1200]);
  await booksAgree(site);
});

it("asks for the money again if it had gone back before the buyer kept the plan", async () => {
  const { site, asha } = await askedEarly(silver, 1);
  const manage = (await asha.plans())[0]?.manageUrl ?? "";
  await asha.send(manage, [["do", "stop"]]);
  await site.advanceTo(at("2027-04-10T02:00"));
  expect(await site.bank.refunds()).toHaveLength(1);
  await asha.send(manage, [["do", "keep"]]);
  await site.advanceTo(at("2027-04-20T09:00"));
  expect(await asha.plans()).toMatchObject([{ paidUntil: { $date: "2027-05-10T08:00:00.000Z" } }]);
  expect(await charged(site)).toEqual([1200, 1200, 1200]);
  await booksAgree(site, 1);
});

it("gives back a plan that was paid ahead when another one takes its place before it starts", async () => {
  const site = await openSite({ bankIs: warnsFirst });
  const asha = browserOf(site, "asha");
  await asha.buy(gold);
  await asha.payAt((await asha.start(silver)).url);
  await site.advanceTo(at("2027-04-07T10:00"));
  await asha.payAt(linkIn(site));
  expect(await charged(site)).toEqual([3000, 1200]);
  await asha.payAt((await asha.start(gold)).url);
  await site.advance(minute);
  expect(await asha.plans()).toMatchObject([{ title: "Gold" }]);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 1200 }]);
  await booksAgree(site, 1);
});

it("gives back the first payment of a plan that the buyer stops before it starts", async () => {
  const site = await openSite({ bankIs: warnsFirst });
  const asha = browserOf(site, "asha");
  await asha.buy(gold);
  await asha.payAt((await asha.start(silver)).url);
  await site.advanceTo(at("2027-04-07T10:00"));
  await asha.payAt(linkIn(site), { days: 2 });
  const manage = (await asha.plans())[0]?.manageUrl ?? "";
  await asha.send(manage, [["do", "stop"]]);
  await site.advanceTo(at("2027-04-12T09:00"));
  expect(await asha.plans()).toEqual([]);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 1200 }]);
  await booksAgree(site, 1);
});

it("makes no charge that the bank never heard of once the buyer has stopped the plan", async () => {
  const site = await openSite({ bankIs: warnsFirst });
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.bank.feel({ answers: false });
  await site.advanceTo(at("2027-04-08T20:00"));
  const [plan] = await asha.plans();
  await site.call("payments.cancel", { id: plan?.id ?? "" }, { visitor: asha.visitor });
  await site.bank.feel({ answers: true });
  await site.advanceTo(at("2027-04-12T09:00"));
  expect(await site.bank.charges()).toEqual([]);
  expect(await asha.plans()).toEqual([]);
  await booksAgree(site);
});

it("ends what somebody pays for a record that goes with an entry of the staff", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const workshop = { collection: "workshops", id: "pottery" };
  const languages = definition.languages;
  const { revision } = await site.during(
    saveDraft({
      ...workshop,
      language: null,
      values: { title: "Pottery" },
      seo: {},
      revision: null,
    }),
  );
  await site.during(publish({ ...workshop, languages, revision }));
  const guests = await createRecord(site, "guests", { workshopId: workshop.id });
  await asha.buy({ title: "Clay", every: "month", amount: 500, for: { guests } });
  const { id: tools } = await asha.start({
    title: "Tools",
    amount: 800,
    for: { guests },
    once: "tools",
  });

  const [entry] = await site.rows("SELECT revision FROM pakshi_entries");
  await site.during(deleteEntry({ ...workshop, revision: String(entry?.["revision"]) }));
  await site.settleDown();
  expect(await site.staff("money.payment", { id: tools })).toMatchObject({ standing: "cancelled" });
  expect(await asha.plans()).toEqual([]);
  await site.advance(40 * day);
  expect(await charged(site)).toEqual([500]);
  await booksAgree(site);
});

it("never deletes by its age what somebody pays for, and counts again once they stop", async () => {
  const retain = "3 months";
  const stays = {
    ...definition.collections["stays"],
    made: "records",
    fields: { name: { kind: "text" } },
    retain,
  } as const;
  const site = await openSite({
    definition: { ...definition, collections: { ...definition.collections, stays } },
  });
  const asha = browserOf(site, "asha");
  /** The latest first. */
  const names = async () => (await listOf(site, "stays")).map(({ name }) => name);
  const paid = await createRecord(site, "stays", { name: "Paid for" });
  const billed = await createRecord(site, "stays", { name: "With a bill" });
  const around = await createRecord(site, "stays", { name: "Around a meal" });
  const meal = await createRecord(site, "meals", { stayId: around });
  await createRecord(site, "stays", { name: "Free" });
  const monthly = { title: "A month", every: "month", amount: 1200 } as const;
  await asha.buy({ ...monthly, for: { stays: paid } });
  await asha.buy({ ...monthly, for: { meals: meal } });

  const night = async (time: string) => {
    await site.advanceTo(at(time));
    await site.job("data.forget", { collection: "stays", after: null, stayed: 0, why: null });
    await site.settleDown();
  };
  // Somebody looks at a payment page in May, and never pays.
  await site.advanceTo(at("2027-05-10T09:00"));
  await asha.start({ title: "The rest", amount: 500, for: { stays: billed }, once: "rest" });
  await night("2027-06-12T09:00");
  expect(await names()).toEqual(["Around a meal", "With a bill", "Paid for"]);
  expect(await site.rows("SELECT count FROM pakshi_kept_longer")).toEqual([{ count: 2 }]);
  const plans = await asha.plans();
  expect(plans).toHaveLength(2);
  expect(eventsOf(site)).not.toContain("subscription.ended");

  for (const { id } of plans) await site.call("payments.cancel", { id }, { visitor: asha.visitor });
  // Both are over on 10 July, and their three months begin there.
  await night("2027-09-01T09:00");
  expect(await names()).toEqual(["Around a meal", "Paid for"]);
  expect(await site.rows("SELECT count FROM pakshi_kept_longer")).toEqual([]);
  await night("2027-10-12T09:00");
  expect(await names()).toEqual([]);
});
