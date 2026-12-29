import { assert, expect, it } from "vitest";

import { browserOf, createRecord, listOf, sorted, startAs } from "../people.ts";
import { day, money, openSite, type TestSite } from "../site.ts";
import { linkIn } from "../subscriptions.ts";

const course = {
  title: "The course",
  every: "month",
  times: 3,
  amount: 5000,
  opens: { videos: "all" },
} as const;

it("charges the parts of a price, and then it is theirs for good", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const page = await asha.get((await asha.start(course)).url);
  expect(page.text).toContain("That is 3 payments in all.");
  await asha.buy(course);
  expect(await asha.plans()).toMatchObject([{ renewal: "automatic", parts: { paid: 1, of: 3 } }]);
  expect(site.emails.at(-1)?.text).toContain("This was payment 1 of 3. It is paid until");

  await site.advance(400 * day);
  expect((await site.bank.payments()).map(({ minorUnits }) => minorUnits)).toEqual([
    5000, 5000, 5000,
  ]);
  const [plan] = await asha.plans();
  expect(plan).toMatchObject({ renewal: "paid", parts: { paid: 3, of: 3 } });
  expect(site.emails.at(-1)?.text).toContain("This was the last of 3 payments.");
  expect(await site.has("asha", "videos")).toBe(true);
  expect(site.events.map(({ name }) => name)).not.toContain("subscription.ended");
  const manage = await asha.get(plan?.manageUrl ?? "");
  expect(manage.text).toContain("All 3 payments are made.");
  expect(manage.text).not.toContain("Stop the subscription");

  // They have it, so nobody asks them to pay again.
  const again = await asha.start(course);
  expect(again.url).not.toContain("/pakshi/pay/");
  expect(site.failures).toEqual([]);
});

it("ends at the end of what is paid if somebody stops after the first part", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(course);
  const [plan] = await asha.plans();
  await site.call("payments.cancel", { id: plan?.id ?? "" }, { visitor: asha.visitor });
  await site.advance(60 * day);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await site.bank.payments()).toHaveLength(1);
});

it("gives all parts back when what they paid for is cancelled", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  await guest.buy({
    title: "A stay",
    every: "week",
    times: 3,
    amount: 4000,
    creates: { stays: [{ name: "Asha" }] },
    email: "asha@home.example",
  });
  await site.advance(30 * day);
  const [stay] = await listOf(site, "stays");
  expect(stay).toMatchObject({ name: "Asha" });
  await site.call("payments.refund", {
    payment: null,
    record: { stays: stay?.id ?? "" },
    amount: null,
    keep: null,
    once: null,
  });
  await site.settleDown();
  expect((await site.bank.refunds()).map(({ minorUnits }) => minorUnits)).toEqual([
    4000, 4000, 4000,
  ]);
  expect(await listOf(site, "stays")).toEqual([]);
  expect(await guest.plans()).toEqual([]);
});

it("refuses parts of something that doesn't come back", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const gift = { title: "A gift", amount: 5000, times: 3 };
  await expect(asha.start(gift)).rejects.toMatchObject({ code: "invalid" });
  await expect(asha.start({ ...course, times: 1 })).rejects.toMatchObject({ code: "invalid" });
});

it("doesn't count a free first month as a part", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({ ...course, first: money(0) });
  expect(await asha.plans()).toMatchObject([{ parts: { paid: 0, of: 3 } }]);
  await site.advance(400 * day);
  const charged = (await site.bank.payments()).map(({ minorUnits }) => minorUnits);
  expect(charged.filter((amount) => amount > 0)).toEqual([5000, 5000, 5000]);
});

it("goes on beside a bigger membership, and is theirs when that one ends", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(course);
  await site.advance(35 * day);
  const gold = { title: "Gold", every: "month", amount: 9000 } as const;
  await asha.buy({ ...gold, opens: { videos: "all", workshops: "all" } });
  const plans = await asha.plans();
  expect(plans.map(({ title }) => title).toSorted()).toEqual(["Gold", "The course"]);
  const id = plans.find(({ title }) => title === "Gold")?.id ?? "";
  await site.call("payments.cancel", { id }, { visitor: asha.visitor });
  await site.advance(60 * day);
  const charged = (await site.bank.payments()).map(({ minorUnits }) => minorUnits);
  expect(sorted(charged)).toEqual([5000, 5000, 5000, 9000]);
  expect(await site.has("asha", "workshops")).toBe(false);
  expect(await site.has("asha", "videos")).toBe(true);
});

