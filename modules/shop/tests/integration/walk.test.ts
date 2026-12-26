import { Refusal } from "@repo/module/runtime";
import { expect, it } from "vitest";

import { tidy } from "../../src/tidy.ts";
import { addDeliveries, addProduct, browserOf, stockOf } from "../buyer.ts";
import { day, openShop } from "../site.ts";

/*
 * Buyers, banks and staff do things in any order, and time passes. After each step the orders have to fit
 * their money, nothing is sold twice, and nobody's cart changes without them.
 */

const post = { delivery: "post" };
const steps = 70;

const numbersFrom = (seed: number) => {
  let state = seed * 7919 + 13;
  return () => {
    state = Math.imul(state ^ (state >>> 15), 0x2c_1b_3c_6d) + 0x6d_2b_79_f5;
    return ((state ^ (state >>> 14)) >>> 0) / 2 ** 32;
  };
};

async function walk(seed: number) {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1000, 8] } });
  const variant = jumper.ids["S"] ?? "";
  const next = numbersFrom(seed);
  const pick = <T>(all: readonly T[]) => all[Math.floor(next() * all.length)];
  const buyers = ["asha", "ben", "cara"].map((name) => browserOf(shop, name));
  const story: string[] = [];
  let counted = 8;
  const today = () => new Date(shop.now()).toISOString().slice(0, 10);
  const stock = async () => (await stockOf(shop, jumper.id))(variant);
  const carts = () => Promise.all(buyers.map(async (buyer) => (await buyer.cart()).count));

  const payments = async (where: string) =>
    (await shop.rows(`SELECT id FROM payments WHERE ${where} ORDER BY rowid`)).map(({ id }) =>
      String(id),
    );
  const refund = async (id: string, minorUnits: number | null) => {
    const amount = minorUnits === null ? null : { $money: [minorUnits, "GBP"] as const };
    const once = minorUnits === null ? null : `late ${story.length}`;
    await shop.call("payments.refund", { payment: id, record: null, amount, keep: null, once });
  };

  /** Buyers change their own cart in these. */
  const ofBuyers = {
    add: async () => {
      await pick(buyers)?.add(variant, 1 + Math.floor(next() * 2));
    },
    pay: async () => {
      const buyer = pick(buyers);
      const url = await buyer?.goToPay(post);
      const { bank = null } = url === undefined ? {} : ((await buyer?.agree(url)) ?? {});
      if (bank === null || url === undefined) return;
      const how = pick([{}, {}, { days: 3 }, { days: 3 }, { days: 2, bounces: true }]);
      if (next() < 0.8) await shop.pay(bank, how);
      await buyer?.comeBack(url);
    },
  };
  const others = {
    cancel: async () => {
      const id = pick(await payments("state IN ('open', 'processing', 'paid')"));
      if (id !== undefined) await refund(id, null);
    },
    refund: async () => {
      const id = pick(await payments("state = 'paid' AND amount - refunded > 500"));
      if (id !== undefined) await refund(id, 500);
    },
    cash: async () => {
      const id = pick(await payments("state = 'open'"));
      const money = { way: "cash", day: today(), buyer: null } as const;
      if (id !== undefined) await shop.staff("money.record", { payment: id, ...money });
    },
    mistake: async () => {
      const id = pick(
        await payments(`state = 'paid' AND mistaken = 0 AND paid_by IN
          (SELECT id FROM payments_attempts WHERE provider = 'by_hand')`),
      );
      if (id === undefined) return;
      const { left } = await shop.staff("money.payment", { id });
      const outcome = next() < 0.8 ? "owed" : "cancel";
      const wrong = { payment: id, left, reason: "It never came", outcome, due: null } as const;
      await shop.staff("money.was_a_mistake", wrong);
    },
    count: async () => {
      const from = (await stock())?.stock ?? 0;
      const to = Math.max(0, from + (pick([-4, -2, 1, 3]) ?? 0));
      const changes = [{ product: jumper.id, variant, from, to }];
      await shop.staff("shop.change_stock", { once: `count ${story.length}`, changes });
      counted += to - from;
    },
    send: async () => {
      const order = pick(await shop.rows("SELECT id FROM shop_orders WHERE state = 'paid'"));
      const id = String(order?.["id"]);
      if (order) await shop.staff("shop.mark_sent", { id, trackingUrl: null });
    },
    dispute: async () => {
      const paid = pick(await shop.paymentsAtBank());
      if (paid) await shop.dispute(paid.reference, 300);
    },
    refusingBank: async () => {
      await shop.bankAnswersRefunds(pick(["done", "refused"]) ?? "done");
    },
    day: async () => {
      await shop.advance(day);
    },
    month: async () => {
      await shop.advance(32 * day);
      await shop.during(tidy());
    },
  };

  /** With the steps, so that whoever breaks something reads how. */
  const now = async () => {
    const [sold] = await shop.rows(`SELECT coalesce(sum(l.quantity), 0) AS quantity
      FROM shop_orders o JOIN shop_order_lines l ON l.order_id = o.id
      WHERE o.state IN ('paid', 'sent') OR (o.state = 'cancelled' AND o.sent_at IS NOT NULL)`);
    const money = `SELECT order_id, sum(there) AS there, sum(open) AS open FROM (
      SELECT goods AS order_id, state = 'open' AS open, CASE WHEN state = 'paid' AND mistaken = 0
        AND cancelled_at IS NULL THEN amount - refunded ELSE 0 END AS there FROM payments)
      GROUP BY order_id`;
    const wrong = await shop.rows(`SELECT o.state, m.there, m.open FROM shop_orders o
      LEFT JOIN (${money}) m ON m.order_id = o.id
      WHERE (o.state = 'paid' AND m.open > 0) OR (o.state IN ('open', 'processing') AND m.there > 0)
        OR (o.state = 'cancelled' AND (m.there > 0 OR m.open > 0))`);
    const pieces = Number(sold?.["quantity"]) + ((await stock())?.stock ?? 0);
    return { story: [...story], pieces, wrong, carts: await carts() };
  };

  for (let step = 0; step < steps; step += 1) {
    const isOfBuyers = next() < 0.5;
    // A mistake about an order whose things others have by then needs some of these after each other.
    const often = ["cash", "count", "mistake"] as const;
    const all: readonly (readonly [string, () => Promise<void>])[] = isOfBuyers
      ? Object.entries(ofBuyers)
      : [...Object.entries(others), ...often.map((one) => [one, others[one]] as const)];
    const [name, work] = pick(all) ?? ["nothing", async () => {}];
    story.push(name);
    const before = await carts();
    try {
      await work();
    } catch (error) {
      // Something can be sold out or cancelled by then, and staff and buyers hear that.
      if (!(error instanceof Refusal) && !String(error).includes("Nobody can pay")) throw error;
    }
    await shop.settle();
    await shop.compareWithBank();
    const after = await now();
    // Cash places an order, and old carts are forgotten after a month.
    const mayChange = isOfBuyers || name === "month" || name === "cash";
    expect(after).toEqual({
      story,
      pieces: counted,
      wrong: [],
      carts: mayChange ? after.carts : before,
    });
  }
  const heard = await shop.rows("SELECT 1 FROM payments_refunds WHERE kind = 'dispute'");
  const asked = (await shop.refunds()).filter(({ why }) => why === "dispute");
  expect(heard).toHaveLength(asked.length);
}

it.each(Array.from({ length: 12 }, (_, seed) => seed + 1))(
  "fits the orders to their money, whatever people do in between (%i)",
  walk,
  60_000,
);
