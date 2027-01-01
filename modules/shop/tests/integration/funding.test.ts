import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, browserOf } from "../buyer.ts";
import { day, mira, openShop, pounds } from "../site.ts";
import { splitOrder, twoParcels } from "../split-order.ts";

it("starts with full payment and keeps a newer deposit rate when two staff edit it", async () => {
  const shop = await openShop();
  expect((await shop.staff("ways_to_pay.get", {})).depositRate).toBeNull();
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 3750 });
  await expect(
    shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2000 }),
  ).rejects.toMatchObject({ code: "condition" });
  expect((await shop.staff("ways_to_pay.get", {})).depositRate).toBe(3750);
});

it("commits stock at deposit and releases the order once after a lost balance reply", async () => {
  const { shop, buyer, id, show, link, stock } = await splitOrder();
  expect(link.amount).toEqual(pounds(9000));
  expect(shop.emails.some((email) => email.text?.includes(link.url))).toBe(true);
  const receipt = shop.emails.find((email) => email.text?.includes("/pakshi/order/"));
  expect(receipt?.text).toMatch(/Total: £120.00[^]*Paid: £30.00[^]*Balance: £90.00/u);
  expect(await show()).toMatchObject({
    total: pounds(12000),
    tax: pounds(2000),
    paid: pounds(3000),
    isReleased: false,
  });
  expect(await stock()).toEqual({ stock: 1, held: 0, toSend: 1 });
  await expect(shop.staff("orders.send", { id, tracking: null })).rejects.toMatchObject({
    code: "condition",
  });
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await shop.bankAnswers(false);
  await buyer.comeBack(link.url);
  expect(await buyer.order(id)).toMatchObject({
    status: "unpaid",
    paid: pounds(3000),
    checking: pounds(9000),
    receipts: [{ purpose: "deposit", amount: pounds(3000) }],
    declined: false,
    toPay: null,
  });
  const waiting = await shop.staff("orders.list", { show: "unpaid", cursor: null, search: null });
  expect(waiting.items).toMatchObject([
    {
      id,
      funding: { paid: pounds(3000), checking: pounds(9000), due: pounds(9000) },
    },
  ]);
  expect((await buyer.agree(link.url)).bank).toBeNull();
  await shop.bankAnswers(true);
  await buyer.comeBack(link.url);
  await shop.compareWithBank();
  await buyer.comeBack(link.url);
  expect(await stock()).toEqual({ stock: 1, held: 0, toSend: 1 });
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 3000 }, { minorUnits: 9000 }]);
  expect(await show()).toMatchObject({ paid: pounds(12000), isReleased: true });
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toHaveLength(1);
  expect(shop.heard.filter((event) => event.name === "order.paid")).toHaveLength(1);
});

it("allows another balance attempt only after a confirmed decline, even after the cart hold has expired", async () => {
  const { shop, buyer, id, link } = await splitOrder();
  await shop.advance(day);
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank, { days: 1, bounces: true });
  await buyer.comeBack(link.url);
  expect(await buyer.order(id)).toMatchObject({
    checking: pounds(9000),
    declined: false,
    toPay: null,
  });
  await shop.advance(2 * day);
  expect(await buyer.order(id)).toMatchObject({
    paid: pounds(3000),
    checking: pounds(0),
    declined: true,
    toPay: link,
  });
  const order = await buyer.order(id);
  assert.isNotNull(order);
  expect((await buyer.comeBack(link.url)).location).toBe(new URL(order.url).pathname);
  expect((await browserOf(shop, "other").comeBack(link.url)).location).toBe(
    new URL(link.url).pathname,
  );
  const retry = await buyer.agree(link.url);
  assert.isNotNull(retry.bank);
  await shop.pay(retry.bank);
  await buyer.comeBack(link.url);
  expect(await buyer.order(id)).toMatchObject({
    paid: pounds(12000),
    declined: false,
    toPay: null,
  });
});

