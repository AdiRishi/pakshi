import { Refusal } from "@repo/module/runtime";
import { assert, expect, it } from "vitest";

import { pretendCouriers } from "../../src/runtime.ts";
import {
  addCode,
  addDeliveries,
  addProduct,
  allowCash,
  browserOf,
  stockOf,
  setDelivery,
} from "../buyer.ts";
import { quote, sending } from "../courier.ts";
import { brokenRules, changedIn, keptTooMuch, shopTables, unheard } from "../order-rules.ts";
import { day, openShop, pounds, type Shop } from "../site.ts";

/*
 * Buyers, banks and staff do things in any order, backups are put back, and time passes. After each step
 * the tables keep the rules of an order (`order-rules.ts`), no piece is lost or kept for two buyers, the
 * site has heard of what was paid and cancelled, what is refused has changed nothing, and nobody's cart
 * changes without them. Nobody pays another amount than the page said.
 */

const steps = 70;

const numbersFrom = (seed: number) => {
  let state = seed * 7919 + 13;
  return () => {
    state = Math.imul(state ^ (state >>> 15), 0x2c_1b_3c_6d) + 0x6d_2b_79_f5;
    return ((state ^ (state >>> 14)) >>> 0) / 2 ** 32;
  };
};

/** The price goes up with the weight, which nobody has said for the jumper. */
const changePost = (shop: Shop, price: number, country: string) =>
  setDelivery(shop, {
    id: "post",
    name: { "en-GB": "Royal Mail" },
    help: {},
    goesTo: [country],
    notTo: [],
    collects: false,
    price: {
      by: "weight",
      steps: [
        { upTo: 700, price: pounds(price) },
        { upTo: null, price: pounds(price * 2) },
      ],
      gramsWithout: 300,
    },
    freeFrom: null,
    notFor: [],
  });

