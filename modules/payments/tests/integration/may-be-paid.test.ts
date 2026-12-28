import { ask } from "@repo/module/runtime";
import { expect, it } from "vitest";

import { orderMoney } from "../../src/contract/orders.ts";
import { browserOf, createRecord } from "../people.ts";
import { openMarket } from "../seller.ts";
import { day, minute, money, openSite, type TestSite } from "../site.ts";
import { at, charged, club, eventsOf, linkIn } from "../subscriptions.ts";

const nine = at("2027-03-12T09:00");
const subjects = ({ emails }: TestSite) => emails.map(({ subject }) => subject);
const lookAt = (site: TestSite, id: string) => site.staff("money.payment", { id });

/** Opens the page of the bank, pays there if they do, and comes back to a bank that says nothing. */
async function goSilent(site: TestSite, page: string, pays: boolean) {
  const buyer = browserOf(site, null, "guest-1");
  const checkout = buyer.checkoutIn(await buyer.agree(page)) ?? "";
  if (pays) await site.bank.pay(checkout);
  await site.bank.feel({ answers: false });
  await buyer.get(`${new URL(page).pathname}/back`);
}

/** Staff ask Nora for the hire of the hall, by 12 March. */
const billNora = (site: TestSite) =>
  site.staff("money.ask", {
    title: "Hall hire",
    amount: money(18_000),
    buyer: { name: "Nora", email: "nora@home.example" },
    language: null,
    due: "2027-03-12",
    sends: true,
    once: "hall",
  });

/** Nora has a bill that is due on 12 March, and opens its page ten minutes before the reminder. */
async function dueBill({ pays }: { pays: boolean }) {
  const site = await openSite();
  const { id, url } = await billNora(site);
  await site.advanceTo(nine - 10 * minute);
  await goSilent(site, url, pays);
  await site.advanceTo(nine + 60 * minute);
  return { site, id };
}

it("sends no reminder for a bill that may be paid, and none once it is", async () => {
  const { site, id } = await dueBill({ pays: true });
  expect(subjects(site)).toEqual(["To pay: Hall hire"]);
  // Staff have no link to send either, and can still write other money down.
  expect(await lookAt(site, id)).toMatchObject({ mayBePaid: true, link: null, isOpen: true });
  await site.bank.feel({ answers: true });
  await site.advance(5 * 60 * minute);
  expect(subjects(site)).toEqual(["To pay: Hall hire", expect.stringContaining("receipt")]);
});

it("reminds the buyer of the bill later that day if the bank says that it isn't paid", async () => {
  const { site, id } = await dueBill({ pays: false });
  expect(subjects(site)).toEqual(["To pay: Hall hire"]);
  await site.bank.feel({ answers: true });
  await site.staff("money.look_again", { payment: id });
  expect(await lookAt(site, id)).toMatchObject({ mayBePaid: false, link: expect.any(String) });
  await site.advance(60 * minute);
  await site.advance(60 * minute);
  expect(subjects(site)).toEqual(["To pay: Hall hire", "Still to pay: Hall hire"]);
});

const link = "Time to pay: The club";
/** The emails with a link that the history tells staff of. */
const linksIn = ({ story }: { readonly story: readonly { readonly words: string }[] }) =>
  story.filter(({ words }) => words.includes("a link to pay"));

/** Asha pays each month by link. The bank falls silent when she comes back from its page. */
async function aprilInSilence({
  from,
  pays,
  until = "2027-04-20T08:00",
}: {
  from: string;
  pays: boolean;
  until?: string;
}) {
  const site = await openSite({ bankIs: { renewals: { kind: "by_link" } } });
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  const [plan] = await asha.plans();
  await site.advanceTo(at(from));
  const checkout = asha.checkoutIn(await asha.agree(linkIn(site))) ?? "";
  if (pays) await site.bank.pay(checkout);
  await site.bank.feel({ answers: false });
  await asha.get(`${new URL(linkIn(site)).pathname}/back`);
  await site.advanceTo(at(until));
  return { site, asha, id: plan?.id ?? "" };
}

