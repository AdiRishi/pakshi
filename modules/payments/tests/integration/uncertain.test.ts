import { expect, it } from "vitest";

import { browserOf } from "../people.ts";
import { day, minute, money, openSite, type TestSite } from "../site.ts";

const email = "asha@home.example";

/** Asha has paid on the page of the bank, and since then the bank answers nobody. */
async function paidInSilence() {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ title: "Pottery class", amount: 1200, email });
  await site.bank.pay(guest.checkoutIn(await guest.agree(url)) ?? "");
  await site.bank.feel({ answers: false });
  await guest.get(`${new URL(url).pathname}/back`);
  return { site, id };
}
const cash = (site: TestSite, payment: string, checked?: boolean) =>
  site.staff("money.record", {
    payment,
    way: "cash",
    day: new Date(site.now()).toISOString().slice(0, 10),
    buyer: null,
    ...(checked !== undefined && { checked }),
  });
const unresolved = async (site: TestSite) =>
  (await site.staff("money.payments", { search: "", show: "unresolved", cursor: null })).items;

it("takes no cash for a class that may be paid online, and finds the online payment", async () => {
  const { site, id } = await paidInSilence();
  await expect(cash(site, id)).rejects.toMatchObject({ code: "invalid", fields: ["checked"] });
  expect(await unresolved(site)).toMatchObject([{ id, isUnsure: true }]);
  expect(await site.staff("money.prepare_record", { payment: id })).toMatchObject({
    unsureAt: "pretend",
  });

  await site.bank.feel({ answers: true });
  await site.staff("money.look_again", { payment: id });
  await site.settleDown();
  expect(await site.staff("money.payment", { id })).toMatchObject({
    standing: "paid",
    isUnsure: false,
    byHand: null,
    attempts: [{ state: "paid", silentSince: null, provider: "pretend", amount: money(1200) }],
  });
  expect(await unresolved(site)).toEqual([]);
  expect(await site.bank.payments()).toHaveLength(1);
  expect(await site.bank.refunds()).toEqual([]);
});

it("takes the cash once staff have looked at the provider, and returns what comes all the same", async () => {
  const { site, id } = await paidInSilence();
  await cash(site, id, true);
  expect(await site.staff("money.payment", { id })).toMatchObject({
    standing: "paid",
    byHand: "cash",
    story: expect.arrayContaining([
      expect.objectContaining({ words: expect.stringContaining("Mira looked at pretend") }),
    ]),
  });
  await site.bank.feel({ answers: true });
  await site.advance(day);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 1200, why: "refund" }]);
  expect(await site.staff("money.payment", { id })).toMatchObject({
    standing: "paid",
    left: money(1200),
  });
});

it("doesn't call a renewal money on its way while nobody knows whether the card was charged", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({ title: "The club", every: "month", amount: 1200, opens: { videos: "all" } });
  await site.bank.feel({ answers: false });
  await site.advance(31 * day);
  const [renewal] = await unresolved(site);
  expect(renewal).toMatchObject({ title: "The club", isUnsure: true, link: null });
  const id = renewal?.id ?? "";
  await expect(cash(site, id)).rejects.toMatchObject({ code: "condition" });

  await site.bank.feel({ answers: true });
  await site.staff("money.look_again", { payment: id });
  await site.staff("money.look_again", { payment: id });
  await site.advance(day);
  expect(await site.bank.charges()).toHaveLength(1);
  expect(await site.staff("money.payment", { id })).toMatchObject({
    standing: "paid",
    isUnsure: false,
    agreed: null,
    period: { from: Date.parse("2027-04-10T08:00:00Z"), until: Date.parse("2027-05-10T08:00:00Z") },
    attempts: [{ kind: "charge", state: "paid" }],
  });
});

it("shows what the buyer agreed to, beside the price that applies now", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const club = {
    title: "The club",
    every: "month",
    amount: 1200,
    opens: { videos: "all" },
  } as const;
  const startedAt = site.now();
  const { id, url } = await asha.start(club);
  expect(asha.checkoutIn(await asha.agree(url))).not.toBeNull();
  await site.advance(minute);
  expect(await asha.start({ ...club, amount: 1500 })).toMatchObject({ id });
  expect(await site.staff("money.payment", { id })).toMatchObject({
    startedAt,
    amount: money(1500),
    agreed: {
      at: startedAt,
      by: { email },
      title: "The club",
      price: money(1200),
      every: "month",
      most: money(1200),
    },
  });

  const acceptedAt = site.now();
  await asha.payAt(url);
  expect(await site.staff("money.payment", { id })).toMatchObject({
    standing: "paid",
    startedAt,
    amount: money(1500),
    agreed: {
      at: acceptedAt,
      by: { email },
      title: "The club",
      price: money(1500),
      every: "month",
      most: money(1500),
    },
  });
});

it("lists disputed payments, with what the bank took and when", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({ title: "Tea", amount: 300 });
  const course = await asha.buy({ title: "Pottery course", amount: 5000 });
  const paid = (await site.bank.payments()).find(({ minorUnits }) => minorUnits === 5000);
  await site.bank.takeBack(paid?.reference ?? "", "dispute", 5000);
  await site.advance(day);
  const asked = { search: "", show: "disputed", cursor: null } as const;
  expect((await site.staff("money.payments", asked)).items).toMatchObject([{ id: course }]);
  expect(await site.staff("money.payment", { id: course })).toMatchObject({
    refunds: [{ amount: money(5000), provider: "pretend", doneAt: expect.any(Number) }],
  });
});
