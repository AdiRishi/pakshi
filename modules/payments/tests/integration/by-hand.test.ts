import { assert, expect, it } from "vitest";

import { browserOf, listOf } from "../people.ts";
import { documentsOf, jaipur, openSchool, saveIssuer, withTax } from "../school.ts";
import { day, mira, money, openSite, type TestSite } from "../site.ts";

const asha = { name: "Asha", email: "asha@home.example" };

const askAsha = (site: TestSite, once = "dialog") =>
  site.staff("money.ask", {
    title: "Piano lesson",
    amount: money(3000),
    buyer: asha,
    language: null,
    due: null,
    sends: true,
    once,
  });
const dayOf = (time: number) => new Date(time).toISOString().slice(0, 10);
const pay = (site: TestSite, payment: string, day = dayOf(site.now())) =>
  site.staff("money.record", { payment, way: "cash", day, buyer: null });
const mistake = async (site: TestSite, payment: string, outcome: "owed" | "cancel" = "owed") => {
  const { left } = await site.staff("money.payment", { id: payment });
  return site.staff("money.was_a_mistake", {
    payment,
    left,
    reason: "That was Ravi's money",
    outcome,
    due: null,
  });
};
const courses = { title: "The course", opens: { videos: "all" }, amount: 4500 } as const;
const lookAt = (site: TestSite, id: string) => site.staff("money.payment", { id });
const subjects = (site: TestSite) => site.emails.map(({ subject }) => subject);

it("sends a bill that stays open until somebody pays it online", async () => {
  const site = await openSite();
  const bill = await askAsha(site);
  // The answer got lost, so they press it again.
  expect(await askAsha(site)).toEqual(bill);
  await site.settleDown();
  expect(site.emails).toMatchObject([
    {
      to: asha.email,
      subject: expect.stringMatching(/pay.*Piano lesson/u),
      text: expect.stringContaining(bill.url),
    },
  ]);
  expect(site.emails[0]?.text).toContain("£30.00");

  await site.advance(400 * day);
  await site.hourly();
  const { items } = await site.staff("money.payments", { search: "", show: "bills", cursor: null });
  expect(items).toMatchObject([{ id: bill.id, standing: "open" }]);
  const [first] = (await lookAt(site, bill.id)).story;
  expect(first?.words).toMatch(/Mira.*asked.*Piano lesson/u);
  await browserOf(site, null, "guest-1").payAt(bill.url);
  expect(site.events).toMatchObject([
    { name: "payment.paid", event: { payment: { id: bill.id, source: "staff" } } },
  ]);
  expect(await lookAt(site, bill.id)).toMatchObject({ standing: "paid", byHand: null });
  await expect(
    site.staff("money.take_bill_back", { payment: bill.id, cancels: false }),
  ).rejects.toMatchObject({
    code: "condition",
  });
});

it("says by when a bill is to be paid, and writes once more on that day if it isn't", async () => {
  const site = await openSite();
  const { id, url } = await askAsha(site);
  const other = await askAsha(site, "paid in time");
  await site.settleDown();
  expect(await lookAt(site, id)).toMatchObject({ dueOn: "2027-03-24" });
  expect(site.emails[0]?.text).toMatch(/pay it by.*24 March 2027/u);
  await pay(site, other.id);
  await site.settleDown();
  const before = site.emails.length;
  await site.advance(14 * day - 1);
  expect(site.emails).toHaveLength(before);
  await site.advance(1);
  expect(site.emails.slice(before)).toMatchObject([
    {
      to: asha.email,
      subject: expect.stringMatching(/pay.*Piano lesson/u),
      text: expect.stringContaining(url),
    },
  ]);
  expect(site.emails.at(-1)?.text).toMatch(/last day.*£30\.00/u);
  expect(await lookAt(site, id)).toMatchObject({ standing: "open" });
  await site.advance(30 * day);
  expect(site.emails).toHaveLength(before + 1);
  await browserOf(site, null, "guest-1").payAt(url);
  expect(await lookAt(site, id)).toMatchObject({ standing: "paid", byHand: null });
});