it.each([
  { when: "the first link", from: "2027-04-09T08:00", links: [link] },
  { when: "the last link", from: "2027-04-11T08:00", links: [link, link] },
])("counts a month that was paid with $when, however long the bank says nothing", async (one) => {
  const { site, asha, id } = await aprilInSilence({ from: one.from, pays: true });
  // Nobody asks her again, and nothing has ended.
  expect(subjects(site).slice(1)).toEqual(one.links);
  const shown = await site.staff("money.membership", { id });
  expect(shown).toMatchObject({ next: { what: "find_out" }, payments: [{ link: null }, {}] });
  expect(linksIn(shown)).toHaveLength(one.links.length);

  await site.bank.feel({ answers: true });
  await site.advance(day);
  expect(await asha.plans()).toMatchObject([
    { paidUntil: { $date: "2027-05-10T08:00:00.000Z" }, lastPaymentFailed: false },
  ]);
  expect(await site.has("asha", "videos")).toBe(true);
  expect(await charged(site)).toEqual([1200, 1200]);
  expect(await site.bank.refunds()).toEqual([]);
});

it("ends a membership once the bank says that nobody paid, without asking after the last day", async () => {
  const { site, asha, id } = await aprilInSilence({ from: "2027-04-09T08:00", pays: false });
  expect(await site.has("asha", "videos")).toBe(true);
  await site.bank.feel({ answers: true });
  await site.advance(day);
  await site.advance(day);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await asha.plans()).toEqual([]);
  expect(subjects(site).slice(1)).toEqual([link, '"The club" has ended']);
  expect(linksIn(await site.staff("money.membership", { id }))).toHaveLength(1);
});

it("offers the subscriber nothing to pay until the bank has answered, on any page", async () => {
  const { site, asha } = await aprilInSilence({
    from: "2027-04-09T08:00",
    pays: true,
    until: "2027-04-09T09:00",
  });
  const [plan] = await asha.plans();
  const page = await asha.get(plan?.manageUrl ?? "");
  expect(page.text).toContain("The next payment may have gone through already.");
  expect(page.text).toContain("Stop the subscription");
  // The email with the link is still in her inbox.
  const paying = await asha.get(linkIn(site));
  const { text } = paying.location ? await asha.get(paying.location) : paying;
  expect(text).toMatch(/waiting for an answer|takes longer than usual/u);
  for (const shown of [page.text, paying.text, text]) expect(shown).not.toMatch(/Pay £/u);

  await site.bank.feel({ answers: true });
  await site.advance(day);
  const after = (await asha.get(plan?.manageUrl ?? "")).text;
  expect(after).toContain("It is paid until 10 May 2027.");
  expect(after).not.toContain("may have gone through");
  expect(await charged(site)).toEqual([1200, 1200]);
});

it("takes the payment on the emailed link again as soon as the bank says that nobody paid", async () => {
  const { site, asha } = await aprilInSilence({
    from: "2027-04-09T08:00",
    pays: false,
    until: "2027-04-09T09:00",
  });
  await site.bank.feel({ answers: true });
  expect((await asha.get(linkIn(site))).text).toContain("Pay £12.00");
  await asha.payAt(linkIn(site));
  expect(await charged(site)).toEqual([1200, 1200]);
  expect(await site.bank.refunds()).toEqual([]);
});

it("says that a debit is with the bank, and not that it will be charged on a day that is over", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.advanceTo(at("2027-04-10T07:59"));
  await site.bank.feel({ answers: false });
  await site.advance(day);
  const [plan] = await asha.plans();
  const { text } = await asha.get(plan?.manageUrl ?? "");
  expect(text).toContain("Your bank needs some time for it.");
  expect(text).not.toMatch(/will be charged|Pay £/u);
});

it("keeps a subscriber's access while nobody knows whether they paid", async () => {
  const { site, id } = await aprilInSilence({ from: "2027-04-11T08:00", pays: true });
  expect(await site.has("asha", "videos")).toBe(true);
  expect(eventsOf(site)).not.toContain("access.ended");
  expect(await site.staff("money.membership", { id })).toMatchObject({
    access: { state: "open", until: at("2027-05-10T08:00"), unlessPaid: true },
  });
  await site.bank.feel({ answers: true });
  await site.advance(day);
  expect(await site.has("asha", "videos")).toBe(true);
  expect(eventsOf(site)).not.toContain("access.ended");
  expect(await charged(site)).toEqual([1200, 1200]);
});