it("keeps the first shirt on the deposit when a transfer pays for the second shirt and coat", async () => {
  const { shop, id, show } = await splitOrder();
  const { lines, funding } = await show();
  const [first, second, coat] = lines;
  assert.isDefined(first);
  assert.isDefined(second);
  assert.isDefined(coat);
  assert.isNotNull(funding);
  const [deposit, balance] = funding.payments;
  assert.isDefined(deposit);
  assert.isDefined(balance);
  await shop.staff("money.record", {
    payment: balance.id,
    way: "transfer",
    day: "2027-03-10",
    buyer: null,
  });
  const settled = await shop.staff("orders.funding", { id });
  expect(settled).toMatchObject({
    paid: pounds(12000),
    credit: pounds(0),
    due: pounds(0),
    payments: [
      {
        id: deposit.id,
        purpose: "deposit",
        state: "paid",
        amount: pounds(3000),
        allocations: [{ line: first.id, amount: pounds(3000) }],
      },
      {
        id: balance.id,
        purpose: "balance",
        state: "paid",
        way: "transfer",
        amount: pounds(9000),
        allocations: [
          { line: second.id, amount: pounds(3000) },
          { line: coat.id, amount: pounds(6000) },
        ],
      },
    ],
  });
  expect(await shop.staff("shop.sales", { from: 0, until: shop.now() + day })).toMatchObject({
    orders: 1,
    total: pounds(12000),
  });
});

it("lets packers read the items without funding, prices or customer contact details", async () => {
  const { shop, id } = await splitOrder();
  const packer = { staff: { ...mira, permissions: ["orders.read", "orders.fulfil"] as const } };
  await expect(shop.staff("orders.funding", { id }, packer)).rejects.toMatchObject({
    code: "not_allowed",
  });
  const order = await shop.staff("orders.get", { order: id }, packer);
  expect(order).toMatchObject({
    funding: null,
    payment: null,
    paid: { $money: null },
    total: { $money: null },
    phone: null,
    address: null,
    buyer: { email: "" },
    accountId: null,
    personId: null,
  });
  expect(order.lines[0]).toMatchObject({
    title: "Oxford shirt",
    quantity: 1,
    price: { $money: null },
  });
  const list = await shop.staff("orders.list", { show: "all", cursor: null, search: null }, packer);
  expect(list.items).toMatchObject([
    { id, funding: null, buyer: { email: "" }, total: { $money: null } },
  ]);
});

it("keeps the retained £10 and its VAT invoiced after a £50 cancellation", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const coat = await addProduct(shop, { sizes: { M: [6000, 2] } });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(coat.ids["M"] ?? "");
  const id = await buyer.buy({ delivery: "collect" });
  const { payment } = await shop.staff("orders.get", { order: id });
  assert.isNotNull(payment);
  const { left, seen } = await shop.staff("money.prepare_refund", { payment, left: null });
  const cancel = { payment, amount: pounds(5000), left, seen, keep: false, once: "cancel" };
  await shop.staff("money.refund", cancel);
  await shop.staff("money.refund", cancel);
  await shop.settle();
  const sales = () => shop.staff("shop.sales", { from: 0, until: shop.now() + 1, order: id });
  expect(await shop.staff("orders.get", { order: id })).toMatchObject({ status: "cancelled" });
  expect(await sales()).toMatchObject({
    refunded: pounds(5000),
    retained: pounds(1000),
    credited: pounds(5000),
    tax: pounds(167),
  });
  const rest = await shop.staff("money.prepare_refund", { payment, left: null });
  await shop.staff("money.refund", {
    payment,
    amount: pounds(1000),
    left: rest.left,
    seen: rest.seen,
    keep: true,
    once: "rest",
  });
  await shop.settle();
  expect(await sales()).toMatchObject({
    refunded: pounds(6000),
    credited: pounds(6000),
    tax: pounds(0),
  });
});

