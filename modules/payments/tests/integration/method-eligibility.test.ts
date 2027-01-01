import { expect, it } from "vitest";

import type { MandateMethod } from "../../src/provider/index.ts";
import { browserOf, inputsIn } from "../people.ts";
import { minute, money, openSite } from "../site.ts";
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
  const [plan] = await asha.plans();
  expect(plan).toMatchObject({ amount: money(150_000, "MUR"), renewal: "by_link" });
  const page = await asha.get(plan?.manageUrl ?? "");
  expect(page.text).toContain("We'll email you a link.");
  expect(page.text).not.toContain("card");
  enabled = true;
  await site.advanceTo(at("2027-04-11T08:00"));
  expect(await charged(site)).toEqual([150_000]);
  expect(await asha.plans()).toMatchObject([{ paidUntil: { $date: "2027-04-10T08:00:00.000Z" } }]);
  const due = await asha.get(plan?.manageUrl ?? "");
  expect(due.text).toContain("Nothing is charged until you approve it.");
  expect(due.text).toContain("Without a payment, it ends on 17 April 2027.");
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

it("tells the buyer how much the bank may give each time, and keeps their choice of UPI", async () => {
  const site = await openSite({
    bankIs: {
      renewals: {
        kind: "automatic",
        most: null,
        savesForNothing: false,
        takesHours: () => 37,
        mandateMethods: ["card", "upi"],
        mandateYears: 10,
      },
    },
  });
  const asha = browserOf(site, "asha");
  const joining = { ...club, currency: "INR", amount: 49_900, first: money(60_000, "INR") };
  const { url } = await asha.start(joining);
  const page = await asha.get(url);
  expect(page.text).toContain("up to ₹600 at a time, for 10 years at most");
  const chosen = 'input[type="radio"][name="mandateMethod"][checked]';
  expect(await inputsIn(page.html, chosen)).toEqual([["mandateMethod", "card"]]);
  await site.advance(2 * 60 * minute);
  // The amounts are too old by now, so the page asks once more.
  const again = await asha.press(url, page, { mandateMethod: "upi" });
  expect(again.text).toContain("The numbers have changed");
  expect(await inputsIn(again.html, chosen)).toEqual([["mandateMethod", "upi"]]);
  expect(again.text).toContain("up to ₹600 at a time, for 10 years at most");
  await asha.payAt(url, { page: again, answers: { mandateMethod: "upi" } });
  const { items } = await site.staff("money.memberships", {
    search: null,
    show: "running",
    cursor: null,
  });
  expect(await site.staff("money.membership", { id: items[0]?.id ?? "" })).toMatchObject({
    card: "Pretend UPI",
    consent: { most: money(60_000, "INR") },
  });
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
