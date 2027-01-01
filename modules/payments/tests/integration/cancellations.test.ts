import { deleteEntry, openDraft, publish, saveDraft } from "@repo/data";
import { dataModule } from "@repo/data/runtime";
import { assert, expect, it } from "vitest";

import { browserOf, createRecord, listOf } from "../people.ts";
import { day, definition, openSite } from "../site.ts";
import {
  booksAgree,
  club,
  silver,
  gold,
  warnsFirst,
  at,
  eventsOf,
  charged,
  linkIn,
  askedEarly,
} from "../subscriptions.ts";

it("goes on when the buyer changes their mind before the end", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  const manage = (await asha.plans())[0]?.manageUrl ?? "";
  await asha.send(manage, [["do", "stop"]]);
  await site.advance(5 * day);
  expect(site.emails.at(-1)?.text).toContain(manage);
  await asha.send(manage, [["do", "keep"]]);
  await site.advanceTo(at("2027-04-11T09:00"));
  expect(await charged(site)).toEqual([1200, 1200]);
  expect(await site.has("asha", "videos")).toBe(true);
  await booksAgree(site);
});

it("stops a subscription with its record, and gives nothing back for a deletion", async () => {
  const site = await openSite();
  const locker = await createRecord(site, "lockers", { number: 7 });
  const ann = browserOf(site, null, "ann");
  await ann.buy({
    title: "Locker 7",
    every: "month",
    for: { lockers: locker },
    email: "ann@x.example",
  });
  await site.data("data.write", {
    changes: [{ change: "delete", collection: "lockers", id: locker, if: null }],
  });
  await site.settleDown();
  expect(await ann.plans()).toEqual([]);
  expect(eventsOf(site)).toEqual(["payment.paid", "subscription.ended"]);
  await site.advance(60 * day);
  expect(await charged(site)).toEqual([1000]);
  expect(await site.bank.refunds()).toEqual([]);
  await booksAgree(site);
});

it("keeps the month whose money was on its way when the buyer stopped the plan", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.bank.feel({ chargeDays: 3 });
  await site.advanceTo(at("2027-04-11T09:00"));
  const [plan] = await asha.plans();
  await asha.send(plan?.manageUrl ?? "", [["do", "stop"]]);
  await site.settleDown();
  expect((await asha.get(plan?.manageUrl ?? "")).text).toContain("It ends on 10 May 2027.");
  expect(site.emails.at(-1)?.text).toContain("It lasts until 10 May 2027");
  await site.advanceTo(at("2027-04-20T09:00"));
  expect(await site.bank.refunds()).toEqual([]);
  expect(await site.has("asha", "videos")).toBe(true);
  expect(await asha.plans()).toMatchObject([
    { renewal: "off", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
  await site.advanceTo(at("2027-05-11T09:00"));
  expect(await asha.plans()).toEqual([]);
  expect(await charged(site)).toEqual([1200, 1200]);
  await booksAgree(site);
});

it("asks for the next payment again after somebody stopped a plan and kept it", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({ ...club, currency: "MUR", amount: 50_000 });
  await site.advanceTo(at("2027-04-08T09:00"));
  const link = /https:\S+\/pakshi\/pay\/\w+/u.exec(site.emails.at(-1)?.text ?? "")?.[0] ?? "";
  const manage = (await asha.plans())[0]?.manageUrl ?? "";
  await asha.send(manage, [["do", "stop"]]);
  expect((await asha.get(link)).text).toContain("This payment was cancelled");
  await asha.send(manage, [["do", "keep"]]);
  await site.advanceTo(at("2027-04-11T09:00"));
  await asha.payAt(link);
  expect(await asha.plans()).toMatchObject([{ paidUntil: { $date: "2027-05-10T08:00:00.000Z" } }]);
  await booksAgree(site);
});

it("gives back a renewal that was asked for before the buyer stopped the plan", async () => {
  const site = await openSite({ bankIs: warnsFirst });
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.bank.feel({ chargeDays: 2 });
  await site.advanceTo(at("2027-04-09T02:00"));
  expect(await site.bank.charges()).toHaveLength(1);
  const [plan] = await asha.plans();
  await site.call("payments.cancel", { id: plan?.id ?? "" }, { visitor: asha.visitor });
  await site.advanceTo(at("2027-04-12T09:00"));
  expect(await asha.plans()).toEqual([]);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 1200 }]);
  await booksAgree(site, 1);
});

it("counts money that is still on its way when the buyer stops a plan and then keeps it", async () => {
  const { site, asha } = await askedEarly(silver);
  const manage = (await asha.plans())[0]?.manageUrl ?? "";
  await asha.send(manage, [["do", "stop"]]);
  await site.advance(day / 2);
  await asha.send(manage, [["do", "keep"]]);
  await site.advanceTo(at("2027-04-20T09:00"));
  expect(await site.has("asha", "videos")).toBe(true);
  expect(await asha.plans()).toMatchObject([
    { renewal: "automatic", paidUntil: { $date: "2027-05-10T08:00:00.000Z" } },
  ]);
  expect(await charged(site)).toEqual([1200, 1200]);
  await booksAgree(site);
});