it("credits a paid invoice once when the order is cancelled", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const coat = await addProduct(shop, { sizes: { M: [6000, 2] } });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(coat.ids["M"] ?? "");
  const id = await buyer.buy({ delivery: "collect" });
  await shop.staff("orders.cancel", { id });
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  expect(
    await shop.staff("shop.sales", { from: 0, until: shop.now() + 1, order: id }),
  ).toMatchObject({
    invoiced: pounds(6000),
    credited: pounds(6000),
    tax: pounds(0),
    refunded: pounds(6000),
  });
});

it("credits only the coat when cancelling after both shirts were refunded", async () => {
  const { shop, id, things } = await twoParcels();
  await shop.staff("orders.take_back_and_refund", {
    id,
    once: "shirts",
    from: "buyer",
    things,
    amount: pounds(6000),
  });
  await shop.settle();
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  expect(await shop.staff("invoices.about", { source: "shop", sourceId: id })).toMatchObject([
    { kind: "invoice", gross: pounds(12000) },
    { kind: "credit_note", gross: pounds(6000), net: pounds(5000) },
    { kind: "credit_note", gross: pounds(6000), net: pounds(5000) },
  ]);
  expect(
    await shop.staff("shop.sales", { from: 0, until: shop.now() + 1, order: id }),
  ).toMatchObject({
    refunded: pounds(12000),
    credited: pounds(12000),
    tax: pounds(0),
  });
});

it("cancels a deposit order without leaving a live balance link or stranding the deposit", async () => {
  const { shop, id, buyer, show, link, stock } = await splitOrder();
  expect(await shop.staff("orders.prepare_cancel", { id })).toMatchObject({ left: pounds(3000) });
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  expect(await show()).toMatchObject({ status: "cancelled", refunded: pounds(3000) });
  expect((await buyer.agree(link.url)).bank).toBeNull();
  expect(await stock()).toEqual({ stock: 2, held: 0, toSend: 0 });
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 3000 }]);
});

it.each(["deposit", "balance"] as const)(
  "requires whole-order cancellation instead of cancelling the %s alone",
  async (purpose) => {
    const { shop, buyer, id, link, show } = await splitOrder();
    if (purpose === "balance") {
      const { bank } = await buyer.agree(link.url);
      assert.isNotNull(bank);
      await shop.pay(bank);
      await buyer.comeBack(link.url);
    }
    const tender = (await show()).funding?.payments.find((p) => p.purpose === purpose);
    assert.isDefined(tender);
    const payment = tender.id;
    const { left, seen, cancels } = await shop.staff("money.prepare_refund", {
      payment,
      left: null,
    });
    await expect(
      shop.staff("money.refund", {
        payment,
        amount: left,
        left,
        seen,
        keep: false,
        once: "single",
      }),
    ).rejects.toMatchObject({ code: "condition" });
    expect(cancels).toBeNull();
    expect(await shop.refunds()).toEqual([]);
    await shop.staff("orders.cancel", { id });
    await shop.staff("orders.cancel", { id });
    await shop.settle();
    expect(await show()).toMatchObject({
      status: "cancelled",
      refunded: pounds(purpose === "balance" ? 12000 : 3000),
    });
  },
);

it("retains the allocation of a refunded deposit when old carts are cleared", async () => {
  const { shop, id, show } = await splitOrder();
  const [shirt] = (await show()).lines;
  assert.isDefined(shirt);
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  await shop.advance(31 * day);
  await shop.runJob("shop.tidy", {});
  expect(await show()).toMatchObject({
    status: "cancelled",
    funding: {
      payments: [
        {
          purpose: "deposit",
          refunded: pounds(3000),
          allocations: [{ line: shirt.id, amount: pounds(3000) }],
        },
        { purpose: "balance", state: "closed" },
      ],
    },
  });
});

