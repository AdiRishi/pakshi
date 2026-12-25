import { money, type Money } from "pakshi";

import { inCurrency, settleCurrency, type Pays } from "./buyers";
import { site } from "./site";
import { hoursAfter } from "./when";

export const DAYS_TO_CHANGE_YOUR_MIND = 14;
export const FREE_CLASSES_A_MONTH = 2;

/** Until when the visitor is a member. `null` for somebody who isn't, and no end while it renews. */
export async function readMembership() {
  if (!(await site.access.has("courses", "all"))) return null;
  const [plan] = await site.payments.subscriptions();
  return { plan: plan ?? null, ends: plan?.renewal === "off" ? plan.paidUntil : null };
}

export type Membership = Awaited<ReturnType<typeof readMembership>>;

export const isMemberAt = (membership: Membership, moment: Date) =>
  membership !== null && (membership.ends === null || moment < membership.ends);

/** What the visitor bought a few days ago. Its price comes off their first payment as a member. */
async function listRecentCourses(paysIn: Pays) {
  const from = hoursAfter(site.now(), -24 * DAYS_TO_CHANGE_YOUR_MIND);
  const payments = await Array.fromAsync(site.payments.all({ from }));
  return payments.filter(
    ({ status, opens, subscription, amount }) =>
      status === "paid" && opens && !subscription && amount.currency === paysIn,
  );
}

const takeOff = (price: Money<Pays>, paid: Money<Pays>) =>
  paid.minor < price.minor ? money.subtract(price, paid) : money(0, price.currency);

/** What the month and the year cost this visitor, and what the first one costs. */
export async function offerMembership(paysIn: Pays) {
  const [{ monthInr, monthGbp, yearInr, yearGbp }, recentCourses] = await Promise.all([
    site.data.teaching.get(),
    listRecentCourses(paysIn),
  ]);
  const offer = (price: Money<Pays>) => ({
    price,
    first: recentCourses.reduce((rest, { amount }) => takeOff(rest, amount), price),
  });
  return {
    recentCourses: recentCourses.map(({ title }) => title),
    month: offer(inCurrency(paysIn, { inr: monthInr, gbp: monthGbp })),
    year: offer(inCurrency(paysIn, { inr: yearInr, gbp: yearGbp })),
  };
}

/** Joins, and also changes between the month and the year. */
export async function startMembership(every: "month" | "year") {
  const { price, first } = (await offerMembership(await settleCurrency()))[every];
  return site.payments.start({
    title: every === "month" ? "Membership by the month" : "Membership by the year",
    amount: price,
    first,
    every,
    opens: { courses: "all" },
    returnTo: "/you",
  });
}
