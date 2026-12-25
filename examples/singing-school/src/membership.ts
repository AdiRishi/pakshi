import { inCurrency, requireBuyer } from "./buyers";
import { site } from "./site";
import { hoursAfter } from "./when";

export const DAYS_TO_CHANGE_YOUR_MIND = 14;
export const FREE_CLASSES_A_MONTH = 2;

/** Whether the visitor is a member then. Somebody who has stopped is one until the end of what they paid. */
export async function isMemberAt(moment: Date) {
  if (!(await site.access.has("courses", "all"))) return false;
  const [membership] = await site.payments.subscriptions();
  return membership?.renewal !== "off" || moment < membership.paidUntil;
}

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
