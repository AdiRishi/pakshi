import { expect, it } from "vitest";

import { browserOf } from "../people.ts";
import { money, openSite } from "../site.ts";
import { at, charged, club, linkIn } from "../subscriptions.ts";

it("asks the student to pay Rs 1,500 when the saved method cannot authorize another debit", async () => {
  const site = await openSite({
    bankIs: {
      renewals: {
        kind: "automatic",
        most: null,
        savesForNothing: true,
        takesHours: () => 0,
        allowsCharge: ({ amount }) => amount.currency === "GBP",
      },
    },
  });
  const asha = browserOf(site, "asha");
  await asha.buy({ ...club, title: "Singing school", currency: "MUR", amount: 150_000 });
  expect(await asha.plans()).toMatchObject([{ amount: money(150_000, "MUR"), renewal: "by_link" }]);
  await site.advanceTo(at("2027-04-11T08:00"));
  expect(await charged(site)).toEqual([150_000]);
  expect(await asha.plans()).toMatchObject([{ paidUntil: { $date: "2027-04-10T08:00:00.000Z" } }]);
  await asha.payAt(linkIn(site));
  expect(await charged(site)).toEqual([150_000, 150_000]);
  expect(await asha.plans()).toMatchObject([
    { renewal: "by_link", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
});