it("closes a bill that staff take back, and leaves those of the website alone", async () => {
  const site = await openSite();
  const bill = await askAsha(site);
  await site.staff("money.take_bill_back", { payment: bill.id, cancels: false });
  expect(await lookAt(site, bill.id)).toMatchObject({ standing: "cancelled", link: null });
  const gift = await browserOf(site, "asha").start({ title: "A gift", amount: 500 });
  await expect(
    site.staff("money.take_bill_back", { payment: gift.id, cancels: false }),
  ).rejects.toMatchObject({
    code: "condition",
  });
});

it("delivers what somebody pays in cash, and writes it down once, on its day", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { id } = await guest.start({
    creates: { stays: [{ name: "Asha" }] },
    amount: 5000,
    title: "A stay",
    email: asha.email,
  });
  await pay(site, id, "2027-03-09");
  await pay(site, id);
  // Somebody else has other money for it.
  await expect(
    site.staff("money.record", { payment: id, way: "transfer", day: "2027-03-10", buyer: null }),
  ).rejects.toMatchObject({ code: "condition" });
  await site.settleDown();
  expect(await listOf(site, "stays")).toMatchObject([{ name: "Asha", paymentId: id }]);
  expect(subjects(site)).toEqual(["Your receipt: A stay"]);
  expect(await lookAt(site, id)).toMatchObject({ standing: "paid", byHand: "cash" });
  expect(await site.bank.payments()).toEqual([]);

  const { csv } = await site.staff("money.export", {
    from: site.now() - day,
    until: site.now(),
    by: "sale",
  });
  expect(csv.trim().split("\r\n")).toHaveLength(2);
  expect(csv).toContain("payment,50.00,GBP,A stay,,asha@home.example,Cash");
});

it("closes the page of the bank before staff write down cash", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ title: "A class", amount: 1200, email: asha.email });
  const checkout = guest.checkoutIn(await guest.agree(url));
  await pay(site, id);
  expect(await site.bank.pay(checkout ?? "")).toBe(false);
  await site.settleDown();
  expect(await site.bank.payments()).toEqual([]);
});

it("takes cash from somebody who typed their address and then left the page of the bank", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ title: "The club", amount: 500, every: "month" });
  await guest.agree(url, { email: asha.email });
  await pay(site, id);
  expect(await guest.payment(id)).toMatchObject({ status: "paid", buyer: { email: asha.email } });
  expect(await guest.plans()).toMatchObject([{ title: "The club" }]);
});

it("renews a membership that somebody pays in cash, and asks for the next one by link", async () => {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const { id } = await buyer.start({ title: "The club", amount: 500, every: "month" });
  await pay(site, id);
  await site.settleDown();
  const [first] = await buyer.plans();
  expect(first).toMatchObject({ title: "The club" });

  await site.advance(28 * day);
  const { items } = await site.staff("money.payments", { search: "", show: "bills", cursor: null });
  expect(items).toMatchObject([{ title: "The club", standing: "open" }]);
  await pay(site, items[0]?.id ?? "");
  await site.settleDown();
  const [renewed] = await buyer.plans();
  expect(Date.parse(renewed?.paidUntil.$date ?? "")).toBeGreaterThan(
    Date.parse(first?.paidUntil.$date ?? ""),
  );
});

it("records one cash refund when staff retry after marking it paid", async () => {
  const site = await openSite();
  const { id } = await askAsha(site);
  await pay(site, id);
  const prepared = await site.staff("money.prepare_refund", { payment: id, left: null });
  expect(prepared).toMatchObject({ wasByHand: true, byHandAt: null, left: money(3000) });
  const refund = {
    payment: id,
    amount: money(1000),
    keep: true,
    left: prepared.left,
    seen: prepared.seen,
    once: "click",
  };
  await site.staff("money.refund", refund);
  await site.settleDown();
  const [alert] = await site.staff("money.alerts", {});
  expect(alert?.words).toContain("give £10.00 back yourself");
  await site.staff("money.refund_is_done", { refund: alert?.refund ?? "" });
  await site.staff("money.refund", refund);
  await expect(site.staff("money.refund", { ...refund, keep: false })).rejects.toMatchObject({
    code: "invalid",
  });
  await site.settleDown();
  expect(await site.staff("money.alerts", {})).toEqual([]);
  expect(await lookAt(site, id)).toMatchObject({
    left: money(2000),
    refunds: [{ state: "done", amount: money(1000) }],
    isBack: true,
  });
  expect(await site.bank.refunds()).toEqual([]);
  expect(site.events.filter(({ name }) => name.startsWith("refund."))).toMatchObject([
    { name: "refund.approved", event: { amount: money(1000) } },
  ]);
});

