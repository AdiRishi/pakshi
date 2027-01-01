import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { browserOf } from "../people.ts";
import { day, money, openSite } from "../site.ts";
import { at, charged, club, linkIn } from "../subscriptions.ts";

const april = at("2027-04-10T08:00");
const lessons = { ...club, title: "Tabla lessons", currency: "INR", amount: 49_900 } as const;
const button = "Email me the link";

/** A bank like Razorpay's: it is asked 37 hours ahead, and keeps no card without a payment. */
async function openTablaSchool() {
  const forgotten: string[] = [];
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
      forget: ({ reference }) => Effect.sync(() => void forgotten.push(reference)),
    },
  });
  const asha = browserOf(site, "asha");
  await asha.buy(lessons);
  const [plan] = await asha.plans();
  if (!plan) throw new Error("No lessons");
  const [first] = await site.bank.checkouts();
  const ask = (who = asha) => who.send(plan.manageUrl, [["do", "link"]]);
  const paidUntil = async () => (await asha.plans())[0]?.paidUntil.$date;
  return { site, asha, plan, ask, paidUntil, forgotten, mandate: `card-of-${first?.id}` };
}

it("lets the buyer of a restored plan go on by link, and pays for the month after the paid one", async () => {
  const { site, asha, plan, ask, paidUntil, forgotten, mandate } = await openTablaSchool();
  const restore = await site.backUp();
  await restore();
  const page = await asha.get(plan.manageUrl);
  expect(page.text).toContain("We can email you a link for the next payment on 7 April 2027.");
  expect(page.text).toContain(button);

  site.emails.length = 0;
  await ask();
  await ask();
  expect(await asha.plans()).toMatchObject([{ renewal: "by_link" }]);
  await site.advanceTo(april - 3 * day - 60_000);
  expect(site.emails).toEqual([]);
  expect(forgotten).toEqual([mandate]);
  await site.advanceTo(april - 3 * day);
  expect(site.emails.map(({ subject }) => subject)).toEqual(["Time to pay: Tabla lessons"]);
  expect(await charged(site)).toEqual([49_900]);
  expect(await paidUntil()).toBe("2027-04-10T08:00:00.000Z");

  await asha.payAt(linkIn(site), { answers: { mandateMethod: "upi" } });
  expect(await charged(site)).toEqual([49_900, 49_900]);
  expect(await site.bank.charges()).toEqual([]);
  // Paying there is a new approval, with the method that the buyer chose now.
  expect(await asha.plans()).toMatchObject([
    { renewal: "automatic", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
  await site.advanceTo(at("2027-05-10T09:00"));
  const [charge, ...others] = await site.bank.charges();
  expect(others).toEqual([]);
  expect(charge?.method).toMatch(/^upi-of-/u);
});

it("ends with the paid month if the buyer doesn't pay the link that they asked for", async () => {
  const { site, ask } = await openTablaSchool();
  const restore = await site.backUp();
  await restore();
  await ask();
  await site.advanceTo(april + 7 * day - 1);
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advanceTo(april + 7 * day);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await charged(site)).toEqual([49_900]);
});

it("counts a month that the bank took after the backup before it offers the next link", async () => {
  const { site, asha, plan, ask, paidUntil } = await openTablaSchool();
  await site.advanceTo(april - 2 * day);
  const restore = await site.backUp();
  await site.advanceTo(april);
  expect(await charged(site)).toEqual([49_900, 49_900]);
  await restore();
  site.emails.length = 0;
  await ask();
  await site.settleDown();
  expect(await paidUntil()).toBe("2027-05-10T08:00:00.000Z");
  expect((await asha.get(plan.manageUrl)).text).toContain("due on 10 May 2027");
  expect(site.emails.map(({ subject }) => subject)).not.toContain("Time to pay: Tabla lessons");
  await site.advanceTo(at("2027-05-07T08:00"));
  await asha.payAt(linkIn(site));
  expect(await charged(site)).toEqual([49_900, 49_900, 49_900]);
  expect(await paidUntil()).toBe("2027-06-10T08:00:00.000Z");
  expect(await site.bank.refunds()).toEqual([]);
});

it("asks for no second payment while the bank still has the first one", async () => {
  const { site, asha, plan, ask, paidUntil } = await openTablaSchool();
  await site.bank.feel({ chargeDays: 3 });
  await site.advanceTo(april - 2 * day);
  const restore = await site.backUp();
  await site.advanceTo(april - day);
  expect(await site.bank.charges()).toHaveLength(1);
  await restore();
  site.emails.length = 0;
  await ask();
  await site.settleDown();
  const { text } = await asha.get(plan.manageUrl);
  expect(text).toContain("Your bank needs some time for it.");
  expect(text).not.toContain(button);
  expect(site.emails).toEqual([]);
  await site.advanceTo(april + 3 * day);
  expect(await charged(site)).toEqual([49_900, 49_900]);
  expect(await paidUntil()).toBe("2027-05-10T08:00:00.000Z");
  expect(await asha.plans()).toMatchObject([{ renewal: "held" }]);
});

it("takes the request only from the buyer, on a page that everybody else can only read", async () => {
  const { site, asha, plan, ask } = await openTablaSchool();
  const restore = await site.backUp();
  await restore();
  const signedOut = browserOf(site, null, "somebody");
  expect((await signedOut.get(plan.manageUrl)).text).toContain("Sign in");
  for (const other of [browserOf(site, "ben"), signedOut]) {
    expect((await other.get(plan.manageUrl)).text).not.toContain(button);
    await ask(other);
    await other.send(plan.manageUrl, [["do", "card"]]);
    await other.send(plan.manageUrl, [["do", "authorize"]]);
  }
  await expect(site.staff("money.go_on", { membership: plan.id })).rejects.toMatchObject({
    code: "condition",
  });
  expect(await asha.plans()).toMatchObject([{ renewal: "held" }]);
  await ask();
  const { story } = await site.staff("money.membership", { id: plan.id });
  expect(await asha.plans()).toMatchObject([{ id: plan.id, renewal: "by_link" }]);
  expect(story.at(-1)).toMatchObject({
    at: site.now(),
    words: expect.stringMatching(/buyer.*asked.*link/u),
  });
});

it("lets the buyer stop a held plan while the merchant's keys are missing, and asks for nothing", async () => {
  const { site, asha, plan, ask } = await openTablaSchool();
  const restore = await site.backUp();
  await restore();
  site.retireProvider("pretend");
  const page = await asha.get(plan.manageUrl);
  expect(page.status).toBe(200);
  expect(page.text).toContain("It is paid until 10 April 2027.");
  expect(page.text).not.toContain(button);
  await ask();
  expect(await asha.plans()).toMatchObject([{ renewal: "held" }]);
  await asha.send(plan.manageUrl, [["do", "stop"]]);
  expect(await asha.plans()).toMatchObject([{ renewal: "off", amount: money(49_900, "INR") }]);
});