async function walk(seed: number) {
  const shop = await openShop({ courier: pretendCouriers, hear: ["stock.changed"] });
  await shop.staff("couriers.save", sending);
  await addDeliveries(shop);
  await changePost(shop, 400, "GB");
  await allowCash(shop, { fee: 150 });
  await addCode(shop, { code: "THIRD", takes: { percent: 33 }, most: 3 });
  const jumper = await addProduct(shop, { sizes: { S: [1000, 4] } });
  await shop.settle();
  const variant = jumper.ids["S"] ?? "";
  const next = numbersFrom(seed);
  const pick = <T>(all: readonly T[]) => all[Math.floor(next() * all.length)];
  const buyers = ["asha", "ben", "cara"].map((name) => browserOf(shop, name));
  const story: string[] = [];
  /** What staff have counted, less the losses of orders that the shop has forgotten. */
  let counted = 4;
  let restore: {
    readonly run: () => Promise<void>;
    readonly counted: number;
    readonly free: number;
  } | null = null;
  const today = () => new Date(shop.now()).toISOString().slice(0, 10);
  const stock = async () => (await stockOf(shop, jumper.id))(variant);
  // After a restore, the bank can still settle a payment made since the backup.
  const startingStock = async (step: string) =>
    step === "backup" && restore ? restore.free : ((await stock())?.stock ?? 0);
  const carts = () => Promise.all(buyers.map(async (buyer) => (await buyer.cart()).count));

  const idsOf = async (query: string) => (await shop.rows(query)).map(({ id }) => String(id));
  const payments = (where: string) =>
    idsOf(`SELECT id FROM payments WHERE ${where} ORDER BY rowid`);
  const orders = (where: string) =>
    idsOf(`SELECT id FROM shop_orders WHERE status = 'placed' AND ${where} ORDER BY number`);
  const refund = async (id: string, minorUnits: number | null) => {
    const amount = minorUnits === null ? null : { $money: [minorUnits, "GBP"] as const };
    const once = minorUnits === null ? null : `late ${story.length}`;
    await shop.call("payments.refund", { payment: id, record: null, amount, keep: null, once });
  };
  const withOrder = async (where: string, work: (id: string) => Promise<object | null | void>) => {
    const id = pick(await orders(where));
    if (id !== undefined) await work(id);
  };

  /** Money that staff wrote down, and that may never have come. */
  const byHand = `state = 'paid' AND mistaken = 0 AND paid_by IN
    (SELECT id FROM payments_attempts WHERE provider = 'by_hand')`;
  const neverCame = async (id: string, outcome: "owed" | "cancel") => {
    const { left } = await shop.staff("money.payment", { id });
    const due = new Date(shop.now() + Math.ceil(next() * 9) * day).toISOString().slice(0, 10);
    const wrong = { payment: id, left, reason: "It never came", outcome, due } as const;
    return shop.staff("money.was_a_mistake", wrong);
  };

  /** Amounts that a bank asked for although the page had said another one. */
  const misread: string[] = [];
  /** Buyers change their own cart in these. */
  const ofBuyers = {
    /** Staff change a price or where the post goes, while the page of a buyer is open. */
    payWhatTheyRead: async () => {
      const buyer = pick(buyers);
      if (!buyer) return;
      if ((await buyer.cart()).count === 0) await buyer.add(variant);
      const url = await buyer.checkout();
      const page = await buyer.get(url);
      const [, read = ""] = /Pay £([\d.]+)/u.exec(page.text) ?? [];
      const [current] = await shop.staff("shop.prices", { products: [jumper.id] });
      const amountSeen = current?.price?.$money;
      if (amountSeen && next() < 0.5) {
        const price = { from: pounds(amountSeen[0]), to: pounds(1000 + Math.floor(next() * 500)) };
        await shop.staff("shop.set_prices", { changes: [{ product: jumper.id, variant, price }] });
      } else
        await changePost(shop, 100 * Math.ceil(next() * 4), pick(["GB", "GB", "GB", "IE"]) ?? "GB");
      const { bank } = await buyer.pressPay(url, page, { delivery: "post" });
      const [asked] = await shop.rows("SELECT amount FROM payments_attempts WHERE id = ?", bank);
      const amount = Number(asked?.["amount"]) / 100;
      if (asked && amount !== Number(read)) misread.push(`${read} read, ${amount} asked`);
    },
    add: async () => {
      await pick(buyers)?.add(variant, 1 + Math.floor(next() * 2));
    },
    code: async () => {
      await pick(buyers)?.useCode("third");
    },
    look: async () => {
      const buyer = pick(buyers);
      await buyer?.get(await buyer.checkout());
    },
    payAtDoor: async () => {
      const buyer = pick(buyers);
      if ((await buyer?.cart())?.count === 0) await buyer?.add(variant, 1 + Math.floor(next() * 3));
      await buyer?.orderWithCash();
    },
    pay: async () => {
      const buyer = pick(buyers);
      if ((await buyer?.cart())?.count === 0) await buyer?.add(variant);
      const delivery = pick(["post", "post", "collect"]) ?? "post";
      const paying = await buyer?.goToPay({ delivery });
      if (!paying?.bank) return;
      const { bank, url } = paying;
      if (next() < 0.2) return;
      const how = pick([{}, {}, { days: 3 }, { days: 3 }, { days: 2, bounces: true }]);
      if (next() < 0.7) await shop.pay(bank, how);
      else late.push(bank);
      await buyer?.comeBack(url);
    },
  };
  /** Pages of the bank that somebody left open. */
  const late: string[] = [];
  const incoming = async () => pick(await shop.staff("stock.expected", { variant }));
  const inTwoDays = () => new Date(shop.now() + 2 * day).toISOString().slice(0, 10);
  const others = {
    expectDelivery: async () => {
      const delivery = {
        id: `box ${story.length}`,
        variant,
        day: inTwoDays(),
        units: 3,
        sells: next() < 0.8,
      };
      await shop.staff("stock.expect", delivery);
      await shop.staff("stock.expect", delivery);
    },
    changeDay: async () => {
      const row = await incoming();
      if (row)
        await shop.staff("stock.reschedule", {
          id: row.id,
          from: row.day,
          day: inTwoDays(),
          tellBuyers: true,
        });
    },
    arrive: async () => {
      const row = await incoming();
      if (!row) return;
      const delivery = { id: row.id, units: pick([1, 2, 3]) ?? 3 };
      await shop.staff("stock.arrive", delivery);
      await shop.staff("stock.arrive", delivery);
      counted += delivery.units;
    },
    payLate: async () => {
      const bank = pick(late);
      if (bank !== undefined) await shop.pay(bank);
      await shop.compareWithBank();
    },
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
      const id = pick(await payments(byHand));
      if (id !== undefined) await neverCame(id, next() < 0.8 ? "owed" : "cancel");
    },
    /** A parcel comes back, and by then nobody waits for its money any more. */
    parcelOfNobody: () =>
      withOrder(
        `collects = 0 AND payment_id IN (SELECT id FROM payments WHERE ${byHand})`,
        async (id) => {
          const [order] = await shop.rows(
            "SELECT payment_id, fulfilment_state FROM shop_orders WHERE id = ?",
            id,
          );
          if (order?.["fulfilment_state"] !== "sent")
            await shop.staff("orders.send", { id, tracking: null });
          const { parcels } = await shop.staff("orders.get", { order: id });
          const { instead } = await neverCame(String(order?.["payment_id"]), "owed");
          const bill = { payment: instead ?? "", cancels: false };
          await shop.staff("money.take_bill_back", bill);
          for (const { id: parcel, state } of parcels)
            if (state === "sent")
              await shop.staff("orders.step_back", { id, parcel, from: "sent" });
        },
      ),
    takeBillBack: async () => {
      const id = pick(await payments("state = 'open' AND bill IS NOT NULL"));
      if (id !== undefined)
        await shop.staff("money.take_bill_back", { payment: id, cancels: false });
    },
    count: async () => {
      const [seen] = await shop.staff("stock.of", { products: [jumper.id] });
      const { onShelf: from, revision } = seen!;
      const to = Math.max(0, (from ?? 0) + (pick([-3, -1, 1, 2, 3]) ?? 0));
      const changes = [{ product: jumper.id, variant, revision, from, to }];
      await shop.staff("stock.count", { once: `count ${story.length}`, changes });
      counted += to - (from ?? 0);
    },
    warning: async () => {
      const lowAt = pick([null, 1, 4, 8]) ?? null;
      await shop.staff("stock.set_warnings", {
        usual: pick([2, 5, 7]) ?? 4,
        changes: [{ variant, lowAt }],
      });
    },
    receive: async () => {
      const things = [{ variant, units: 1 + Math.floor(next() * 3) }];
      // Somebody presses twice.
      for (const _ of ["once", "again"])
        await shop.staff("stock.receive", { once: `receive ${story.length}`, things });
      counted += things[0]?.units ?? 0;
    },
    takeOut: async () => {
      const reason = pick(["damaged", "lost", "sold"] as const) ?? "lost";
      const once = `out ${story.length}`;
      await shop.staff("stock.take_out", { once, reason, things: [{ variant, units: 1 }] });
      counted -= 1;
    },
    send: () =>
      withOrder("collects = 0", (id) => shop.staff("orders.send", { id, tracking: null })),
    sendWithCourier: () =>
      withOrder(
        "collects = 0 AND paid_at IS NOT NULL AND fulfilment_state IN ('unsent', 'packed', 'part_sent')",
        async (id) => {
          const { lines } = await shop.staff("orders.get", { order: id });
          const items = lines.flatMap(({ id: line, toSend }) =>
            toSend > 0 ? [{ line, quantity: toSend }] : [],
          );
          if (!items.length) return;
          const offer = await quote(shop, id);
          const { tracking } = await shop.staff("couriers.book", { ...offer, items });
          await shop.staff("orders.send", { id, items, once: offer.id, tracking });
        },
      ),
    sendPart: () =>
      withOrder("collects = 0 AND released_at IS NOT NULL", async (id) => {
        const { lines } = await shop.staff("orders.get", { order: id });
        const line = pick(lines.filter(({ toSend }) => toSend > 0));
        const items = [{ line: line?.id ?? "", quantity: 1 }];
        if (line) await shop.staff("orders.send", { id, items, tracking: null });
      }),
    ready: () => withOrder("collects = 1", (id) => shop.staff("orders.ready", { id })),
    collected: () => withOrder("collects = 1", (id) => shop.staff("orders.collected", { id })),
    stepBack: () =>
      withOrder("fulfilment_state <> 'unsent'", async (id) => {
        const { parcels } = await shop.staff("orders.get", { order: id });
        const parcel = pick(parcels)?.id ?? "";
        const from = pick(["ready", "sent", "collected"] as const) ?? "sent";
        await shop.staff("orders.step_back", { id, parcel, from });
      }),
    comesBack: () =>
      withOrder("released_at IS NOT NULL", async (id) => {
        const { lines } = await shop.staff("orders.get", { order: id });
        const from = pick(["shelf", "buyer"] as const) ?? "shelf";
        const line = pick(
          lines.filter(({ toSend, withBuyer }) => (from === "shelf" ? toSend : withBuyer) > 0),
        );
        if (!line) return;
        const things = [{ line: line.id, quantity: 1, restock: true }];
        const once = `back ${story.length}`;
        const isRefunded = next() < 0.5;
        const amount = await shop.staff("orders.price_of", { id, from, things });
        if (isRefunded && amount.$money[0] > 0)
          await shop.staff("orders.take_back_and_refund", { id, once, from, things, amount });
        else await shop.staff("orders.take_back", { id, once, from, things });
      }),
    report: () =>
      withOrder("collects = 0", async (id) => {
        const { parcels } = await shop.staff("orders.get", { order: id });
        const parcel = pick(parcels.filter(({ state }) => state !== "packed"));
        const state = pick(["sent", "refused", "delivered", "back", "back", "lost"] as const);
        if (!parcel || state === undefined) return;
        const [first] = parcel.things;
        const isTorn = state === "back" && first !== undefined && next() < 0.5;
        // Code doesn't say what is torn, and what it says can be older than the last report.
        const isCode = next() < 0.4;
        await shop.staff("orders.report", {
          id,
          parcel: parcel.number,
          state,
          ...(isTorn && !isCode && { unfit: [{ line: first.line, quantity: 1 }] }),
          ...(!isTorn && !isCode && state === "back" && { unfit: [] }),
          ...(isCode && { at: shop.now() - Math.floor(next() * 3) * 60 * 60_000 }),
        });
      }),
    /** Two parcels with the same thing are lost, and somebody cancels the first one twice. */
    cancelTwice: () =>
      withOrder("collects = 0 AND released_at IS NOT NULL", async (id) => {
        const { lines, parcels } = await shop.staff("orders.get", { order: id });
        const line = lines.find(({ toSend }) => toSend >= 2);
        if (!line) return;
        const first = Math.max(0, ...parcels.map(({ number }) => number)) + 1;
        for (const parcel of [first, first + 1]) {
          const items = [{ line: line.id, quantity: 1 }];
          await shop.staff("orders.send", { id, items, tracking: null });
          await shop.staff("orders.report", { id, parcel, state: "lost" });
        }
        const cancel = (once: string) =>
          shop.staff("orders.cancel_parcel", { id, once, parcel: first });
        await cancel(`twice ${story.length}`);
        await expect(cancel(`twice ${story.length} again`)).rejects.toThrow(/changed this order/u);
      }),
    /** A parcel doesn't arrive, and staff decide what happens with its things. */
    roundTrip: () =>
      withOrder("collects = 0 AND released_at IS NOT NULL", async (id) => {
        const read = () => shop.staff("orders.get", { order: id });
        if (!(await read()).parcels.some(({ state }) => state === "sent"))
          await shop.staff("orders.send", { id, tracking: null });
        const [sent] = (await read()).parcels.filter(({ state }) => state === "sent");
        if (!sent) return;
        const { number: parcel, things } = sent;
        const unfit = next() < 0.5 ? things.map(({ line }) => ({ line, quantity: 1 })) : [];
        if (next() < 0.7) await shop.staff("orders.report", { id, parcel, state: "back", unfit });
        else await shop.staff("orders.report", { id, parcel, state: "lost" });
        await shop.advance(1);

        const once = `trip ${story.length}`;
        const amount = { $money: [500, "GBP"] } as const;
        const decide = pick([
          () => shop.staff("orders.send_again", { id, parcel }),
          () => shop.staff("orders.cancel_parcel", { id, once, parcel }),
          () => shop.staff("orders.cancel_parcel_and_refund", { id, once, parcel, amount }),
          () => shop.staff("orders.cancel", { id }),
          async () => null,
        ]);
        await decide?.();
        // One that was lost turns up, or a piece was looked at again.
        if (next() < 0.3) await shop.staff("orders.report", { id, parcel, state: "back" });
        if (next() < 0.3)
          await shop.staff("orders.report", { id, parcel, state: "back", unfit: [] });
        if (next() < 0.3) await shop.staff("orders.report", { id, parcel, state: "delivered" });
      }),
    dispute: async () => {
      const paid = pick(await shop.paymentsAtBank());
      if (paid) await shop.dispute(paid.reference, 300);
    },
    /** Orders keep the tax that they were made with. */
    rate: async () => {
      const percent = pick([0, 5, 17.5, 20]) ?? 20;
      const parts = next() < 0.2 ? [] : [{ name: "VAT", percent }];
      const usual = { country: "GB", region: "", kind: null, cheaper: null };
      await shop.staff("taxes.save_rate", { ...usual, from: today(), parts });
    },
    refusingBank: async () => {
      await shop.bankAnswersRefunds(pick(["done", "refused"]) ?? "done");
    },
    backup: async () => {
      if (!restore) {
        restore = { run: await shop.backUp(), counted, free: (await stock())?.stock ?? 0 };
        return;
      }
      await restore.run();
      ({ counted } = restore);
      restore = null;
    },
    hour: async () => {
      await shop.advance(60 * 60_000);
    },
    day: async () => {
      await shop.advance(day);
    },
    month: async () => {
      await shop.advance(32 * day);
      // An unpaid order can have had a parcel already. Its damaged pieces stay lost after cleanup.
      const losses = await shop.rows(`SELECT o.id, sum(x.unfit) AS quantity FROM shop_orders o
        JOIN shop_parcels p ON p.order_id = o.id JOIN shop_parcel_lines x ON x.parcel_id = p.id
        WHERE o.status = 'cancelled' AND o.paid_at IS NULL AND p.decided IS NOT NULL
        GROUP BY o.id HAVING sum(x.unfit) > 0`);
      await shop.runJob("shop.tidy", {});
      for (const { id, quantity } of losses)
        if (!(await shop.rows("SELECT 1 FROM shop_orders WHERE id = ?", String(id))).length)
          counted -= Number(quantity);
    },
  };

  /** With the steps, so that whoever breaks something reads how. */
  const now = async () => {
    const [out] = await shop.rows(`SELECT coalesce(sum(l.quantity - l.cancelled - l.returned), 0)
      AS quantity FROM shop_orders o JOIN shop_order_lines l ON l.order_id = o.id
      WHERE l.kind = 'item' AND o.status <> 'draft'`);
    // Once staff have decided, what is torn or lost is neither in the stock nor anybody's.
    const [gone] = await shop.rows(`SELECT coalesce(sum(unfit), 0) AS quantity
      FROM shop_parcel_lines x JOIN shop_parcels p ON p.id = x.parcel_id WHERE decided IS NOT NULL`);
    const free = (await stock())?.stock ?? 0;
    const pieces = Number(out?.["quantity"]) + Number(gone?.["quantity"]) + free;
    const broken = await brokenRules(shop);
    const deliveries = await shop.staff("stock.expected", { variant });
    if (deliveries.length) {
      const orders = await shop.staff("orders.list", {
        show: "all",
        cursor: null,
        limit: 100,
        search: null,
      });
      const { stock: free = 0, toSend = 0 } = (await stock()) ?? {};
      const short = Math.min(toSend, Math.max(0, -(free ?? 0)));
      const promised = deliveries.reduce((sum, row) => (row.sells ? sum + row.units : sum), 0);
      const waiting = orders.items.reduce((sum, order) => sum + order.waiting, 0);
      const missing = orders.items.reduce((sum, order) => sum + order.missing, 0);
      if (waiting !== Math.min(short, promised) || missing + waiting !== short)
        broken["orders disagree with the shelf and deliveries"] = [
          { missing, waiting, short, promised },
        ];
    }
    return {
      story: [...story],
      pieces,
      free,
      broken,
      unheard: await unheard(shop),
      carts: await carts(),
    };
  };

  for (let step = 0; step < steps; step += 1) {
    const isOfBuyers = next() < 0.5;
    const all: readonly (readonly [string, () => Promise<object | null | void>])[] = Object.entries(
      isOfBuyers ? ofBuyers : others,
    );
    // Late money and mistakes need some of these after each other.
    const often = all.filter(([one]) =>
      /^(?:pay|cash|mistake|send|collected|hour|parcel|report|round|cancelTwice)/u.test(one),
    );
    const [name, work] = pick([...all, ...often, ...often]) ?? ["nothing", async () => {}];
    story.push(name);
    const freeBefore = await startingStock(name);
    const heard = shop.events.length;
    // Late money can place an order, and old carts are forgotten after a month.
    const mayChange =
      isOfBuyers || ["month", "cash", "payLate", "backup", "hour", "day"].includes(name);
    const before = mayChange ? null : await carts();
    const tooMuch = isOfBuyers ? await keptTooMuch(shop) : 0;
    const checkRollback = [
      "send",
      "sendPart",
      "ready",
      "collected",
      "stepBack",
      "comesBack",
      "count",
      "report",
      "takeOut",
      "arrive",
      "expectDelivery",
      "changeDay",
    ].includes(name);
    const tables = checkRollback || name === "rate" ? await shopTables(shop) : null;
    let changed: readonly string[] = [];
    try {
      await work();
      if (name === "rate" && tables) changed = await changedIn(shop, tables);
    } catch (error) {
      if (error instanceof Refusal) {
        const invalidReturn = name === "comesBack" && error.code === "invalid";
        if (error.code !== "condition" && !invalidReturn) throw error;
      } else if (!isOfBuyers || !String(error).match(/Nobody can (?:pay|order)/u)) throw error;
      if (tables) changed = await changedIn(shop, tables);
    }
    await shop.settle();
    await shop.compareWithBank();
    const { free, ...after } = await now();
    const moves = shop.events.slice(heard).filter(({ name }) => name === "stock.changed");
    const change = moves.reduce((sum, { event }) => sum + Number(event["units"]), 0);
    const isKeptTwice = isOfBuyers && (await keptTooMuch(shop)) > tooMuch;
    expect({ ...after, change, isKeptTwice, changed, misread }).toEqual({
      change: free - freeBefore,
      story,
      changed: [],
      pieces: counted,
      broken: {},
      misread: [],
      unheard: [],
      isKeptTwice: false,
      carts: before ?? after.carts,
    });
  }
  await checkDisputes(shop);
}

