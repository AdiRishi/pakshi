import { expect, it } from "@effect/vitest";
import { shared } from "@repo/module-fixture";
import { env } from "cloudflare:workers";
import { Effect } from "effect";
import * as TestClock from "effect/testing/TestClock";

import { edit, open, parcel, place, Stock, update } from "../orders.ts";

const lines = [{ variantId: "map", quantity: 1 }];
const failures = Effect.promise(async () => {
  const { results } = await env.DB.prepare("SELECT module, name FROM jobs_failures").all();
  return results;
});

/** A cancelled order whose goods the shop refused to take back for hours. */
const refused = Effect.gen(function* () {
  const stock = new Stock();
  const browser = shared();
  const orders = yield* open({ stock, browser });
  stock.refuses.add("refund");
  const placed = yield* place(orders, parcel);
  yield* update(orders, { ...edit(placed), action: "cancel" });
  yield* orders.giveUp();
  return { stock, browser, orders, placed };
});

it.effect("staff see goods that could not go back to stock, and can try again", () =>
  Effect.gen(function* () {
    const { stock, orders, placed } = yield* refused;
    expect(yield* orders.staff.get(placed)).toMatchObject({
      status: "cancelled",
      stockReturn: "failed",
    });
    expect((yield* orders.staff.list()).items).toMatchObject([{ stockReturn: "failed" }]);
    expect(yield* failures).toEqual([{ module: "orders", name: "restock" }]);

    stock.refuses.clear();
    expect(yield* orders.staff.restock(placed)).toEqual({ started: true });
    expect(yield* orders.staff.get(placed)).toMatchObject({ stockReturn: "pending" });
    yield* orders.work();
    expect(stock.restored()).toMatchObject([{ quoteId: "quote-7", reason: "refund" }]);
    expect(yield* orders.staff.get(placed)).toMatchObject({ stockReturn: null });
    expect(yield* failures).toEqual([]);
    expect(yield* orders.staff.restock(placed)).toEqual({ started: false });
  }),
);

it.effect("a failed return waits for staff, not for the hourly pass", () =>
  Effect.gen(function* () {
    const { stock, orders, placed } = yield* refused;
    stock.refuses.clear();
    yield* orders.resume();
    expect(stock.restored()).toEqual([]);
    expect(yield* orders.staff.get(placed)).toMatchObject({ stockReturn: "failed" });
  }),
);

it.effect("two members who try again start one job", () =>
  Effect.gen(function* () {
    const { stock, browser, orders, placed } = yield* refused;
    stock.refuses.clear();
    const tries = [orders.staff.restock(placed), orders.staff.restock(placed)];
    const started = yield* Effect.all(tries, { concurrency: 2 });
    expect(started.filter((attempt) => attempt.started)).toHaveLength(1);
    expect(browser.queue).toHaveLength(1);
  }),
);

it.effect("trying again while the shop is switched off leaves the goods waiting for it", () =>
  Effect.gen(function* () {
    const { stock, browser, placed } = yield* refused;
    stock.refuses.clear();
    const without = yield* open({ browser });
    yield* without.staff.restock(placed);
    yield* without.work();
    expect(yield* without.staff.get(placed)).toMatchObject({ stockReturn: "pending" });
    const orders = yield* open({ stock, browser });
    yield* orders.resume();
    expect(yield* orders.staff.get(placed)).toMatchObject({ stockReturn: null });
    expect(stock.restored()).toHaveLength(1);
  }),
);

it.effect("one return that fails leaves the others of the same order alone", () =>
  Effect.gen(function* () {
    const without = yield* open();
    const placed = yield* place(without, parcel);
    const packed = yield* update(without, { ...edit(placed), action: "pack" });
    const sent = yield* update(without, { ...edit(packed), action: "dispatch" });
    const delivered = yield* update(without, { ...edit(sent), action: "deliver" });
    const first = yield* update(without, { ...edit(delivered), action: "return", lines });
    yield* update(without, { ...edit(first), action: "return", lines });

    const stock = new Stock();
    stock.failOnce = true;
    const orders = yield* open({ stock });
    yield* orders.resume();
    expect(stock.restored()).toHaveLength(1);
    expect(yield* orders.staff.get(placed)).toMatchObject({ stockReturn: "pending" });
    yield* orders.work();
    expect(stock.restored()).toMatchObject([{ lines }, { lines }]);
    expect(yield* orders.staff.get(placed)).toMatchObject({ stockReturn: null });
  }),
);

it.effect("a return that failed for one order says nothing about the others", () =>
  Effect.gen(function* () {
    const { stock, browser, orders, placed } = yield* refused;
    const other = { ...parcel, checkoutId: "checkout-3", paymentId: "pay-3" };
    const kept = yield* place(orders, { ...other, checkoutId: "checkout-4", paymentId: "pay-4" });
    const cancelled = yield* place(orders, other);
    const without = yield* open({ browser });
    yield* update(without, { ...edit(cancelled), action: "cancel" });
    yield* orders.staff.restock(placed);
    yield* orders.giveUp();
    const waiting = Effect.map(
      Effect.forEach([placed, cancelled, kept], orders.staff.get),
      (found) => found.map((order) => order?.stockReturn),
    );
    expect(yield* waiting).toEqual(["failed", "pending", null]);

    stock.refuses.clear();
    yield* orders.resume();
    expect(stock.restored()).toHaveLength(1);
    expect(yield* waiting).toEqual(["failed", null, null]);
    yield* orders.pass();
    expect(browser.queue).toEqual([]);
  }),
);