const has = { minorUnits: 500, currency: "GBP" };

/** Asha owes £12.00 and pays, and the bank then has £5.00. First it says nothing for so many looks. */
async function wrongAmount({ silentLooks }: { silentLooks: number }) {
  const site = await openSite({
    bankIs: (bank) => ({ open: (asked) => bank.open({ ...asked, amount: has }) }),
  });
  const { id, url } = await browserOf(site, null, "guest-1").start({
    title: "Pottery class",
    amount: 1200,
    email: "asha@home.example",
  });
  await goSilent(site, url, true);
  const lookAgain = () => site.staff("money.look_again", { payment: id });
  for (let looks = 1; looks < silentLooks; looks += 1) await lookAgain();
  const before = await lookAt(site, id);
  await site.bank.feel({ answers: true });
  await lookAgain();
  const [paid] = await site.bank.payments();
  const cash = (checked?: boolean) =>
    site.staff("money.record", {
      payment: id,
      way: "cash",
      day: new Date(site.now()).toISOString().slice(0, 10),
      buyer: null,
      ...(checked !== undefined && { checked }),
    });
  return { site, id, cash, before, reference: paid?.reference ?? "" };
}

it("names the wrong amount in the place of a silent bank, however long that lasted", async () => {
  const { site, id, before } = await wrongAmount({ silentLooks: 5 });
  expect(before).toMatchObject({
    isUnsure: true,
    alerts: [{ words: expect.stringContaining("can't find out whether this was paid") }],
  });
  const now = await lookAt(site, id);
  expect(now).toMatchObject({
    isUnsure: false,
    mayBePaid: true,
    link: null,
    attempts: [{ silentSince: null }],
  });
  expect(now.alerts.map(({ words }) => words)).toEqual([
    expect.stringContaining("Pretend has £5.00 for this"),
  ]);
});

it("takes no cash while the bank has a wrong amount, and takes it once that went back", async () => {
  const { site, id, cash, reference } = await wrongAmount({ silentLooks: 1 });
  for (const checked of [undefined, true])
    await expect(cash(checked)).rejects.toMatchObject({
      code: "condition",
      message: expect.stringContaining("Pretend has £5.00 for this"),
    });
  expect(await lookAt(site, id)).toMatchObject({ standing: "started", byHand: null });

  await site.bank.takeBack(reference, "refund", 500);
  await cash();
  const paid = await lookAt(site, id);
  expect(paid).toMatchObject({ standing: "paid", byHand: "cash", alerts: [] });
  // Nobody had looked for a payment at a bank that said nothing.
  expect(paid.story.at(-1)?.words).toBe("The money arrived.");
  expect(paid.story.map(({ words }) => words).join(" ")).not.toContain("didn't answer");
});

it("takes the cash of a wrong amount that staff have dealt with, and invents no silence", async () => {
  const { site, id, cash } = await wrongAmount({ silentLooks: 1 });
  const { alerts } = await lookAt(site, id);
  await site.staff("money.solved", { about: alerts[0]?.about ?? "" });
  await cash();
  const paid = await lookAt(site, id);
  expect(paid).toMatchObject({ standing: "paid", byHand: "cash" });
  expect(paid.story.map(({ words }) => words).join(" ")).not.toContain("didn't answer");
});

it("shows the link again without a word about silence once the bank says nobody has paid yet", async () => {
  const site = await openSite();
  const { id, url } = await browserOf(site, null, "guest-1").start({
    title: "Pottery class",
    amount: 1200,
    email: "asha@home.example",
  });
  await goSilent(site, url, false);
  for (let looks = 1; looks < 5; looks += 1) await site.staff("money.look_again", { payment: id });
  expect(await lookAt(site, id)).toMatchObject({ link: null, alerts: [{}] });
  await site.bank.feel({ answers: true });
  await site.staff("money.look_again", { payment: id });
  expect(await lookAt(site, id)).toMatchObject({ link: expect.any(String), alerts: [] });
});

