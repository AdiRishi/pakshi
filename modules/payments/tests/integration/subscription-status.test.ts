import { expect, it } from "vitest";

import { browserOf } from "../people.ts";
import { april, openScheduledSchool, paid } from "../schedules.ts";
import { day, money, openSite, type TestSite } from "../site.ts";
import { at, club, linkIn } from "../subscriptions.ts";

const week = 7 * day;
const open = (until: number, unlessPaid = true) => ({ state: "open", until, unlessPaid });

async function look(site: TestSite) {
  const asked = { search: null, show: "running", cursor: null } as const;
  const { items } = await site.staff("money.memberships", asked);
  const waiting = await site.staff("money.memberships", { ...asked, show: "attention" });
  const [line] = [...items, ...waiting.items];
  if (!line) throw new Error("No subscription");
  const page = await site.staff("money.membership", { id: line.id });
  expect(page).toMatchObject(line);
  return { ...page, needsSomebody: waiting.items.length > 0 };
}

async function openCardSchool() {
  const site = await openSite();
  return { site, join: () => browserOf(site, "asha").buy(club) };
}

it("tells a music school without a shop that the student pays each Rs 1,500 month", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const lessons = { ...club, title: "Singing lessons", currency: "MUR", amount: 150_000 };
  await asha.buy(lessons);
  expect(await look(site)).toMatchObject({
    amount: money(150_000, "MUR"),
    renewal: "by_link",
    paidUntil: april,
    next: { what: "remind", at: april - 3 * day, by: "buyer" },
    access: open(april + week),
    card: null,
    consent: null,
    needsSomebody: false,
    payments: [{ period: { from: at("2027-03-10T09:00"), until: april } }],
  });
  await site.advanceTo(april - 3 * day);
  expect(await look(site)).toMatchObject({
    next: { what: "pay", at: april + week, by: "buyer" },
    needsSomebody: true,
    payments: [{ standing: "open", link: linkIn(site) }, { standing: "paid" }],
  });
  await asha.payAt(linkIn(site));
  expect(await look(site)).toMatchObject({
    paidUntil: at("2027-05-10T08:00"),
    next: { what: "remind", by: "buyer" },
    needsSomebody: false,
  });
});

it("says when Pakshi charges the card, what the member allowed, and when it stops trying", async () => {
  const site = await openSite();
  await browserOf(site, "asha").buy(club);
  expect(await look(site)).toMatchObject({
    renewal: "automatic",
    next: { what: "charge", at: april, by: "pakshi" },
    card: "Pretend 4242",
    consent: { at: at("2027-03-10T09:00"), most: money(1200) },
    canPause: true,
  });
  await site.bank.feel({ charges: "declined" });
  await site.advanceTo(april);
  expect(await look(site)).toMatchObject({
    state: "failing",
    next: { what: "charge", at: april + day, by: "pakshi" },
    access: open(april + week),
    canPause: false,
    needsSomebody: true,
  });
  await site.advanceTo(april + 5 * day);
  expect(await look(site)).toMatchObject({
    next: { what: "pay", at: april + week, by: "buyer" },
    payments: [{ link: expect.stringContaining("/pakshi/pay/") }, {}],
  });
});

it("closes access during a pause and says when it opens again", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy(club);
  const { id } = await look(site);
  await site.staff("money.pause", { membership: id, until: "2027-05-01" });
  const morning = at("2027-04-30T23:00");
  expect(await look(site)).toMatchObject({
    state: "on_a_break",
    next: { what: "go_on", at: morning, by: "pakshi" },
    access: { state: "paused", until: morning },
    canPause: false,
  });
});

it("leaves a provider's schedule to the provider, also while it fails or stops", async () => {
  const { site, asha, bank, join } = await openScheduledSchool();
  const { id } = await join();
  expect(await look(site)).toMatchObject({
    renewal: "provider",
    next: { what: "collect", at: april, by: "provider" },
    card: "Pretend 4242",
    consent: { most: money(1200) },
    canPause: false,
  });
  bank.payments.set(april, { state: "retrying" });
  await site.advanceTo(april);
  expect(await look(site)).toMatchObject({
    state: "failing",
    next: { what: "collect_again", at: april + week, by: "provider" },
    access: open(april + week),
    needsSomebody: true,
  });
  bank.payments.set(april, paid);
  await site.advance(day);
  const may = at("2027-05-10T08:00");
  expect(await look(site)).toMatchObject({ state: "active", paidUntil: may, needsSomebody: false });

  bank.cannotStop = true;
  await site.call("payments.cancel", { id }, { visitor: asha.visitor });
  await site.settleDown();
  expect(await look(site)).toMatchObject({
    state: "stopped",
    renewal: "stopping",
    next: { what: "cancel", at: may, by: "provider" },
    access: open(may, false),
    needsSomebody: true,
  });
  bank.cannotStop = false;
  await site.advance(day);
  expect(await look(site)).toMatchObject({
    renewal: "off",
    next: { what: "end", at: may, by: "nobody" },
    needsSomebody: false,
  });
});

it("keeps asking for a provider's answer after staff end a membership at once", async () => {
  const { site, bank, join } = await openScheduledSchool();
  const { id } = await join();
  bank.cannotStop = true;
  await site.staff("money.stop", { membership: id, now: true });
  await site.settleDown();
  expect(await look(site)).toMatchObject({
    state: "over",
    next: { what: "cancel", by: "provider" },
    access: { state: "closed", until: site.now() },
    needsSomebody: true,
  });
});

it("shows a new schedule as unconfirmed until the provider has it", async () => {
  const { site, bank, join } = await openScheduledSchool();
  bank.loseStart = true;
  await join();
  expect(await look(site)).toMatchObject({
    renewal: "enrolling",
    next: { what: "enroll", at: april, by: "provider" },
    card: "Pretend 4242",
    canPause: false,
  });
});

it("leads staff from a disputed membership to the payment where they decide", async () => {
  for (const { site, join } of [await openCardSchool(), await openScheduledSchool()]) {
    await join();
    const [payment] = await site.bank.payments();
    await site.bank.takeBack(payment?.reference ?? "", "dispute", 1200);
    await site.advance(day);
    const page = await look(site);
    expect(page).toMatchObject({
      needsSomebody: true,
      canPause: false,
      alerts: [{ payment: page.payments[0]?.id, wantsDecision: true }],
    });
  }
});
