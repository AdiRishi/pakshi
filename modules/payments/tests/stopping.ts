import { reset } from "cloudflare:test";
import { expect, vi } from "vitest";

import { browserOf, checkBooks, listOf, sorted } from "./people.ts";
import { day, minute, openSite, type TestSite } from "./site.ts";

type Browser = ReturnType<typeof browserOf>;
export type Step = (site: TestSite, asha: Browser) => Promise<void>;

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

export const silver = {
  title: "Silver",
  every: "month",
  opens: { videos: "all" },
  amount: 1200,
} as const;
export const gold = {
  ...silver,
  title: "Gold",
  opens: { videos: "all", workshops: "all" },
  amount: 3000,
};

export const refundLast = (): Step => async (site) => {
  const last = await site.rows(
    "SELECT id FROM payments WHERE state = 'paid' ORDER BY paid_at DESC, rowid DESC LIMIT 1",
  );
  const id = String(last[0]?.["id"]);
  await site.call("payments.refund", {
    payment: id,
    record: null,
    amount: null,
    keep: null,
    once: null,
  });
};
export const cancelBooking = (): Step => async (site) => {
  const [booking] = await site.rows("SELECT collection, record_id FROM payments_created");
  if (!booking) return;
  await site.call("payments.refund", {
    payment: null,
    record: { [String(booking["collection"])]: String(booking["record_id"]) },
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
  for (const step of steps.map((make) => make()))
    for (let tries = 0; ; tries += 1) {
      let isDone = true;
      await step(site, asha).catch((error: Error) => {
        if (tries > 5) throw error;
        isDone = false;
      });
      if (isDone && !site.life.isOver) break;
      // Somebody opens the page again, or the clock starts another Worker.
      site.life.start();
      await site.advance(2 * minute);
    }
  const count = site.life.steps;
  site.life.start();
  await site.advance(3 * day);
  const { bank, ours } = await checkBooks(site);
  expect(ours).toEqual(bank);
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

/** A story is lived through dozens of times. That takes 15 seconds here, and almost a minute in CI. */
export const longStory = 180_000;

/**
 * Lives through a story once for every single write and every question to the bank, stops the Worker
 * right after it, and goes on. It returns the ends that differ from the one without a stop.
 */
export async function otherEnds(steps: readonly (() => Step)[]) {
  // Each stop logs an error, as it should.
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  const { count, seen } = await live(steps, Infinity);
  expect(count).toBeGreaterThan(10);
  const others = [];
  for (let stop = 1; stop <= count; stop += 1) {
    const got = (await live(steps, stop)).seen;
    const wanted = nearly(seen, got);
    if (JSON.stringify(got) !== JSON.stringify(wanted)) others.push({ stop, wanted, got });
  }
  return others;
}

type Seen = Awaited<ReturnType<typeof live>>["seen"];
/** The price of an upgrade depends on the minute, and a stop costs some. */
const nearly = (wanted: Seen, got: Seen): Seen => {
  const close = (one: readonly number[], other: readonly number[]) =>
    one.length === other.length &&
    one.every((sum, index) => Math.abs(sum - (other[index] ?? 0)) < 3);
  return {
    ...wanted,
    paid: close(wanted.paid, got.paid) ? got.paid : wanted.paid,
    back: close(wanted.back, got.back) ? got.back : wanted.back,
  };
};
