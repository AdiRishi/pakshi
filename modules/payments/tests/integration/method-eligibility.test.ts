import { expect, it } from "vitest";

import type { MandateMethod } from "../../src/provider/index.ts";
import { browserOf } from "../people.ts";
import { money, openSite } from "../site.ts";
import { at, charged, club, linkIn } from "../subscriptions.ts";

it("asks the student to pay Rs 1,500 when the saved method cannot authorize another debit", async () => {
  let enabled = false;
  const site = await openSite({
    bankIs: {
      renewals: {
        kind: "automatic",
        most: null,
        savesForNothing: true,
        takesHours: () => 0,
        allowsCharge: ({ amount }) => enabled || amount.currency === "GBP",
      },
    },
  });
  const asha = browserOf(site, "asha");
  await asha.buy({ ...club, title: "Singing school", currency: "MUR", amount: 150_000 });
  expect(await asha.plans()).toMatchObject([{ amount: money(150_000, "MUR"), renewal: "by_link" }]);
  enabled = true;
  await site.advanceTo(at("2027-04-11T08:00"));
  expect(await charged(site)).toEqual([150_000]);
  expect(await asha.plans()).toMatchObject([{ paidUntil: { $date: "2027-04-10T08:00:00.000Z" } }]);
  await asha.payAt(linkIn(site));
  expect(await charged(site)).toEqual([150_000, 150_000]);
  expect(await asha.plans()).toMatchObject([
    { renewal: "automatic", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
});

it("registers the selected mandate and never reuses a card checkout for UPI", async () => {
  const registrations = new Map<string, MandateMethod | undefined>();
  const site = await openSite({
    bankIs: (bank) => ({
      renewals: {
        kind: "automatic",
        most: null,
        savesForNothing: false,
        takesHours: () => 37,
        mandateMethods: ["card", "upi"],
      },
      open: (checkout) => {
        registrations.set(checkout.id, checkout.mandateMethod);
        return bank.open(checkout);
      },
    }),
  });
  const asha = browserOf(site, "asha");
  const { url } = await asha.start({ ...club, currency: "INR", amount: 49_900 });
  const card = asha.checkoutIn(await asha.agree(url));
  if (!card) throw new Error("No card checkout");
  expect(registrations.get(card)).toBe("card");
  const upi = asha.checkoutIn(await asha.agree(url, { mandateMethod: "upi" }));
  if (!upi) throw new Error("No UPI checkout");
  expect(upi).not.toBe(card);
  expect(registrations.get(upi)).toBe("upi");
  await site.bank.pay(upi);
  await asha.get(`${new URL(url).pathname}/back`);
  expect(await asha.plans()).toMatchObject([{ renewal: "automatic" }]);
});

it("refuses a mandate request that the provider did not offer", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const { url } = await asha.start(club);
  expect(asha.checkoutIn(await asha.agree(url, { mandateMethod: "upi" }))).toBeNull();
  expect(await site.bank.checkouts()).toEqual([]);
});

it("keeps the newer mandate when the previous setup succeeds late", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  const [plan] = await asha.plans();
  if (!plan) throw new Error("No membership");
  const change = async () => {
    const page = await asha.send(plan.manageUrl, [["do", "card"]]);
    const id = asha.checkoutIn(page);
    if (!id) throw new Error("No setup page");
    return id;
  };
  const old = await change();
  const current = await change();
  const back = `${new URL(plan.manageUrl).pathname}/back`;
  await site.bank.pay(current);
  await asha.get(back);
  await site.bank.pay(old);
  await asha.get(back);
  await site.advanceTo(at("2027-04-11T09:00"));
  expect(await site.bank.charges()).toMatchObject([
    { method: `card-of-${current}`, minorUnits: 1200 },
  ]);
});