async function inCash(site: TestSite, payment: string) {
  const today = new Date(site.now()).toISOString().slice(0, 10);
  await site.staff("money.record", { payment, way: "cash", day: today, buyer: null });
  await site.settleDown();
}
async function nextBill(site: TestSite) {
  const { items } = await site.staff("money.payments", { search: "", show: "bills", cursor: null });
  const next = items.find(({ isOpen }) => isOpen);
  assert.isDefined(next);
  return next;
}

/** Staff write down the first `count` parts as cash. */
async function payInCash(site: TestSite, count: number) {
  const asha = browserOf(site, "asha");
  const { id: first } = await asha.start({ ...course, currency: "MUR" });
  await inCash(site, first);
  for (let part = 1; part < count; part += 1) {
    await site.advance(29 * day);
    await inCash(site, (await nextBill(site)).id);
  }
  return { asha, first };
}
const wrong = async (site: TestSite, payment: string, outcome: "owed" | "cancel") => {
  const { left } = await site.staff("money.payment", { id: payment });
  const { instead } = await site.staff("money.was_a_mistake", {
    payment,
    left,
    reason: "That was Ravi's money",
    outcome,
    due: null,
  });
  await site.settleDown();
  return instead ?? "";
};
const partsOf = async (asha: ReturnType<typeof browserOf>) => (await asha.plans())[0]?.parts;

it("owes an earlier part again if its money never came, and is theirs once all are paid", async () => {
  const site = await openSite();
  const { asha, first } = await payInCash(site, 2);
  const bill = await wrong(site, first, "owed");
  expect(await partsOf(asha)).toEqual({ paid: 1, of: 3 });
  expect(await site.has("asha", "videos")).toBe(true);
  const { link } = await site.staff("money.payment", { id: bill });
  await asha.payAt(link ?? "");
  expect(await partsOf(asha)).toEqual({ paid: 2, of: 3 });

  await site.advance(29 * day);
  const last = await nextBill(site);
  assert.isNotNull(last.link);
  await asha.payAt(last.link);
  expect(await partsOf(asha)).toEqual({ paid: 3, of: 3 });
  await site.advance(400 * day);
  expect(await site.has("asha", "videos")).toBe(true);
});

it.each(["online", "in cash"])(
  "is theirs when the bill for a part that never came is paid last, %s",
  async (way) => {
    const site = await openSite();
    const { asha, first } = await payInCash(site, 3);
    const bill = await wrong(site, first, "owed");
    // Their plan leads to the bill.
    const [plan] = await asha.plans();
    const { html } = await asha.get(plan?.manageUrl ?? "");
    const link = /href="([^"]*\/pakshi\/pay\/\w+)"/u.exec(html)?.[1] ?? "";
    if (way === "online") await asha.payAt(link);
    else await inCash(site, bill);
    expect(await asha.plans()).toMatchObject([{ renewal: "paid", parts: { paid: 3, of: 3 } }]);
    await site.advance(400 * day);
    expect(await site.has("asha", "videos")).toBe(true);
    expect(await site.bank.refunds()).toEqual([]);
    expect(site.failures).toEqual([]);
  },
);

it("takes the course away again if one of all its parts never came and nobody pays it", async () => {
  const site = await openSite();
  const { asha, first } = await payInCash(site, 3);
  expect(await asha.plans()).toMatchObject([{ renewal: "paid" }]);
  const bill = await wrong(site, first, "owed");
  expect(await partsOf(asha)).toEqual({ paid: 2, of: 3 });
  await site.advance(60 * day);
  expect(await asha.plans()).toEqual([]);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await site.staff("money.payment", { id: bill })).toMatchObject({ link: null });
});

it("ends the course if staff cancel it with a part that never came", async () => {
  const site = await openSite();
  const { asha, first } = await payInCash(site, 2);
  await wrong(site, first, "cancel");
  expect(await asha.plans()).toEqual([]);
  expect(await site.has("asha", "videos")).toBe(false);
});

