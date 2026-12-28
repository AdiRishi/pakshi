import { expect, it } from "vitest";

import { browserOf } from "../people.ts";
import { day, openSite, type TestSite } from "../site.ts";

const fault = `CREATE TRIGGER fault BEFORE UPDATE OF state ON payments WHEN NEW.state = 'paid'
  BEGIN SELECT RAISE(ABORT, 'a fault'); END`;

/** Asha's money has arrived, and a fault in Pakshi stops everything that would write it down. */
async function openBroken() {
  const site = await openSite();
  await site.rows(fault);
  const asha = browserOf(site, "asha");
  const { id, url } = await asha.start({
    title: "The course",
    amount: 5000,
    opens: { videos: "all" },
  });
  const back = await asha.payAt(url);
  return { site, asha, id, back };
}
const alertsOf = async (site: TestSite) =>
  (await site.staff("money.alerts", {})).map(({ payment, isUncounted }) => ({
    payment,
    isUncounted,
  }));

it("tells staff of money that couldn't be counted, and counts it once that works", async () => {
  const { site, id, back } = await openBroken();
  expect(back.status).toBe(200);
  expect(await alertsOf(site)).toEqual([{ payment: id, isUncounted: true }]);

  await site.rows("DROP TRIGGER fault");
  await site.advance(day);
  expect(await alertsOf(site)).toEqual([]);
  expect(await site.has("asha", "videos")).toBe(true);
  expect(await site.bank.refunds()).toEqual([]);
});

it("lets nobody pay a second time what has arrived already", async () => {
  const { site, asha, id, back } = await openBroken();
  expect(back.text).toContain("We have your payment");
  const again = await asha.start({ title: "The course", amount: 5000, opens: { videos: "all" } });
  const page = await asha.get((await asha.get(again.url)).location ?? "");
  expect(page.text).toContain("please don't pay again");
  // Studio has no link to send, and staff can't write the same money down.
  expect(await site.staff("money.payment", { id })).toMatchObject({ link: null });
  const today = new Date(site.now()).toISOString().slice(0, 10);
  const cash = { payment: id, way: "cash", day: today, buyer: null } as const;
  await expect(site.staff("money.record", cash)).rejects.toMatchObject({ code: "condition" });
});

it("lets staff give money back that couldn't be counted", async () => {
  const { site, id } = await openBroken();
  await site.staff("money.give_back", { payment: id });
  await site.settleDown();
  expect((await site.bank.refunds()).map(({ minorUnits }) => minorUnits)).toEqual([5000]);
  expect(await alertsOf(site)).toEqual([]);
  expect(await site.has("asha", "videos")).toBe(false);
});

it("doesn't call the bank silent once it has said that the money is there", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const { id, url } = await asha.start({ title: "The course", amount: 5000 });
  await site.bank.pay(asha.checkoutIn(await asha.agree(url)) ?? "");
  await site.bank.feel({ answers: false });
  await asha.get(`${new URL(url).pathname}/back`);
  for (let looks = 1; looks < 5; looks += 1) await site.staff("money.look_again", { payment: id });
  expect(await site.staff("money.payment", { id })).toMatchObject({
    isUnsure: true,
    alerts: [{ isUncounted: false }],
  });

  await site.rows(fault);
  await site.bank.feel({ answers: true });
  await site.staff("money.look_again", { payment: id });
  expect(await site.staff("money.payment", { id })).toMatchObject({
    isUnsure: false,
    mayBePaid: true,
    isOpen: false,
    alerts: [{ isUncounted: true }],
  });
});