it("asks again for money that never came, with the same bill under a new link", async () => {
  const site = await openSchool();
  const { id, url } = await askAsha(site);
  await pay(site, id);
  await site.settleDown();
  const { instead } = await mistake(site, id);
  expect(await mistake(site, id)).toEqual({ instead });
  await site.settleDown();
  expect(site.events.filter(({ name }) => name.startsWith("refund."))).toEqual([]);
  assert.isNotNull(instead);
  const { link, title, amount } = await lookAt(site, instead);
  expect({ title, amount }).toEqual({ title: "Piano lesson", amount: money(3000) });
  assert.isNotNull(link);
  expect(link).not.toBe(url);
  expect(site.emails.filter(({ text }) => text.includes(link))).toMatchObject([
    {
      to: asha.email,
      subject: expect.stringMatching(/mistake.*Piano lesson/u),
      attached: ["CN-0001.pdf"],
    },
  ]);
  expect(await documentsOf(site, id)).toMatchObject([
    { number: "INV-0001", gross: 3000 },
    { number: "CN-0001", gross: 3000, corrects: [{ number: "INV-0001" }] },
  ]);

  const { standing, refunds, story, transfers } = await lookAt(site, id);
  expect({ standing, refunds, transfers }).toMatchObject({
    standing: "mistaken",
    transfers: [],
    refunds: [{ state: "done", amount: money(3000) }],
  });
  expect(story.at(-1)?.words).toContain(mira.name);
  expect(story.at(-1)?.words).toContain("That was Ravi's money");
  // The link in the first email leads to the new bill, and somebody pays it there.
  const guest = browserOf(site, null, "guest-1");
  expect(link).toContain((await guest.get(url)).location);
  await guest.payAt(link);
  expect(await lookAt(site, instead)).toMatchObject({ standing: "paid" });
  const { csv } = await site.staff("money.export", { from: 0, until: site.now() + 1, by: "sale" });
  expect(csv).toContain("mistake,-30.00,GBP,Piano lesson");
  expect(await site.staff("money.alerts", {})).toEqual([]);
});

it("closes what somebody could open until it is really paid", async () => {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const { id } = await buyer.start(courses);
  await pay(site, id);
  expect(await site.has("asha", "videos")).toBe(true);
  const { instead } = await mistake(site, id);
  expect(await site.has("asha", "videos")).toBe(false);
  await pay(site, instead ?? "");
  expect(await site.has("asha", "videos")).toBe(true);
});

it("keeps the place of a booking that isn't paid after all, or cancels it too", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const stay = { title: "Deposit", amount: 2000, email: asha.email };
  const { id } = await guest.start({ ...stay, creates: { stays: [{ name: "Asha" }] } });
  await pay(site, id);
  const [saved] = await listOf(site, "stays");
  const record = { stays: saved?.id ?? "" };
  // The rest came by card, so the bank is asked what went back of it.
  await guest.buy({ ...stay, title: "Rest", amount: 3000, for: record, once: "rest" });
  const { instead } = await mistake(site, id);
  expect(await listOf(site, "stays")).toMatchObject([{ name: "Asha" }]);
  expect(await site.call("payments.bills", { record })).toMatchObject([{ title: "Deposit" }]);

  await pay(site, instead ?? "");
  expect(await mistake(site, instead ?? "", "cancel")).toEqual({ instead: null });
  await site.settleDown();
  expect(await listOf(site, "stays")).toEqual([]);
  expect(site.emails.at(-1)?.text).toContain("So it is cancelled, and you owe nothing.");
  // What came by card stays until staff give it back.
  expect(await site.bank.refunds()).toEqual([]);
  expect(site.failures).toEqual([]);
});

