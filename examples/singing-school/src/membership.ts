import { inCurrency, requireBuyer } from "./buyers";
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

/** Joins, and also changes between the month and the year. */
export async function startMembership(every: "month" | "year") {
  const { paysIn } = await requireBuyer();
  const { monthInr, monthGbp, yearInr, yearGbp } = await site.data.teaching.get();
  return site.payments.start({
    title: every === "month" ? "Membership by the month" : "Membership by the year",
    amount:
      every === "month"
        ? inCurrency(paysIn, { inr: monthInr, gbp: monthGbp })
        : inCurrency(paysIn, { inr: yearInr, gbp: yearGbp }),
    every,
    opens: { courses: "all" },
    returnTo: "/you",
  });
}

/** The courses that a new member gets their money back for. */
export async function recentPurchases(accountId: string) {
  const { items } = await site.data.purchases.list({
    where: {
      accountId,
      createdAt: { gte: hoursAfter(site.now(), -24 * DAYS_TO_CHANGE_YOUR_MIND) },
    },
    include: { course: true },
    limit: 100,
  });
  return items;
}