it("takes one part from somebody who helps out, and charges neither of them for the next one", async () => {
  const site = await openSite();
  const [asha, meera] = [browserOf(site, "asha"), browserOf(site, "meera")];
  // What opens something for an account is only paid by that account. A stay is paid by anybody.
  const stay = { creates: { stays: [{ name: "Asha" }] }, email: "asha@home.example" };
  await asha.buy({ ...stay, title: "A stay", every: "month", times: 3, amount: 5000 });
  await site.bank.feel({ charges: "declined" });
  await site.advance(32 * day);
  await site.bank.feel({ charges: "paid" });
  const [plan] = await asha.plans();
  const { html } = await asha.get(plan?.manageUrl ?? "");
  await meera.payAt(/href="([^"]*\/pakshi\/pay\/\w+)"/u.exec(html)?.[1] ?? "");
  expect(await partsOf(asha)).toEqual({ paid: 2, of: 3 });

  const paid = await site.bank.payments();
  await site.advance(35 * day);
  expect(await site.bank.payments()).toEqual(paid);
  expect(await asha.plans()).toMatchObject([{ renewal: "by_link" }]);
  expect(site.emails.at(-1)).toMatchObject({ to: "asha@home.example" });
});

it("never sells the same thing whole or in other parts to somebody who pays for it in parts", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const whole = { title: "The course", amount: 14_000, opens: course.opens };
  // They opened the page for all of it before they chose the parts.
  const before = await asha.start(whole);
  const checkout = asha.checkoutIn(await asha.agree(before.url));
  await asha.buy(course);
  const [plan] = await asha.plans();
  for (const other of [whole, { ...course, times: 2, amount: 7500 }])
    expect((await asha.start(other)).url).toBe(plan?.manageUrl);
  const page = await asha.get(before.url);
  expect(page.text).toContain("You are paying for this in parts already");
  expect(page.html).toContain(plan?.manageUrl);

  // The bank's page was still open, so all of that money goes back.
  await site.bank.pay(checkout ?? "");
  await site.advance(day);
  expect((await site.bank.refunds()).map(({ minorUnits }) => minorUnits)).toEqual([14_000]);
  await site.advance(100 * day);
  expect(await partsOf(asha)).toEqual({ paid: 3, of: 3 });
  // A bigger thing isn't the same one, and neither is one that they stopped paying for.
  const more = { ...whole, title: "All", opens: { videos: "all", workshops: "all" } };
  expect((await asha.start(more)).url).toContain("/pakshi/pay/");
});

it("sells the whole thing to somebody who has stopped paying for it in parts", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(course);
  const [plan] = await asha.plans();
  await site.call("payments.cancel", { id: plan?.id ?? "" }, { visitor: asha.visitor });
  await asha.buy({ title: "The course", amount: 14_000, opens: course.opens });
  await site.advance(100 * day);
  const charged = (await site.bank.payments()).map(({ minorUnits }) => minorUnits);
  expect(sorted(charged)).toEqual([5000, 14_000]);
  expect(await site.has("asha", "videos")).toBe(true);
});

it("leads somebody whose card failed to the plan that they have, whatever the price is now", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(course);
  await site.bank.feel({ charges: "declined" });
  await site.advance(32 * day);
  await site.bank.feel({ charges: "paid" });
  const [plan] = await asha.plans();
  for (const again of [course, { ...course, amount: 6000 }])
    expect((await asha.start(again)).url).toBe(plan?.manageUrl);
  const { html } = await asha.get(plan?.manageUrl ?? "");
  await asha.payAt(/href="([^"]*\/pakshi\/pay\/\w+)"/u.exec(html)?.[1] ?? "");
  await site.advance(100 * day);
  expect((await site.bank.payments()).map(({ minorUnits }) => minorUnits)).toEqual([
    5000, 5000, 5000,
  ]);
});

it("sells what has a name for a record a single time, whole or in parts", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const horse = await createRecord(site, "horses", { name: "Moti", accountId: "asha" });
  const once = "stable:2027";
  const stable = { title: "A stable", for: { horses: horse }, once } as const;
  const inParts = { ...stable, every: "month", times: 3, amount: 5000 } as const;
  await asha.buy(inParts);
  const [plan] = await asha.plans();
  for (const again of [
    { ...inParts, amount: 7000 },
    { ...stable, amount: 14_000 },
  ])
    expect((await asha.start(again)).url).toBe(plan?.manageUrl);
  // Next year is something else.
  const next = await asha.start({ ...inParts, once: "stable:2028" });
  expect(next.url).toContain("/pakshi/pay/");
  const checkout = asha.checkoutIn(await asha.agree(next.url));

  await site.advance(100 * day);
  expect(await partsOf(asha)).toEqual({ paid: 3, of: 3 });
  for (const again of [inParts, { ...stable, amount: 14_000 }])
    expect((await asha.start(again)).url).toContain("/thanks");
  expect(checkout).not.toBeNull();
  await asha.buy({ ...stable, amount: 14_000, once: "stable:2029" });
  expect((await asha.start({ ...inParts, once: "stable:2029" })).url).toContain("/thanks");
});

