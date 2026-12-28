import { expect, it } from "vitest";

import { browserOf } from "../people.ts";
import { april, openScheduledSchool } from "../schedules.ts";
import { day, openSite, type TestSite } from "../site.ts";
import { askedEarly, at, charged, club, eventsOf, silver } from "../subscriptions.ts";

const subjects = (site: TestSite) => site.emails.map(({ subject }) => subject);
const nothingYet = "nothing is charged until we can";

async function openClub() {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  const [plan] = await asha.plans();
  if (!plan) throw new Error("No membership");
  site.emails.length = 0;
  site.retireProvider("pretend");
  return { site, asha, plan };
}

it("shows a plan as automatic while the keys are missing, and offers only to stop it", async () => {
  const { site, asha, plan } = await openClub();
  const page = await asha.get(plan.manageUrl);
  expect(page.status).toBe(200);
  expect(page.text).toContain("It is paid until 10 April 2027.");
  expect(page.text).toContain("The next payment of £12.00 is due on 10 April 2027.");
  expect(page.text).toContain(nothingYet);
  expect(page.text).toContain("Stop the subscription");
  expect(page.text).not.toMatch(/a link|another|Pay £/u);
  expect(await asha.plans()).toMatchObject([{ renewal: "automatic" }]);
  expect(await site.staff("money.membership", { id: plan.id })).toMatchObject({
    renewal: "automatic",
    next: { what: "charge", at: april, by: "pakshi" },
    card: "Pretend 4242",
  });
  for (const other of ["card", "authorize", "link"])
    expect((await asha.send(plan.manageUrl, [["do", other]])).status).toBeLessThan(400);
  site.reconnectProvider("pretend");
  expect((await asha.get(plan.manageUrl)).text).toContain(
    "£12.00 will be charged on 10 April 2027 with Pretend 4242.",
  );
});

it("keeps a plan stopped after the keys are back, with one payment and the whole paid month", async () => {
  const { site, asha, plan } = await openClub();
  await asha.send(plan.manageUrl, [["do", "stop"]]);
  await site.settleDown();
  const { text } = await asha.get(plan.manageUrl);
  expect(text).toContain("It ends on 10 April 2027. Nothing more will be charged.");
  expect(text).not.toContain(nothingYet);
  await site.advance(day);
  site.reconnectProvider("pretend");
  await site.advanceTo(april - 60_000);
  expect(await asha.plans()).toMatchObject([{ renewal: "off" }]);
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advanceTo(at("2027-05-11T09:00"));
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await charged(site)).toEqual([1200]);
  expect(await site.bank.charges()).toEqual([]);
  expect(subjects(site)).toEqual(['You stopped "The club"']);
});

it("charges once, by card, if the keys come back after the due day", async () => {
  const { site, asha, plan } = await openClub();
  await site.advanceTo(april + day);
  const { text } = await asha.get(plan.manageUrl);
  expect(text).toContain(nothingYet);
  expect(text).not.toContain("Without a payment");
  expect(await charged(site)).toEqual([1200]);
  expect(await site.has("asha", "videos")).toBe(true);
  site.reconnectProvider("pretend");
  await site.advance(day);
  expect(await charged(site)).toEqual([1200, 1200]);
  expect(await asha.plans()).toMatchObject([
    { renewal: "automatic", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
  expect(subjects(site)).toEqual(["Your receipt: The club"]);
});

it("returns a debit that was on its way when the buyer stopped without the keys", async () => {
  const { site, asha } = await askedEarly(silver, 3);
  const [plan] = await asha.plans();
  const url = plan?.manageUrl ?? "";
  site.emails.length = 0;
  site.retireProvider("pretend");
  const { text } = await asha.get(url);
  expect(text).toContain("Your bank needs some time for it.");
  expect(text).not.toContain(nothingYet);
  await asha.send(url, [["do", "stop"]]);
  await site.advanceTo(april + 4 * day);
  site.reconnectProvider("pretend");
  await site.advance(2 * day);
  expect(await charged(site)).toEqual([1200, 1200]);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 1200 }]);
  expect(eventsOf(site)).not.toContain("subscription.renewed");
  expect(subjects(site)).not.toContain("Time to pay: Silver");
  expect(await site.has("asha", "videos")).toBe(false);
});

it("stops a provider's own schedule once the keys are back", async () => {
  const { site, asha, bank, join } = await openScheduledSchool();
  const plan = await join();
  site.retireProvider("pretend");
  await asha.send(plan.manageUrl, [["do", "stop"]]);
  await site.settleDown();
  const { status, text } = await asha.get(plan.manageUrl);
  expect(status).toBe(200);
  expect(text).toContain("it ends on 10 April 2027");
  await site.advance(day);
  expect(bank.stopped.size).toBe(0);
  site.reconnectProvider("pretend");
  await site.advance(day);
  expect(bank.stopped.has(`series-${plan.id}`)).toBe(true);
  expect(await asha.plans()).toMatchObject([{ renewal: "off" }]);
  expect(await charged(site)).toEqual([1200]);
});
