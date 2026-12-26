import { expect, it } from "vitest";

import { browserOf } from "../people.ts";
import { day, openSite, type TestSite } from "../site.ts";

/** Asha's money has arrived, and a fault in Pakshi stops everything that would write it down. */
async function openBroken() {
  const site = await openSite();
  await site.rows(`CREATE TRIGGER fault BEFORE UPDATE OF state ON payments WHEN NEW.state = 'paid'
    BEGIN SELECT RAISE(ABORT, 'a fault'); END`);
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

it("lets staff give money back that couldn't be counted", async () => {
  const { site, id } = await openBroken();
  await site.staff("money.give_back", { payment: id });
  await site.settleDown();
  expect((await site.bank.refunds()).map(({ minorUnits }) => minorUnits)).toEqual([5000]);
  expect(await alertsOf(site)).toEqual([]);
  expect(await site.has("asha", "videos")).toBe(false);
});