it("keeps a corrected balance payable after the usual two-week bill deadline", async () => {
  const { shop, id, show, buyer } = await splitOrder();
  const payment = (await show()).payment;
  assert.isNotNull(payment);
  await shop.staff("money.record", { payment, way: "transfer", day: "2027-03-10", buyer: null });
  const { left, sharesOrder } = await shop.staff("money.payment", { id: payment });
  expect(sharesOrder).toBe(true);
  const correction = { payment, left, reason: "Transfer for another order", due: null };
  await expect(
    shop.staff("money.was_a_mistake", { ...correction, outcome: "cancel" }),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.staff("money.was_a_mistake", { ...correction, outcome: "owed" });
  await shop.advance(16 * day);
  const current = await buyer.order(id);
  assert.isOk(current?.toPay);
  expect(current.toPay.amount).toEqual(pounds(9000));
  const { bank } = await buyer.agree(current.toPay.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(current.toPay.url);
  expect(await show()).toMatchObject({ paid: pounds(12000), isReleased: true });
});

it("does not recharge a £5 goodwill refund when settling the £90 balance", async () => {
  const { shop, id, show, buyer, link } = await splitOrder();
  const deposit = (await show()).funding?.payments[0];
  assert.isDefined(deposit);
  const payment = deposit.id;
  const { left, seen } = await shop.staff("money.prepare_refund", { payment, left: null });
  const refund = { payment, amount: pounds(500), left, seen, keep: true, once: "thanks" };
  await shop.staff("money.refund", refund);
  await shop.staff("money.refund", refund);
  await shop.settle();
  expect(await buyer.order(id)).toMatchObject({
    due: pounds(9000),
    toPay: link,
    refunded: pounds(500),
  });
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(link.url);
  expect(await show()).toMatchObject({
    isReleased: true,
    funding: { retained: pounds(11500), due: pounds(0), credit: pounds(0) },
  });
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 3000 }, { minorUnits: 9000 }]);
});

it("holds a disputed deposit without reopening debt and restores the balance on a win", async () => {
  const { shop, buyer, id, show, link, stock } = await splitOrder();
  await shop.takeBack(500);
  expect((await browserOf(shop, "another").agree(link.url)).bank).toBeNull();
  expect(await buyer.order(id)).toMatchObject({
    held: true,
    disputed: pounds(500),
    retained: pounds(2500),
    receipts: [{ purpose: "deposit", disputed: pounds(500), refunded: pounds(0) }],
    toPay: null,
    due: pounds(9000),
    refunded: pounds(0),
  });
  expect(await show()).toMatchObject({
    isReleased: false,
    refunded: null,
    funding: { disputed: pounds(500), retained: pounds(2500), held: true },
  });
  const queue = await shop.staff("orders.list", { show: "all", cursor: null, search: null });
  expect(queue.items[0]).toMatchObject({
    id,
    refunded: null,
    funding: { held: true, disputed: pounds(500), refunded: pounds(0), due: pounds(9000) },
  });
  expect(await stock()).toEqual({ stock: 1, held: 0, toSend: 1 });
  const [dispute] = await shop.refunds();
  assert.isDefined(dispute);
  await shop.decide(dispute.id, "won");
  await shop.compareWithBank();
  expect(await buyer.order(id)).toMatchObject({ held: false, toPay: link, due: pounds(9000) });
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 3000 }]);
});

it("blocks handover while a paid balance is disputed and releases it once after a win", async () => {
  const { shop, buyer, id, show, link } = await splitOrder();
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(link.url);
  const balance = (await shop.paymentsAtBank()).find((p) => p.minorUnits === 9000);
  assert.isDefined(balance);
  await shop.dispute(balance.reference, 500);
  await shop.compareWithBank();
  await expect(shop.staff("orders.send", { id, tracking: null })).rejects.toMatchObject({
    code: "condition",
  });
  expect(await show()).toMatchObject({
    isReleased: false,
    funding: { held: true, disputed: pounds(500), due: pounds(0) },
  });
  const [dispute] = await shop.refunds();
  assert.isDefined(dispute);
  await shop.decide(dispute.id, "won");
  await shop.compareWithBank();
  expect(await show()).toMatchObject({
    isReleased: true,
    funding: { held: false, disputed: pounds(0) },
  });
  expect(shop.heard.filter((event) => event.name === "order.paid")).toHaveLength(1);
});

