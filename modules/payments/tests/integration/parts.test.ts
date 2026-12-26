import { expect, it } from "vitest";

import { browserOf, listOf } from "../people.ts";
import { day, openSite } from "../site.ts";

const course = {
  title: "The course",
  every: "month",
  times: 3,
  amount: 5000,
  opens: { videos: "all" },
} as const;

it("charges the parts of a price, and then it is theirs for good", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const page = await asha.get((await asha.start(course)).url);
  expect(page.text).toContain("That is 3 payments in all.");
  await asha.buy(course);
  expect(await asha.plans()).toMatchObject([{ renewal: "automatic", parts: { paid: 1, of: 3 } }]);
  expect(site.emails.at(-1)?.text).toContain("This was payment 1 of 3. It is paid until");

  await site.advance(400 * day);
  expect((await site.bank.payments()).map(({ minorUnits }) => minorUnits)).toEqual([
    5000, 5000, 5000,
  ]);
  const [plan] = await asha.plans();
  expect(plan).toMatchObject({ renewal: "paid", parts: { paid: 3, of: 3 } });
  expect(site.emails.at(-1)?.text).toContain("This was the last of 3 payments.");
  expect(await site.has("asha", "videos")).toBe(true);
  expect(site.events.map(({ name }) => name)).not.toContain("subscription.ended");
  const manage = await asha.get(plan?.manageUrl ?? "");
  expect(manage.text).toContain("All 3 payments are made.");
  expect(manage.text).not.toContain("Stop the subscription");

  // They have it, so nobody asks them to pay again.
  const again = await asha.start(course);
  expect(again.url).not.toContain("/pakshi/pay/");
  expect(site.failures).toEqual([]);
});

it("ends at the end of what is paid if somebody stops after the first part", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(course);
  const [plan] = await asha.plans();
  await site.call("payments.cancel", { id: plan?.id ?? "" }, { visitor: asha.visitor });
  await site.advance(60 * day);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await site.bank.payments()).toHaveLength(1);
});

it("gives all parts back when what they paid for is cancelled", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  await guest.buy({
    title: "A stay",
    every: "week",
    times: 3,
    amount: 4000,
    creates: { stays: [{ name: "Asha" }] },
    email: "asha@home.example",
  });
  await site.advance(30 * day);
  const [stay] = await listOf(site, "stays");
  expect(stay).toMatchObject({ name: "Asha" });
  await site.call("payments.refund", {
    payment: null,
    record: { stays: stay?.id ?? "" },
    amount: null,
    keep: null,
    once: null,
  });
  await site.settleDown();
  expect((await site.bank.refunds()).map(({ minorUnits }) => minorUnits)).toEqual([
    4000, 4000, 4000,
  ]);
  expect(await listOf(site, "stays")).toEqual([]);
  expect(await guest.plans()).toEqual([]);
});

it("refuses parts of something that doesn't come back", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const gift = { title: "A gift", amount: 5000, times: 3 };
  await expect(asha.start(gift)).rejects.toMatchObject({ code: "invalid" });
  await expect(asha.start({ ...course, times: 1 })).rejects.toMatchObject({ code: "invalid" });
});
