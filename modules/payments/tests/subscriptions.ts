import { expect } from "vitest";

import { browserOf, checkBooks } from "./people.ts";
import { openSite, type TestSite } from "./site.ts";

/** Both books say the same, only so many refunds were made, and staff have nothing to look at. */
export const booksAgree = async (site: TestSite, refunds = 0) => {
  const { bank, ours } = await checkBooks(site);
  expect(ours).toEqual(bank);
  expect(await site.bank.refunds()).toHaveLength(refunds);
  expect(await site.staff("money.alerts", {})).toEqual([]);
  expect(site.failures).toEqual([]);
};
export const club = {
  title: "The club",
  every: "month",
  opens: { videos: "all" },
  amount: 1200,
} as const;
export const silver = { ...club, title: "Silver" } as const;
export const gold = {
  title: "Gold",
  every: "month",
  opens: { videos: "all", workshops: "all" },
  amount: 3000,
} as const;
/** Banks in India warn the buyer, so Pakshi asks for the money a day and a half ahead. */
export const warnsFirst = {
  renewals: { kind: "automatic", most: null, savesForNothing: false, takesHours: () => 37 },
} as const;

export const at = (text: string) => Date.parse(`${text}Z`);
export const eventsOf = (site: TestSite) => site.events.map(({ name }) => name);
export const charged = async (site: TestSite) =>
  (await site.bank.payments()).map(({ minorUnits }) => minorUnits).filter(Boolean);

/** The link to pay in the last email. */
export const linkIn = (site: TestSite) =>
  /https:\S+\/pakshi\/pay\/\w+/u.exec(site.emails.at(-1)?.text ?? "")?.[0] ?? "";

/** Pakshi has asked for the money of the next month, which begins on 10 April at 8:00. */
export async function askedEarly(plan: typeof silver | typeof gold, chargeDays = 2) {
  const site = await openSite({ bankIs: warnsFirst });
  const asha = browserOf(site, "asha");
  await asha.buy(plan);
  await site.bank.feel({ chargeDays });
  await site.advanceTo(at("2027-04-09T02:00"));
  expect(await charged(site)).toEqual([plan.amount]);
  expect(await site.bank.charges()).toHaveLength(1);
  return { site, asha };
}