async function checkDisputes(shop: Shop) {
  const { items } = await shop.staff("money.payments", {
    show: "disputed",
    limit: 100,
    cursor: null,
    search: "",
  });
  const receipts = await Promise.all(items.map(({ id }) => shop.staff("money.payment", { id })));
  const disputes = (await shop.refunds()).filter(({ why }) => why === "dispute");
  const disputedReceipts = new Set<string>();
  for (const { payment, id, minorUnits } of disputes) {
    const receipt = receipts.find(({ attempts }) =>
      attempts.some(({ reference }) => reference === payment),
    );
    assert.isDefined(receipt);
    disputedReceipts.add(receipt.id);
    // A dispute can settle a refund already owed, leaving no disputed balance.
    expect(receipt.refunds.filter(({ reference }) => reference === id)).toMatchObject([
      { state: "done", amount: pounds(minorUnits) },
    ]);
  }
  expect(receipts).toHaveLength(disputedReceipts.size);
}

it.each(Array.from({ length: 12 }, (_, seed) => seed + 1))(
  "keeps the rules of an order, whatever people do in between (%i)",
  walk,
  60_000,
);

it("counts a dispute toward a refused cancellation refund after an equal ordinary refund", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1000, 1] } });
  const buyer = browserOf(shop, "asha");
  await buyer.add(jumper.ids["S"] ?? "");
  const id = await buyer.buy({ delivery: "collect" });
  const { payment } = await shop.staff("orders.get", { order: id });
  assert.isNotNull(payment);
  const receipt = () => shop.staff("money.payment", { id: payment });
  const [paid] = await shop.paymentsAtBank();
  assert.isDefined(paid);
  await shop.dashboardRefund(paid.reference, 300);
  await shop.compareWithBank();
  const [refund] = await shop.refunds();
  assert.isDefined(refund);
  await shop.bankAnswersRefunds("refused");
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  expect(await receipt()).toMatchObject({ goingBack: pounds(700) });

  expect(await shop.dispute(paid.reference, 300)).toBe(true);
  await shop.compareWithBank();
  await shop.compareWithBank();
  await checkDisputes(shop);
  expect(await receipt()).toMatchObject({
    disputed: pounds(0),
    goingBack: pounds(400),
    retained: pounds(400),
    refunds: expect.arrayContaining([
      expect.objectContaining({ reference: refund.id, amount: pounds(300), state: "done" }),
    ]),
  });
});