it("replays cancellation without returning either original payment twice", async () => {
  const { shop, id, buyer, show, link } = await splitOrder();
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(link.url);
  expect(await shop.staff("orders.prepare_cancel", { id })).toMatchObject({ left: pounds(12000) });
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  const { cancellationApproval } = await show();
  assert.isString(cancellationApproval);
  const restore = await shop.backUp();
  await restore();
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  const order = await show();
  expect(order).toMatchObject({
    status: "cancelled",
    refunded: pounds(12000),
    cancellationApproval,
  });
  assert.isNotNull(order.funding);
  expect(order.funding.payments).toHaveLength(2);
  for (const payment of order.funding.payments) {
    expect(await shop.staff("money.payment", { id: payment.id })).toMatchObject({
      approvals: [{ id: cancellationApproval, amount: pounds(12000), keep: false }],
      refunds: [{ approval: cancellationApproval, amount: payment.amount }],
    });
  }
  const refunds = await shop.refunds();
  expect(refunds.map((r) => r.minorUnits).sort((a, b) => a - b)).toEqual([3000, 9000]);
  expect(new Set(refunds.map((r) => r.payment)).size).toBe(2);
});

it("requires a fresh full-price quote when a deposit would leave less than the bank minimum", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const item = await addProduct(shop, { sizes: { S: [100, 2] } });
  const buyer = browserOf(shop, "sophie");
  await buyer.add(item.ids["S"] ?? "");
  const checkout = new URL(await buyer.checkout()).pathname.split("/").at(-1) ?? "";
  const typed = {
    name: "Sophie Bell",
    email: "sophie@home.example",
    country: "GB",
    delivery: "collect",
  };
  const request = { checkout, language: null };
  const who = { visitor: buyer.visitor };
  const pickup = async () => {
    const page = await shop.call(
      "shop.open_checkout",
      { ...request, chosen: typed, from: null },
      who,
    );
    if (!page || !("deliveries" in page)) throw new Error("No checkout");
    const offer = page.deliveries.find((one) => one.collects);
    assert.isDefined(offer);
    return offer;
  };
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 3750 });
  const first = await pickup();
  expect(first).toMatchObject({ deposit: pounds(38), balance: pounds(62) });
  await shop.staff("ways_to_pay.save_deposit", { from: 3750, rate: 7500 });
  await expect(
    shop.call(
      "shop.place_order",
      { ...request, typed, seen: first.seen, acceptedChanges: true },
      who,
    ),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await pickup()).toMatchObject({ total: pounds(100), deposit: null, balance: null });
  expect(await shop.paymentsAtBank()).toEqual([]);
  await shop.staff("ways_to_pay.save_deposit", { from: 7500, rate: 2500 });
  expect(await pickup()).toMatchObject({ deposit: null, balance: null });
  await buyer.buy({ delivery: "collect" });
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 100 }]);
});

it("does not turn an earlier full payment into an equal deposit on a larger cart", async () => {
  const shop = await openShop();
  await addDeliveries(shop);
  const item = await addProduct(shop, { sizes: { S: [3000, 5] } });
  const buyer = browserOf(shop, "sophie");
  const variant = item.ids["S"] ?? "";
  await buyer.add(variant);
  const first = await buyer.goToPay({ delivery: "collect" });
  assert.isNotNull(first.bank);
  await shop.pay(first.bank);
  await shop.staff("ways_to_pay.save_deposit", { from: null, rate: 2500 });
  await buyer.add(variant, 3);
  await buyer.goToPay({ delivery: "collect" });
  const id = await buyer.orderAt(await buyer.comeBack(first.url));
  expect(await buyer.order(id)).toMatchObject({
    status: "paid",
    total: pounds(3000),
    paid: pounds(3000),
    deposit: null,
    toPay: null,
  });
  expect((await buyer.cart()).count).toBe(3);
});

