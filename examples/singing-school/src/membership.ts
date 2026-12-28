import { money, type Money } from "pakshi";

import { type Buyer, readPrices, settleCurrency, type Pays } from "./buyers";
import { site } from "./site";
import { hoursAfter } from "./when";

export const DAYS_TO_CHANGE_YOUR_MIND = 14;

/** Until when the visitor is a member. `null` for somebody who isn't, and no end while it renews. */
export async function readMembership() {
  if (!(await site.access.has("courses", "all"))) return null;
  const [plan] = await site.payments.subscriptions();
  const isEnding = plan && ["off", "stopping", "held"].includes(plan.renewal);
  const ends = isEnding ? plan.paidUntil : null;
  return { plan: plan ?? null, ends };
}

export type Membership = Awaited<ReturnType<typeof readMembership>>;

export const isMemberAt = (membership: Membership, moment: Date) =>
  membership !== null && (membership.ends === null || moment < membership.ends);

/** What the visitor bought a few days ago. Its price comes off their first payment as a member. */
async function listRecentCourses() {
  const from = hoursAfter(site.now(), -24 * DAYS_TO_CHANGE_YOUR_MIND);
  const payments = await Array.fromAsync(site.payments.all({ from }));
  return payments.filter(
    ({ status, opens, subscription }) => status === "paid" && opens && !subscription,
  );
}

const takeOff = (price: Money<Pays>, paid: Money<Pays>) =>
  paid.minorUnits < price.minorUnits ? money.subtract(price, paid) : money.zero(price.currency);

/** What the month and the year cost this visitor, and what the first one costs. */
export async function offerMembership(currency: Pays) {
  const [{ month, year }, courses] = await Promise.all([readPrices(currency), listRecentCourses()]);
  const recentCourses = courses.filter(({ amount }) => amount.currency === month.currency);
  const offer = (price: Money<Pays>) => ({
    price,
    first: recentCourses.reduce((rest, { amount }) => takeOff(rest, amount), price),
  });
  return {
    recentCourses: recentCourses.map(({ title }) => title),
    month: offer(month),
    year: offer(year),
  };
}

/** Joins, and also changes between the month and the year. */
export async function startMembership(buyer: Buyer, every: "month" | "year") {
  const currency = await settleCurrency(buyer);
  const { first } = (await offerMembership(currency))[every];
  return site.payments.start({
    title: every === "month" ? "Membership by the month" : "Membership by the year",
    price: { teaching: true, field: every },
    currency,
    first,
    every,
    opens: { courses: "all" },
    returnTo: "/you",
  });
}
