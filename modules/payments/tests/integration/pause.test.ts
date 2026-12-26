import { expect, it } from "vitest";

import { browserOf } from "../people.ts";
import { day, openSite, type TestSite } from "../site.ts";

const club = {
  title: "The club",
  every: "month",
  opens: { videos: "all" },
  amount: 1200,
} as const;
const amounts = async (site: TestSite) =>
  (await site.bank.payments()).map(({ minorUnits }) => minorUnits);
/** Midnight in London on a day that is so far ahead. */
const ahead = (site: TestSite, days: number) =>
  new Date(site.now() + days * day).toISOString().slice(0, 10);
const paidFor = (site: TestSite, plan: { paidUntil: { $date: string } } | undefined) =>
  (Date.parse(plan?.paidUntil.$date ?? "") - site.now()) / day;

it("keeps the paid time of a membership that takes a break, and charges nothing meanwhile", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.advance(10 * day);
  const [before] = await asha.plans();
  const left = paidFor(site, before);
  await site.staff("money.pause", { membership: before?.id ?? "", until: ahead(site, 60) });
  expect(await site.has("asha", "videos")).toBe(false);
  await site.settleDown();
  expect(site.emails.at(-1)?.subject).toBe("A break: The club");

  await site.advance(58 * day);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await amounts(site)).toEqual([1200]);
  await site.advance(2 * day);
  expect(await site.has("asha", "videos")).toBe(true);
  const [after] = await asha.plans();
  expect(after).toMatchObject({ pausedUntil: null, renewal: "automatic" });
  // It goes on in the morning of that day, and not at the hour when staff paused it.
  expect(paidFor(site, after)).toBeGreaterThan(left - 1.5);
  expect(paidFor(site, after)).toBeLessThanOrEqual(left);

  await site.advance(left * day);
  expect(await amounts(site)).toEqual([1200, 1200]);
  expect(site.failures).toEqual([]);
});

it("goes on earlier if staff end the break, and stops after it if the buyer wants that", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  const [before] = await asha.plans();
  const membership = before?.id ?? "";
  await site.staff("money.pause", { membership, until: ahead(site, 90) });
  await site.advance(5 * day);
  await site.staff("money.go_on", { membership });
  expect(await site.has("asha", "videos")).toBe(true);
  const [after] = await asha.plans();
  const late = Date.parse(after?.paidUntil.$date ?? "") - Date.parse(before?.paidUntil.$date ?? "");
  expect(late).toBe(5 * day);

  await site.staff("money.pause", { membership, until: ahead(site, 30) });
  await site.call("payments.cancel", { id: membership }, { visitor: asha.visitor });
  expect(await site.has("asha", "videos")).toBe(false);
  await site.advance(31 * day);
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advance(40 * day);
  expect(await asha.plans()).toEqual([]);
  expect(await amounts(site)).toEqual([1200]);
});

it("counts only the time that is left when somebody changes their plan during a break", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.advance(15 * day);
  const [plan] = await asha.plans();
  await site.staff("money.pause", { membership: plan?.id ?? "", until: ahead(site, 200) });
  await site.advance(3 * day);
  await asha.buy({
    ...club,
    title: "Gold",
    opens: { videos: "all", workshops: "all" },
    amount: 3000,
  });
  const [, upgrade = 0] = await amounts(site);
  // The bigger plan takes the rest of the month, which is about half, for the 18 that it costs more.
  expect(upgrade).toBeGreaterThan(850);
  expect(upgrade).toBeLessThan(1000);
  expect(await asha.plans()).toMatchObject([{ title: "Gold", pausedUntil: null }]);
  expect(await site.has("asha", "workshops")).toBe(true);
});

it("refuses a break while a payment is missing", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.bank.feel({ charges: "declined" });
  await site.advance(32 * day);
  const [plan] = await asha.plans();
  expect(plan?.lastPaymentFailed).toBe(true);
  await expect(
    site.staff("money.pause", { membership: plan?.id ?? "", until: ahead(site, 30) }),
  ).rejects.toThrow("paused now");
});
