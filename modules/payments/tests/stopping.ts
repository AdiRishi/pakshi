import { reset } from "cloudflare:test";
import { assert, expect } from "vitest";

import { browserOf, checkBooks, listOf, sorted } from "./people.ts";
import { day, minute, openSite, type TestSite } from "./site.ts";

type Browser = ReturnType<typeof browserOf>;
type Step = (site: TestSite, asha: Browser) => Promise<void>;

/** Goes to the page and pays. Whoever sees an error there opens the same page again. */
export const buy = (sale: Parameters<Browser["start"]>[0]) => (): Step => {
  let page: string | null = null;
  return async (_, asha) => {
    page ??= (await asha.start(sale)).url;
    const isOpen = page.includes("/pakshi/pay/") && (await asha.get(page)).location === null;
    if (isOpen) await asha.payAt(page);
  };
};
export const wait = (time: number) => (): Step => {
  let until: number | null = null;
  return (site) => {
    until ??= site.now() + time;
    return site.advanceTo(Math.max(until, site.now()));
  };
};

export const refundLast = (): Step => async (site) => {
  const { items } = await site.call("payments.all", {
    from: null,
    until: null,
    accountId: null,
    cursor: null,
  });
  const last = items.at(-1);
  assert.isDefined(last);
  await site.call("payments.refund", {
    payment: last.id,
    record: null,
    amount: null,
    keep: null,
    once: null,
  });
};
export const cancelBooking = (): Step => async (site) => {
  const [booking] = await listOf(site, "bookings");
  if (!booking) return;
  await site.call("payments.refund", {
    payment: null,
    record: { bookings: booking.id },
    amount: null,
    keep: null,
    once: null,
  });
};

export const stopPlan = (): Step => async (_, asha) => {
  const [plan] = await asha.plans();
  if (plan) await asha.send(plan.manageUrl, [["do", "stop"]]);
};

export const bankFeels = (mood: Parameters<TestSite["bank"]["feel"]>[0]) => (): Step => (site) =>
  site.bank.feel(mood);

/** Pays through the link in the last email that has one. */
export const payLink = (): Step => async (site, asha) => {
  const texts = site.emails.map(({ text }) => /https:\S+\/pakshi\/pay\/\w+/u.exec(text)?.[0]);
  const link = texts.findLast((found) => found !== undefined);
  if (link !== undefined && (await asha.get(link)).location === null) await asha.payAt(link);
};

/** What the buyer, the bank and the site see at the end. */
async function live(steps: readonly (() => Step)[], stopsAfter: number) {
  await reset();
  await using site = await openSite();
  const asha = browserOf(site, "asha");
  site.life.steps = 0;
  site.life.stopsAfter = stopsAfter;
  for (const step of steps.map((make) => make())) {
    try {
      await step(site, asha);
    } catch (error) {
      if (!site.life.isOver) throw error;
    }
    if (site.life.isOver) {
      site.life.start();
      await site.advance(2 * minute);
      await step(site, asha);
    }
  }
  const count = site.life.steps;
  site.life.start();
  await site.advance(3 * day);
  const { bank, ours } = await checkBooks(site);
  expect(ours).toEqual(bank);
  expect(site.failures).toEqual([]);
  return {
    count,
    seen: {
      paid: sorted(
        (await site.bank.payments()).map(({ minorUnits }) => minorUnits).filter(Boolean),
      ),
      back: sorted((await site.bank.refunds()).map(({ minorUnits }) => minorUnits)),
      bookings: (await listOf(site, "bookings")).length,
      plans: (await asha.plans()).map(({ title, renewal, paidUntil }) => [
        title,
        renewal,
        // A stop costs some minutes.
        paidUntil.$date.slice(0, 13),
      ]),
      access: [await site.has("asha", "videos"), await site.has("asha", "workshops")],
      events: site.events.map(({ name }) => name).toSorted(),
      emails: site.emails.map(({ subject }) => subject).toSorted(),
    },
  };
}

export const longStory = 180_000;

/** Stop after each durable write or provider operation, then resume the same purchase. */
export async function replay(steps: readonly (() => Step)[]) {
  const { count, seen } = await live(steps, Infinity);
  expect(count).toBeGreaterThan(10);
  for (let stop = 1; stop <= count; stop += 1) {
    const got = await live(steps, stop);
    expect(got.seen, `After interruption ${stop} of ${count}`).toEqual(seen);
  }
  return seen;
}
