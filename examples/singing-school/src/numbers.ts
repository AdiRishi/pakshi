import { money, type Money } from "pakshi";

import { site } from "./site";
import { hoursAfter, monthOf } from "./when";

const DAYS_WITHOUT_PRACTICE = 21;

type Amounts = readonly { amount: Money<"INR" | "GBP"> }[];

const sumRupees = (amounts: Amounts) =>
  amounts.reduce(
    (sum, { amount }) => (amount.currency === "INR" ? money.add(sum, amount) : sum),
    money.zero("INR"),
  );

const sumPounds = (amounts: Amounts) =>
  amounts.reduce(
    (sum, { amount }) => (amount.currency === "GBP" ? money.add(sum, amount) : sum),
    money.zero("GBP"),
  );

/** Reads everything once, and returns what one month in Chennai was like, such as "2027-01". */
export async function openBooks() {
  const [payments, moves] = await Promise.all([
    Array.fromAsync(site.system.payments.all()),
    Array.fromAsync(site.system.data.memberMoves.all()),
  ]);
  const refunds = payments.flatMap((payment) => payment.refunds);
  return (month: string) => {
    const movesIn = moves.filter(({ at }) => monthOf(at) === month);
    const arrived = payments.filter(({ paidAt }) => monthOf(paidAt) === month);
    const wentBack = refunds.filter(({ at }) => monthOf(at) === month);
    return {
      month,
      came: movesIn.filter(({ move }) => move === "Came").length,
      went: movesIn.filter(({ move }) => move === "Went").length,
      rupeesIn: sumRupees(arrived),
      rupeesBack: sumRupees(wentBack),
      poundsIn: sumPounds(arrived),
      poundsBack: sumPounds(wentBack),
    };
  };
}

/** Students with a course who opened no lesson and sent no homework for three weeks. */
export async function listQuietStudents() {
  const since = hoursAfter(site.now(), -24 * DAYS_WITHOUT_PRACTICE);
  const active = new Set<string>();
  for await (const { accountId } of site.system.data.progress.all({
    where: { updatedAt: { gte: since } },
  }))
    active.add(accountId);
  for await (const { accountId } of site.system.data.homework.all({
    where: { createdAt: { gte: since } },
  }))
    active.add(accountId);

  const quiet = [];
  for await (const { account, grants } of site.system.access.holders("courses")) {
    if (active.has(account.id) || grants[0].since > since) continue;
    const { items } = await site.system.data.progress.list({
      where: { accountId: account.id },
      orderBy: { updatedAt: "desc" },
      limit: 1,
    });
    quiet.push({
      name: account.name ?? account.email ?? account.phone ?? "",
      email: account.email,
      lastPractice: items[0]?.updatedAt ?? null,
    });
  }
  return quiet;
}