it("keeps the shirts and coat on their own parcels without reallocating the two payments", async () => {
  const { shop, buyer, id, show, link } = await splitOrder();
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(link.url);
  const { lines, revision, funding, buyer: customer } = await show();
  const [small, medium, coat] = lines;
  assert.isDefined(small);
  assert.isDefined(medium);
  assert.isDefined(coat);
  const shirts = [
    { line: small.id, quantity: 1 },
    { line: medium.id, quantity: 1 },
  ];
  const first = { id, revision, once: "shirts", tracking: "RM1", items: shirts };
  const business = { actor: "business", staff: null } as const;
  const { parcel } = await shop.staff("orders.send", first, business);
  expect(await show()).toMatchObject({
    status: "part_sent",
    lines: [{ toSend: 0 }, { toSend: 0 }, { toSend: 1 }],
  });
  const correction = { id, parcel, tracking: "RM1B", tellBuyer: false };
  await shop.staff("orders.correct_tracking", correction);
  await shop.staff("orders.correct_tracking", correction);
  const second = {
    id,
    revision: (await show()).revision,
    once: "coat",
    tracking: "RM2",
    items: [{ line: coat.id, quantity: 1 }],
  };
  await shop.staff("orders.change_buyer", {
    id,
    revision: second.revision,
    ...customer,
    phone: null,
    address: {
      line1: "2 Mill Street",
      line2: "",
      city: "Leeds",
      region: "",
      postcode: "LS1 1AA",
      country: "GB",
    },
  });
  await expect(shop.staff("orders.send", second, business)).rejects.toMatchObject({
    code: "condition",
  });
  await shop.staff("orders.send", { ...second, revision: (await show()).revision }, business);
  expect(await shop.staff("orders.send", first, business)).toEqual({ parcel });
  await expect(
    shop.staff("orders.send", { ...first, tracking: "RM3" }, business),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.staff("orders.report", { id, parcel: 1, state: "delivered" }, business);
  await shop.settle();
  expect(await show()).toMatchObject({
    status: "sent",
    paid: pounds(12000),
    total: pounds(12000),
    tax: pounds(2000),
    funding,
    parcels: [
      {
        number: 1,
        address: { line1: "1 Mill Street" },
        tracking: "RM1B",
        trackingHistory: [{ tracking: "RM1" }],
        things: shirts,
      },
      { number: 2, address: { line1: "2 Mill Street" }, tracking: "RM2", things: second.items },
    ],
  });
  expect(await shop.staff("orders.slips", { orders: [id], only: { parcel } })).toMatchObject([
    {
      address: { line1: "1 Mill Street" },
      things: [{ title: "Oxford shirt" }, { title: "Oxford shirt" }],
    },
  ]);
  expect(await buyer.order(id)).toMatchObject({
    collect: null,
    paid: pounds(12000),
    toCome: [],
    parcels: [
      { tracking: "RM1B", things: shirts, history: [{ state: "delivered" }] },
      { tracking: "RM2", things: second.items, history: [] },
    ],
  });
  const packer = { staff: { ...mira, permissions: ["orders.read", "orders.fulfil"] as const } };
  expect((await shop.staff("orders.get", { order: id }, packer)).parcels).toMatchObject([
    { address: null, trackingHistory: [] },
    { address: null, trackingHistory: [] },
  ]);
  expect(shop.heard.filter(({ name }) => name === "order.sent")).toHaveLength(2);
});

it("sends a balance back when the bank accepts it after the order was cancelled", async () => {
  const { shop, id, buyer, link, show } = await splitOrder();
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.bankCloses(false);
  await shop.staff("orders.cancel", { id });
  await shop.settle();
  await shop.pay(bank);
  await buyer.comeBack(link.url);
  await shop.compareWithBank();
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 3000 }, { minorUnits: 9000 }]);
  expect(await shop.refunds()).toMatchObject([{ minorUnits: 3000 }, { minorUnits: 9000 }]);
  expect(await show()).toMatchObject({
    status: "cancelled",
    funding: { due: pounds(0), retained: pounds(0) },
  });
});