it("tells nobody else more than that something for a record is paid in parts already", async () => {
  const site = await openSite();
  const [asha, meera] = [browserOf(site, "asha"), browserOf(site, "meera")];
  const horse = await createRecord(site, "horses", { name: "Moti", accountId: "asha" });
  const stable = { title: "A stable", for: { horses: horse }, once: "stable" } as const;
  await asha.buy({ ...stable, every: "month", times: 3, amount: 5000 });
  const { url } = await startAs(site, null)({ ...stable, amount: 14_000 });
  const page = await meera.get(url);
  expect(page.text).toContain("Nobody has to pay it here.");
  expect(page.html).not.toContain("/pakshi/subscriptions/");
});

it("says before they pay for something bigger that the parts go on", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(course);
  const [plan] = await asha.plans();
  const opens = { videos: "all", workshops: "all" } as const;
  const all = await asha.start({ title: "All courses", amount: 30_000, opens });
  const page = await asha.get(all.url);
  expect(page.text).toContain('You go on paying for "The course": £50.00 a month');
  expect(page.html).toContain(plan?.manageUrl);
  const gold = await asha.start({ title: "Gold", every: "year", amount: 30_000, opens });
  expect((await asha.get(gold.url)).text).toContain('You go on paying for "The course"');
  await asha.payAt(all.url);
  expect(await site.has("asha", "workshops")).toBe(true);
});

it("shows nobody else the plan of somebody who pays in parts", async () => {
  const site = await openSite();
  const [asha, meera] = [browserOf(site, "asha"), browserOf(site, "meera")];
  const whole = await asha.start({ title: "The course", amount: 14_000, opens: course.opens });
  await asha.buy(course);
  const page = await meera.get(whole.url);
  expect(page.text).toContain("Nobody has to pay it here.");
  expect(page.html).not.toContain("/pakshi/subscriptions/");
});

it("shows a further payment only while a Mauritian course has another instalment", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({ ...course, currency: "MUR" });
  await site.advance(29 * day);
  const second = linkIn(site);
  expect((await asha.get(second)).text).toContain("10 May 2027");
  await asha.payAt(second);
  await site.advance(30 * day);
  const last = linkIn(site);
  const restore = await site.backUp();
  await restore();
  await site.hourly();
  const page = await asha.get(last);
  expect(page.text).toContain("MUR 50.00");
  expect(page.text).toContain("3 payments in all");
  expect(page.text).not.toContain("10 June 2027");
  const beforeReminder = site.emails.length;
  await site.advance(2 * day);
  expect(site.emails.slice(beforeReminder)).toMatchObject([{ to: "asha@home.example" }]);
  expect(linkIn(site)).toBe(last);
  await asha.payAt(last);
  const delivered = site.emails.length;
  await site.advance(60 * day);
  expect(site.emails.slice(delivered)).toEqual([]);
  expect(await asha.plans()).toMatchObject([{ parts: { paid: 3, of: 3 }, renewal: "paid" }]);
  expect(await site.bank.payments()).toHaveLength(3);
});

it("takes the last of two payments without asking to save another card after a decline", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({ ...course, times: 2 });
  await site.bank.feel({ charges: "declined" });
  await site.advance(32 * day);
  const link = linkIn(site);
  const page = await asha.get(link);
  expect(page.text).toContain("£50.00");
  expect(page.text).not.toContain("10 May 2027");
  await asha.payAt(link);
  expect(await site.bank.checkouts()).toMatchObject([{ saves: true }, { saves: false }]);
  await site.advance(60 * day);
  expect(await asha.plans()).toMatchObject([{ parts: { paid: 2, of: 2 }, renewal: "paid" }]);
  expect(await site.bank.payments()).toHaveLength(2);
});