/** The buyer has the link from staff, and pays before the email with it has gone out. */
async function paidBeforeTheEmail({ pays }: { pays: boolean }) {
  const site = await openSite();
  const { url } = await billNora(site);
  await goSilent(site, url, pays);
  await site.settleDown();
  expect(subjects(site)).toEqual([]);
  await site.bank.feel({ answers: true });
  for (let hours = 0; hours < 5; hours += 1) await site.advance(60 * minute);
  return subjects(site);
}

it("holds back an email that asks for money while that may be paid", async () => {
  expect(await paidBeforeTheEmail({ pays: true })).toEqual([expect.stringContaining("receipt")]);
  expect(await paidBeforeTheEmail({ pays: false })).toEqual(["To pay: Hall hire"]);
});

it("drops the reminder of the last day if it could only go out on the day after", async () => {
  const site = await openSite();
  const { id, url } = await billNora(site);
  await site.settleDown();
  site.sleepUntil(nine);
  // The email is waiting to go out when Nora comes back from the page of the bank.
  await site.job("payments.remind", { id });
  await goSilent(site, url, false);
  await site.settleDown();
  await site.advance(day);
  await site.bank.feel({ answers: true });
  await site.advance(day);
  expect(await lookAt(site, id)).toMatchObject({ mayBePaid: false });
  expect(subjects(site)).toEqual(["To pay: Hall hire"]);
});

it("doesn't write that a payment failed after the buyer has paid with another try", async () => {
  const site = await openSite();
  const { id, url } = await billNora(site);
  await site.settleDown();
  const nora = browserOf(site, null, "guest-1");
  const first = nora.checkoutIn(await nora.agree(url)) ?? "";
  await site.bank.pay(first, { days: 1, bounces: true });
  await nora.get(`${new URL(url).pathname}/back`);
  site.sleepUntil(site.now() + day + minute);
  // The bank says no, and she pays again before the email about that goes out.
  await site.staff("money.look_again", { payment: id });
  await goSilent(site, url, true);
  await site.settleDown();
  expect(subjects(site)).toEqual(["To pay: Hall hire"]);
  await site.bank.feel({ answers: true });
  await site.advance(day);
  expect(await lookAt(site, id)).toMatchObject({ standing: "paid" });
  expect(subjects(site)).toEqual(["To pay: Hall hire", expect.stringContaining("receipt")]);
});

it("leaves a bill out of what a site lists as open while the buyer may have paid it", async () => {
  const site = await openSite();
  const horse = await createRecord(site, "horses", { name: "Misty", accountId: "asha" });
  const asha = browserOf(site, "asha");
  const { url } = await asha.start({
    for: { horses: horse },
    once: "feed",
    title: "Feed",
    amount: 4735,
  });
  const record = { horses: horse };
  const listed = async () => [
    await site.call("payments.bills", { record }, { visitor: asha.visitor }),
    await site.call("payments.bills", { record }),
  ];
  await asha.agree(url);
  expect(await listed()).toMatchObject([[{ title: "Feed", url }], [{ title: "Feed", url }]]);
  await site.bank.feel({ answers: false });
  await asha.get(`${new URL(url).pathname}/back`);
  expect(await listed()).toEqual([[], []]);

  await site.bank.feel({ answers: true });
  await site.advance(60 * minute);
  expect(await listed()).toMatchObject([[{ url }], [{ url }]]);
  await asha.payAt(url);
  expect(await listed()).toEqual([[], []]);
  expect(await site.call("payments.list", { record })).toMatchObject([{ status: "paid" }]);
  expect(await charged(site)).toEqual([4735]);
});

it("shows the buyer of an order no way to pay while they may have paid it", async () => {
  const { site, sell } = await openMarket();
  const { url } = await sell("whole", 10_000);
  const moneyOf = () => site.during(ask(orderMoney, "of", { order: "order-1" }));
  expect(await moneyOf()).toMatchObject([{ state: "open", url: expect.any(String) }]);
  await goSilent(site, url, true);
  expect(await moneyOf()).toMatchObject([{ state: "open", url: null }]);
});