it("asks for the money again if it had gone back before the buyer kept the plan", async () => {
  const { site, asha } = await askedEarly(silver, 1);
  const manage = (await asha.plans())[0]?.manageUrl ?? "";
  await asha.send(manage, [["do", "stop"]]);
  await site.advanceTo(at("2027-04-10T02:00"));
  expect(await site.bank.refunds()).toHaveLength(1);
  await asha.send(manage, [["do", "keep"]]);
  await site.advanceTo(at("2027-04-20T09:00"));
  expect(await asha.plans()).toMatchObject([{ paidUntil: { $date: "2027-05-10T08:00:00.000Z" } }]);
  expect(await charged(site)).toEqual([1200, 1200, 1200]);
  await booksAgree(site, 1);
});

it("gives back the first payment of a plan that the buyer stops before it starts", async () => {
  const site = await openSite({ bankIs: warnsFirst });
  const asha = browserOf(site, "asha");
  await asha.buy(gold);
  await asha.payAt((await asha.start(silver)).url);
  await site.advanceTo(at("2027-04-07T10:00"));
  await asha.payAt(linkIn(site), { days: 2 });
  const manage = (await asha.plans())[0]?.manageUrl ?? "";
  await asha.send(manage, [["do", "stop"]]);
  await site.advanceTo(at("2027-04-12T09:00"));
  expect(await asha.plans()).toEqual([]);
  expect(await site.has("asha", "videos")).toBe(false);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 1200 }]);
  await booksAgree(site, 1);
});

it("makes no charge that the bank never heard of once the buyer has stopped the plan", async () => {
  const site = await openSite({ bankIs: warnsFirst });
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  await site.bank.feel({ answers: false });
  await site.advanceTo(at("2027-04-08T20:00"));
  const [plan] = await asha.plans();
  await site.call("payments.cancel", { id: plan?.id ?? "" }, { visitor: asha.visitor });
  await site.bank.feel({ answers: true });
  await site.advanceTo(at("2027-04-12T09:00"));
  expect(await site.bank.charges()).toEqual([]);
  expect(await asha.plans()).toEqual([]);
  await booksAgree(site);
});

it("ends what somebody pays for a record that goes with an entry of the staff", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const workshop = { collection: "workshops", id: "pottery" };
  const languages = definition.languages;
  const { revision } = await site.during(
    saveDraft({
      ...workshop,
      language: null,
      values: { title: "Pottery" },
      seo: {},
      revision: null,
    }),
  );
  await site.during(publish({ ...workshop, languages, revision }));
  const guests = await createRecord(site, "guests", { workshopId: workshop.id });
  await asha.buy({ title: "Clay", every: "month", amount: 500, for: { guests } });
  const { id: tools } = await asha.start({
    title: "Tools",
    amount: 800,
    for: { guests },
    once: "tools",
  });

  const entry = await site.during(openDraft(workshop, "en-GB"));
  await site.during(deleteEntry({ ...workshop, revision: entry.revision }));
  await site.settleDown();
  expect(await site.staff("money.payment", { id: tools })).toMatchObject({ standing: "cancelled" });
  expect(await asha.plans()).toEqual([]);
  await site.advance(40 * day);
  expect(await charged(site)).toEqual([500]);
  await booksAgree(site);
});

it("never deletes by its age what somebody pays for, and counts again once they stop", async () => {
  const retain = "3 months";
  const stays = {
    ...definition.collections["stays"],
    made: "records",
    fields: { name: { kind: "text" } },
    retain,
  } as const;
  const site = await openSite({
    definition: { ...definition, collections: { ...definition.collections, stays } },
  });
  const asha = browserOf(site, "asha");
  /** The latest first. */
  const names = async () => (await listOf(site, "stays")).map(({ name }) => name);
  const paid = await createRecord(site, "stays", { name: "Paid for" });
  const billed = await createRecord(site, "stays", { name: "With a bill" });
  const around = await createRecord(site, "stays", { name: "Around a meal" });
  const meal = await createRecord(site, "meals", { stayId: around });
  await createRecord(site, "stays", { name: "Free" });
  const monthly = { title: "A month", every: "month", amount: 1200 } as const;
  await asha.buy({ ...monthly, for: { stays: paid } });
  await asha.buy({ ...monthly, for: { meals: meal } });

  const night = async (time: string) => {
    await site.advanceTo(at(time));
    await site.job("data.forget", { collection: "stays", after: null, stayed: 0, why: null });
    await site.settleDown();
  };
  // Somebody looks at a payment page in May, and never pays.
  await site.advanceTo(at("2027-05-10T09:00"));
  await asha.start({ title: "The rest", amount: 500, for: { stays: billed }, once: "rest" });
  await night("2027-06-12T09:00");
  expect(await names()).toEqual(["Around a meal", "With a bill", "Paid for"]);
  const attention = dataModule.attention;
  assert.isDefined(attention);
  expect(await site.during(attention)).toMatchObject([
    {
      opens: { collection: "stays" },
      detail: { key: "data.staff.keptLonger", values: { count: 2 } },
    },
  ]);
  const plans = await asha.plans();
  expect(plans).toHaveLength(2);
  expect(eventsOf(site)).not.toContain("subscription.ended");

  for (const { id } of plans) await site.call("payments.cancel", { id }, { visitor: asha.visitor });
  // Both are over on 10 July, and their three months begin there.
  await night("2027-09-01T09:00");
  expect(await names()).toEqual(["Around a meal", "Paid for"]);
  expect(await site.during(attention)).toEqual([]);
  await night("2027-10-09T09:00");
  expect(await names()).toEqual(["Around a meal", "Paid for"]);
  await night("2027-10-12T09:00");
  expect(await names()).toEqual([]);
});
