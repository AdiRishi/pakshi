import { Refusal } from "@repo/module/runtime";
import { expect, it } from "vitest";

import { browserOf } from "../people.ts";
import { day, openSite } from "../site.ts";

/*
 * Somebody pays for a course in parts or whole, their card fails, staff take cash and make mistakes, and
 * time passes. Whatever the order is, nobody pays for the course twice, and no money is stuck.
 */

const opens = { videos: "all" } as const;
const parts = { title: "The course", every: "month", times: 3, amount: 5000, opens } as const;
const whole = { title: "The course", amount: 14_000, opens } as const;

const numbersFrom = (seed: number) => {
  let state = seed * 7919 + 13;
  return () => {
    state = Math.imul(state ^ (state >>> 15), 0x2c_1b_3c_6d) + 0x6d_2b_79_f5;
    return ((state ^ (state >>> 14)) >>> 0) / 2 ** 32;
  };
};

async function walk(seed: number) {
  const site = await openSite();
  const next = numbersFrom(seed);
  const pick = <T>(all: readonly T[]) => all[Math.floor(next() * all.length)];
  const asha = browserOf(site, "asha");
  /** Some banks charge a card by themselves, and for the others she gets a link each month. */
  const currency = pick(["GBP", "MUR"]) ?? "GBP";
  const story: string[] = [currency];
  const ofBank: string[] = [];
  const idsOf = async (where: string) =>
    (await site.rows(`SELECT id FROM payments WHERE ${where} ORDER BY rowid`)).map(({ id }) =>
      String(id),
    );
  const payAt = async (url: string) => {
    const checkout = asha.checkoutIn(await asha.agree(url));
    if (checkout === null) return;
    ofBank.push(checkout);
    if (next() < 0.7) await site.bank.pay(checkout);
    await asha.get(`${new URL(url).pathname}/back`);
  };
  const buy =
    (sale: typeof parts | typeof whole, amount: number = sale.amount) =>
    async () => {
      const { url } = await asha.start({ ...sale, amount, currency });
      if (url.includes("/pakshi/pay/")) await payAt(url);
    };
  const takeCash = async () => {
    const payment = pick(await idsOf("state = 'open'"));
    const today = new Date(site.now()).toISOString().slice(0, 10);
    if (payment !== undefined)
      await site.staff("money.record", { payment, way: "cash", day: today, buyer: null });
  };
  const things = {
    buyInParts: buy(parts),
    buyAtAnotherPrice: buy(parts, 6000),
    buyWhole: buy(whole),
    payWhatIsOpen: async () => {
      const [plan] = await asha.plans();
      const { html } = await asha.get(plan?.manageUrl ?? "/");
      const link = /href="([^"]*\/pakshi\/pay\/\w+)"/u.exec(html)?.[1];
      if (link !== undefined) await payAt(link);
    },
    /** She still has a page of the bank open. */
    payAtOldPage: async () => {
      const checkout = pick(ofBank);
      if (checkout !== undefined) await site.bank.pay(checkout);
    },
    cash: takeCash,
    /** Staff take one part after the other, so a mistake after that is the last one that is missing. */
    cashForAll: async () => {
      for (let part = 0; part < 3; part += 1) {
        await takeCash();
        await site.advance(29 * day);
      }
    },
    mistake: async () => {
      const payment = pick(
        await idsOf(`state = 'paid' AND mistaken = 0 AND paid_by IN
          (SELECT id FROM payments_attempts WHERE provider = 'by_hand')`),
      );
      if (payment === undefined) return;
      const { left } = await site.staff("money.payment", { id: payment });
      const due = new Date(site.now() + Math.ceil(9 * next()) * day).toISOString().slice(0, 10);
      const wrong = { payment, left, reason: "It never came", outcome: "owed", due } as const;
      await site.staff("money.was_a_mistake", wrong);
    },
    pause: async () => {
      const [plan] = await asha.plans();
      const until = new Date(site.now() + 20 * day).toISOString().slice(0, 10);
      if (plan) await site.staff("money.pause", { membership: plan.id, until });
    },
    goOn: async () => {
      const [plan] = await asha.plans();
      if (plan) await site.staff("money.go_on", { membership: plan.id });
    },
    stop: async () => {
      const [plan] = await asha.plans();
      if (plan) await site.call("payments.cancel", { id: plan.id }, { visitor: asha.visitor });
    },
    keep: async () => {
      const [plan] = await asha.plans();
      if (plan) await asha.send(plan.manageUrl, [["do", "keep"]]);
    },
    card: () => site.bank.feel({ charges: pick(["paid", "declined"]) ?? "paid" }),
    days: () => site.advance(Math.ceil(12 * next()) * day),
    month: () => site.advance(31 * day),
  };
  const all = Object.entries(things);
  const often = all.filter(([name]) => /buy|cash|mistake|payWhat|month/u.test(name));

  for (let step = 0; step < 40; step += 1) {
    const [name, work] = pick([...all, ...often]) ?? ["nothing", async () => {}];
    story.push(name);
    try {
      await work();
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
    }
    await site.settleDown();
    const [now] = await site.rows(`SELECT
      (SELECT count(*) FROM payments_subscriptions s WHERE times_paid >= times OR (state = 'active'
        AND (renews = 1 OR times <= times_paid + (SELECT count(*) FROM payments p WHERE p.bill <> ''
          AND p.subscription_id = s.id AND p.state IN ('open', 'processing'))))) AS plans,
      (SELECT count(*) FROM payments WHERE every IS NULL AND bill IS NULL
        AND state = 'paid' AND refunded < amount) AS bought,
      (SELECT count(*) FROM payments p JOIN payments_subscriptions s ON s.id = p.subscription_id
        WHERE p.state = 'open' AND s.times_paid >= s.times) AS askedForNothing,
      (SELECT count(*) FROM payments_attention WHERE solved_at IS NULL) AS alerts`);
    const bought = Number(now?.["plans"]) + Number(now?.["bought"]);
    expect({ story, failures: site.failures, ...now, isTwice: bought > 1 }).toEqual({
      story,
      failures: [],
      ...now,
      askedForNothing: 0,
      alerts: 0,
      isTwice: false,
    });
  }
}

it.each(Array.from({ length: 24 }, (_, seed) => seed + 1))(
  "sells a course once, whatever somebody and their bank do (%i)",
  walk,
  60_000,
);