it("tells the second of two colleagues if the first one chose something else", async () => {
  const site = await openSite();
  const { id } = await askAsha(site);
  await pay(site, id);
  const { instead } = await mistake(site, id);
  const { link } = await lookAt(site, instead ?? "");
  expect(await mistake(site, id)).toEqual({ instead });
  await expect(mistake(site, id, "cancel")).rejects.toThrow("the buyer still has to pay");

  await pay(site, instead ?? "");
  await mistake(site, instead ?? "", "cancel");
  await expect(mistake(site, instead ?? "")).rejects.toThrow("cancelled what was bought");
  // Nothing is owed any more, and nobody is thanked for it either.
  const old = await browserOf(site, null, "guest-1").get(link ?? "");
  expect(old.text).toContain("This payment was cancelled");
});

it("cancels a booking with its bill, or once its last day to pay is over", async () => {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const book = async (on: string) => {
    const class_ = { title: "A class", amount: 2500, creates: { bookings: [{ day: on }] } };
    const { id } = await buyer.start(class_);
    await pay(site, id);
    return (await mistake(site, id)).instead ?? "";
  };
  const first = await book("2027-06-01");
  await site.staff("money.take_bill_back", { payment: first, cancels: true });
  expect(await listOf(site, "bookings")).toHaveLength(0);

  const second = await book("2027-06-02");
  await site.staff("money.take_bill_back", { payment: second, cancels: false });
  await book("2027-06-03");
  const fourth = await book("2027-06-04");
  const partly = (await listOf(site, "bookings")).find((one) => one["day"] === "2027-06-04");
  const rest = { title: "Rest", amount: 100, for: { bookings: String(partly?.["id"]) } };
  const paid = await buyer.buy({ ...rest, once: "rest" });
  expect(await lookAt(site, fourth)).toMatchObject({
    besides: [{ id: paid, buyer: { email: asha.email }, amount: money(100) }],
  });
  await site.advance(13 * day);
  expect(await listOf(site, "bookings")).toHaveLength(3);
  await site.advance(2 * day);
  const left = new Set((await listOf(site, "bookings")).map((one) => one["day"]));
  expect(left).toEqual(new Set(["2027-06-02", "2027-06-04"]));
  expect(site.failures).toEqual([]);
});

it("sends no link to a bill whose booking is gone when the bank says no after the last day", async () => {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const { id } = await buyer.start({
    title: "A class",
    amount: 2500,
    creates: { bookings: [{ day: "2027-06-01" }] },
  });
  await pay(site, id);
  const { left } = await lookAt(site, id);
  const { instead } = await site.staff("money.was_a_mistake", {
    payment: id,
    left,
    reason: "That was Ravi's money",
    outcome: "owed",
    due: dayOf(site.now() + 2 * day),
  });
  const { link } = await lookAt(site, instead ?? "");
  // The bank keeps them waiting for longer than two weeks, and the booking stays that long.
  await buyer.payAt(link ?? "", { days: 20, bounces: true });
  await site.advance(21 * day);
  const last = site.emails.findLast(({ subject }) => subject.includes("didn't work"));
  expect(last?.text).toContain("free again");
  expect(last?.text).not.toContain("/pakshi/pay/");
  expect(await listOf(site, "bookings")).toEqual([]);
});

it("owes a month of a membership again, and ends it a week later", async () => {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const { id } = await buyer.start({ ...courses, every: "month" });
  await pay(site, id);
  const [before] = await buyer.plans();
  await site.advance(20 * day);
  const first = await mistake(site, id);
  expect(await site.has("asha", "videos")).toBe(false);
  await pay(site, first.instead ?? "");
  expect(await buyer.plans()).toMatchObject([{ paidUntil: before?.paidUntil }]);
  expect(await site.has("asha", "videos")).toBe(true);

  await mistake(site, first.instead ?? "");
  await site.advance(6 * day);
  expect(await buyer.plans()).toMatchObject([{ lastPaymentFailed: true }]);
  await site.advance(2 * day);
  expect(await buyer.plans()).toEqual([]);
  expect(site.failures).toEqual([]);
});

/** Asha's monthly membership was written down as paid in cash, and a day later staff take that back. */
async function owedMonth() {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const { id } = await asha.start({ ...courses, every: "month" });
  await pay(site, id);
  const [plan] = await asha.plans();
  await site.advance(day);
  const since = site.now();
  const bill = await mistake(site, id);
  const { link } = await site.staff("money.payment", { id: bill.instead ?? "" });
  const membership = plan?.id ?? "";
  return {
    site,
    asha,
    since,
    url: link ?? "",
    mayWatch: () => site.has("asha", "videos"),
    shown: async () => (await site.staff("money.membership", { id: membership })).access,
  };
}