it.effect("a later return takes the failed one with it, and the next one starts afresh", () =>
  Effect.gen(function* () {
    const stock = new Stock();
    const browser = shared();
    const orders = yield* open({ stock, browser });
    const placed = yield* place(orders, parcel);
    const packed = yield* update(orders, { ...edit(placed), action: "pack" });
    const sent = yield* update(orders, { ...edit(packed), action: "dispatch" });
    const delivered = yield* update(orders, { ...edit(sent), action: "deliver" });
    stock.refuses.add("return");
    const first = yield* orders.staff.update({ ...edit(delivered), action: "return", lines });
    if (first.status !== "updated") throw new Error(first.status);
    yield* orders.giveUp();
    stock.refuses.clear();
    const second = yield* update(orders, { ...edit(first.order), action: "return", lines });
    expect(stock.restored()).toHaveLength(2);

    const without = yield* open({ browser });
    const guide = [{ variantId: "guide", quantity: 1 }];
    yield* update(without, { ...edit(second), action: "return", lines: guide });
    expect(yield* without.staff.get(placed)).toMatchObject({ stockReturn: "pending" });
    stock.asked = 0;
    yield* orders.resume();
    expect(stock.asked).toBe(1);
    expect(stock.restored()).toMatchObject([{ lines }, { lines }, { lines: guide }]);
  }),
);

it.effect(
  "the hourly pass reaches every waiting order, however many there are",
  Effect.fnUntraced(function* () {
    const browser = shared();
    const without = yield* open({ browser });
    const placed = yield* place(without, parcel);
    yield* update(without, { ...edit(placed), action: "cancel" });
    const numbers = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100)";
    yield* Effect.promise(() =>
      env.DB.batch([
        env.DB.prepare(`${numbers} INSERT INTO orders_records
          (order_id, checkout_id, buyer, payment_id, amount, currency, terms, created_at, revision)
          SELECT 'copy-' || i, 'copy-' || i, buyer, payment_id, amount, currency, terms, created_at,
            revision FROM orders_records, n`),
        env.DB.prepare(`${numbers} INSERT INTO orders_actions (order_id, revision, restore)
          SELECT 'copy-' || i, revision, restore FROM orders_actions, n`),
      ]),
    );
    yield* without.pass();
    expect(browser.queue).toHaveLength(101);
  }),
  20_000,
);

it.effect("the hourly pass leaves a return to the queue while it is still retrying", () =>
  Effect.gen(function* () {
    const stock = new Stock();
    const browser = shared();
    const orders = yield* open({ stock, browser });
    stock.refuses.add("refund");
    const placed = yield* place(orders, parcel);
    yield* update(orders, { ...edit(placed), action: "cancel" });
    yield* orders.pass();
    yield* TestClock.adjust("2 hours");
    yield* orders.pass();
    expect(browser.queue).toHaveLength(1);
    yield* orders.giveUp();
    stock.refuses.clear();
    expect(yield* orders.staff.restock(placed)).toEqual({ started: true });
    yield* orders.work();
    expect(stock.restored()).toHaveLength(1);
  }),
);

it.effect("the hourly pass starts a return again once the queue has lost it", () =>
  Effect.gen(function* () {
    const stock = new Stock();
    const browser = shared();
    const orders = yield* open({ stock, browser });
    stock.failOnce = true;
    const placed = yield* place(orders, parcel);
    yield* update(orders, { ...edit(placed), action: "cancel" });
    browser.queue.length = 0;
    yield* TestClock.adjust("4 hours");
    yield* orders.resume();
    expect(stock.restored()).toHaveLength(1);
    expect(yield* orders.staff.get(placed)).toMatchObject({ stockReturn: null });
  }),
);

it.effect("a late notice about a finished job does not hold back the next return", () =>
  Effect.gen(function* () {
    const stock = new Stock();
    const browser = shared();
    const orders = yield* open({ stock, browser });
    const placed = yield* place(orders, parcel);
    const packed = yield* update(orders, { ...edit(placed), action: "pack" });
    const sent = yield* update(orders, { ...edit(packed), action: "dispatch" });
    const delivered = yield* update(orders, { ...edit(sent), action: "deliver" });
    stock.failOnce = true;
    const first = yield* update(orders, { ...edit(delivered), action: "return", lines });
    const [late] = browser.queue;
    yield* orders.work();
    expect(stock.restored()).toHaveLength(1);
    if (!late) throw new Error("Nothing was retried.");
    browser.queue.push(late);
    yield* orders.giveUp();
    const without = yield* open({ browser });
    yield* update(without, { ...edit(first), action: "return", lines });
    yield* orders.resume();
    expect(stock.restored()).toHaveLength(2);
  }),
);

it.effect("a retry that the queue refuses stays failed, so staff can try once more", () =>
  Effect.gen(function* () {
    const { browser, orders, placed } = yield* refused;
    browser.queue.push = () => {
      throw new Error("The queue is unavailable.");
    };
    yield* Effect.flip(orders.staff.restock(placed));
    expect(yield* orders.staff.get(placed)).toMatchObject({ stockReturn: "failed" });
    browser.queue.push = Array.prototype.push;
    expect(yield* orders.staff.restock(placed)).toEqual({ started: true });
  }),
);