it.each([
  { what: "leaves the page of the bank", pays: null, answers: true },
  { what: "leaves the page of a bank that then says nothing", pays: null, answers: false },
  { what: "is refused by the bank", pays: { days: 1, bounces: true }, answers: true },
  { what: "has paid, and the money is on its way", pays: { days: 3 }, answers: true },
])("keeps an owed month closed when the buyer $what", async ({ pays, answers }) => {
  const { site, asha, since, url, mayWatch, shown } = await owedMonth();
  const closed = { state: "closed", until: since, unlessPaid: false };
  expect(await mayWatch()).toBe(false);
  expect(await shown()).toEqual(closed);

  const checkout = asha.checkoutIn(await asha.agree(url)) ?? "";
  if (pays) await site.bank.pay(checkout, pays);
  await site.bank.feel({ answers });
  await asha.get(`${new URL(url).pathname}/back`);
  await site.advance(2 * day);
  expect(await mayWatch()).toBe(false);
  expect(await shown()).toEqual(closed);
});

it("opens an owed month again with its payment, for the time that is left of it", async () => {
  const { site, asha, url, mayWatch, shown } = await owedMonth();
  await asha.payAt(url);
  expect(await mayWatch()).toBe(true);
  const [plan] = await asha.plans();
  const until = Date.parse(plan?.paidUntil.$date ?? "");
  expect(await shown()).toEqual({ state: "open", until: until + 7 * day, unlessPaid: true });
  expect(site.failures).toEqual([]);
});

it("keeps the month before open when the money for the next one is taken back early", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const { id } = await asha.start({ ...courses, every: "month", times: 2 });
  await pay(site, id);
  const [plan] = await asha.plans();
  const paidUntil = Date.parse(plan?.paidUntil.$date ?? "");
  await site.advance(28 * day);
  const { items } = await site.staff("money.payments", { search: "", show: "bills", cursor: null });
  const next = items[0]?.id ?? "";
  await pay(site, next);
  const { instead } = await mistake(site, next);
  const { link } = await site.staff("money.payment", { id: instead ?? "" });
  const shown = async () => (await site.staff("money.membership", { id: plan?.id ?? "" })).access;
  expect(await shown()).toEqual({ state: "open", until: paidUntil, unlessPaid: true });

  await asha.agree(link ?? "");
  await asha.get(`${new URL(link ?? "").pathname}/back`);
  await site.advanceTo(paidUntil - 60_000);
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advanceTo(paidUntil + day);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await shown()).toEqual({ state: "closed", until: paidUntil, unlessPaid: false });
});

it("leaves the locker of an owed month for the week that the buyer has to pay it", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { id } = await guest.start({
    title: "A locker",
    every: "month",
    amount: 500,
    creates: { lockers: [{ number: 4 }] },
    email: "asha@home.example",
  });
  await pay(site, id);
  const [plan] = await guest.plans();
  await site.advance(day);
  await mistake(site, id);
  const ends = site.now() + 7 * day;
  const { access } = await site.staff("money.membership", { id: plan?.id ?? "" });
  expect(access).toEqual({ state: "open", until: ends, unlessPaid: true });
  await site.advanceTo(ends - 60_000);
  expect(await listOf(site, "lockers")).toHaveLength(1);
  await site.advanceTo(ends);
  expect(await listOf(site, "lockers")).toEqual([]);
});

it("doesn't count a part of a price that was never paid", async () => {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const { id } = await buyer.start({ ...courses, every: "month", times: 2 });
  await pay(site, id);
  await site.advance(28 * day);
  const { items } = await site.staff("money.payments", { search: "", show: "bills", cursor: null });
  const last = items[0]?.id ?? "";
  await pay(site, last);
  expect(await buyer.plans()).toMatchObject([{ renewal: "paid", parts: { paid: 2, of: 2 } }]);

  const { instead } = await mistake(site, last);
  expect(await buyer.plans()).toMatchObject([{ parts: { paid: 1, of: 2 } }]);
  await pay(site, instead ?? "");
  expect(await buyer.plans()).toMatchObject([{ renewal: "paid", parts: { paid: 2, of: 2 } }]);
  expect(await site.has("asha", "videos")).toBe(true);
  expect(site.failures).toEqual([]);
});

it("lets staff say that it was the wrong person after they gave half back", async () => {
  const site = await openSchool();
  const { id } = await askAsha(site);
  await pay(site, id);
  const { left, seen } = await site.staff("money.prepare_refund", { payment: id, left: null });
  const half = { payment: id, amount: money(1500), keep: true, left, seen, once: "click" };
  await site.staff("money.refund", half);
  await site.settleDown();
  expect(await site.staff("money.alerts", {})).toMatchObject([{ canTryAgain: false }]);
  // On a page from before the refund, there would be more to take away.
  const old = {
    payment: id,
    left,
    reason: "That was Ravi's money",
    outcome: "owed",
    due: null,
  } as const;
  await expect(site.staff("money.was_a_mistake", old)).rejects.toMatchObject({
    code: "condition",
    message: expect.stringContaining("went back already"),
  });
  const { instead } = await mistake(site, id);
  await site.settleDown();
  expect(await site.staff("money.alerts", {})).toEqual([]);
  expect(await lookAt(site, id)).toMatchObject({
    standing: "mistaken",
    refunds: [{ state: "done" }, { state: "done" }],
  });
  expect(await lookAt(site, instead ?? "")).toMatchObject({ amount: money(3000) });

  // Money that staff really gave back was there before.
  const other = await askAsha(site, "another");
  await pay(site, other.id);
  const again = await site.staff("money.prepare_refund", { payment: other.id, left: null });
  await site.staff("money.refund", { ...half, payment: other.id, seen: again.seen });
  await site.settleDown();
  const [alert] = await site.staff("money.alerts", {});
  await site.staff("money.refund_is_done", { refund: alert?.refund ?? "" });
  await expect(mistake(site, other.id)).rejects.toMatchObject({ code: "condition" });
});

it("asks staff in India for the state of whoever paid by transfer", async () => {
  const site = await openSite({ definition: withTax({ name: "GST", percent: 18 }) });
  await saveIssuer(site, jaipur);
  const { id } = await site.staff("money.ask", {
    title: "A course",
    amount: money(50_000, "INR"),
    buyer: asha,
    language: null,
    due: null,
    sends: false,
    once: "bill",
  });
  const { missing } = await site.staff("money.prepare_record", { payment: id });
  expect(missing).toMatchObject({ country: "IN", region: true, address: false });
  await expect(pay(site, id)).rejects.toMatchObject({ code: "invalid" });
  const place = { ...jaipur.place, line1: "", city: "", postcode: "", region: "MH" };
  await site.staff("money.record", {
    payment: id,
    way: "transfer",
    day: "2027-03-10",
    buyer: { name: "", place, withheld: false },
  });
  await site.settleDown();
  expect(await documentsOf(site, id)).toMatchObject([{ taxes: [{ name: "IGST" }] }]);
});

it("leaves the page of the bank open if only the buyer can answer something", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ title: "A gift", amount: 500, every: "month" });
  // Nobody knows where to ask for the next month.
  await expect(pay(site, id)).rejects.toMatchObject({ code: "condition" });
  await guest.payAt(url, { answers: { email: "gift@home.example" } });
  expect(await site.bank.payments()).toHaveLength(1);
});

it("changes a bill while its buyer is on the page of the bank", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { url } = await askAsha(site);
  const checkout = guest.checkoutIn(await guest.agree(url));
  const cheaper = await site.staff("money.ask", {
    title: "Piano lesson",
    amount: money(2500),
    buyer: asha,
    language: null,
    due: null,
    sends: false,
    once: "dialog",
  });
  expect(cheaper.url).toBe(url);
  expect(await site.bank.pay(checkout ?? "")).toBe(false);
  await guest.payAt(url);
  expect(await site.bank.payments()).toMatchObject([{ minorUnits: 2500 }]);
});

it("tells staff after a restore that nobody else knows of their cash", async () => {
  const site = await openSite();
  await pay(site, (await askAsha(site)).id);
  await site.advance(day);
  const restore = await site.backUp();
  await site.advance(day);
  await restore();
  await site.hourly();
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { words: expect.stringContaining("nobody but you knows which cash") },
  ]);
});
