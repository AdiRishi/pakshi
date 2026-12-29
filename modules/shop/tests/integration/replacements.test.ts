import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, allowCash, browserOf, stockOf } from "../buyer.ts";
import { shippedBeforeIncrease } from "../revised-order.ts";
import { mira, openShop, pounds } from "../site.ts";

async function failedDelivery() {
  const shop = await openShop();
  await addDeliveries(shop);
  await allowCash(shop);
  const shirts = await addProduct(shop, { sizes: { M: [1000, 4] } });
  const medium = shirts.ids["M"] ?? "";
  const buyer = browserOf(shop, "sophie");
  await buyer.add(medium);
  const id = await buyer.orderWithCash();
  const order = () => shop.staff("orders.get", { order: id });
  const stock = async () => (await stockOf(shop, shirts.id))(medium);
  await shop.staff("orders.send", { id, tracking: "RM1", once: "original" });
  const line = (await order()).lines[0]?.id ?? "";
  await shop.staff("orders.report", {
    id,
    parcel: 1,
    state: "back",
    unfit: [{ line, quantity: 1 }],
  });
  const request = {
    id,
    revision: (await order()).revision,
    parcel: 1,
    reason: "address",
    street: "Flat 3, 1 Mill Street",
    once: crypto.randomUUID(),
  } as const;
  return { shop, id, order, stock, request };
}

it("reserves one replacement at the corrected address and recovers the same claim after handover", async () => {
  const { shop, id, order, stock, request } = await failedDelivery();
  await shop.staff("orders.replace", request);
  expect(await stock()).toEqual({ stock: 2, held: 0, toSend: 1 });
  expect(await order()).toMatchObject({
    status: "to_send",
    address: { line1: request.street },
    total: pounds(1300),
    paid: pounds(0),
    parcels: [{ number: 1, state: "back", decided: "again", tracking: "RM1" }],
  });
  await shop.staff("orders.send", { id, tracking: "RM2", once: "replacement" });
  const business = { actor: "business", staff: null } as const;
  expect(await shop.staff("orders.replace", request, business)).toEqual({ id: request.once });
  expect(await shop.staff("orders.claims", { id }, business)).toMatchObject([
    { id: request.once, order: id, parcel: 1, kind: "replacement", reason: "address" },
  ]);
  const late = { id, parcel: 1, state: "delivered", at: shop.now() } as const;
  await shop.staff("orders.report", late, business);
  await shop.settle();
  await shop.staff("orders.report", late, business);
  await shop.settle();
  expect(await order()).toMatchObject({
    paid: pounds(1300),
    parcels: [
      { arrivedAt: late.at, address: { line1: "1 Mill Street" } },
      { tracking: "RM2", address: { line1: request.street } },
    ],
  });
  expect(shop.heard.filter((event) => event.name === "payment.paid")).toHaveLength(1);
  expect(await stock()).toEqual({ stock: 2, held: 0, toSend: 0 });
});

it("requires permission for both the address and the resend and rejects stale decisions", async () => {
  const { shop, id, order, stock, request } = await failedDelivery();
  for (const permissions of [["orders.fulfil"], ["orders.edit"]] as const)
    await expect(
      shop.staff("orders.replace", request, { staff: { ...mira, permissions } }),
    ).rejects.toMatchObject({ code: "not_allowed" });
  await shop.staff("orders.report", { id, parcel: 1, state: "back", unfit: [] });
  await expect(shop.staff("orders.replace", request)).rejects.toMatchObject({ code: "condition" });
  expect(await shop.staff("orders.claims", { id })).toEqual([]);
  expect(await stock()).toMatchObject({ stock: 3, toSend: 0 });
  await shop.staff("orders.replace", { ...request, revision: (await order()).revision });
  await expect(
    shop.staff("orders.replace", { ...request, street: "Wrong street" }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(await stock()).toMatchObject({ stock: 3, toSend: 1 });
});

async function lostShirts() {
  const order = await shippedBeforeIncrease();
  const { shop, id, get } = order;
  await shop.staff("orders.report", { id, parcel: 1, state: "lost" });
  const request = {
    id,
    parcel: 1,
    reason: "lost",
    street: "1 Mill Street",
    revision: (await get()).revision,
    once: crypto.randomUUID(),
  } as const;
  return { ...order, request };
}

it("queues a replacement for shipped shirts but waits for the coat balance before handover", async () => {
  const { shop, id, buyer, get, sent, request } = await lostShirts();
  await shop.staff("orders.replace", request);
  const dispatch = { id, items: [{ line: sent.id, quantity: 2 }], tracking: "REPLACEMENT" };
  await expect(shop.staff("orders.send", dispatch)).rejects.toMatchObject({ code: "condition" });
  expect(await get()).toMatchObject({
    isReleased: false,
    funding: { paid: pounds(12000), due: pounds(1800) },
    parcels: [{ state: "lost", decided: "again" }],
  });
  const link = (await buyer.order(id))?.toPay;
  assert.isOk(link);
  const { bank } = await buyer.agree(link.url);
  assert.isNotNull(bank);
  await shop.pay(bank);
  await buyer.comeBack(link.url);
  await shop.staff("orders.send", dispatch);
  expect((await get()).parcels).toMatchObject([
    { tracking: "SHIRTS" },
    { tracking: "REPLACEMENT" },
  ]);
  expect(await shop.paymentsAtBank()).toMatchObject([{ minorUnits: 12000 }, { minorUnits: 1800 }]);
});

it("leaves a lost parcel undecided while the payment is disputed", async () => {
  const { shop, id, get, sent, request } = await lostShirts();
  const [payment] = await shop.paymentsAtBank();
  assert.isDefined(payment);
  await shop.dispute(payment.reference, 500);
  await shop.compareWithBank();
  await expect(
    shop.staff("orders.replace", { ...request, revision: (await get()).revision }),
  ).rejects.toMatchObject({ code: "condition" });
  const packer = { staff: { ...mira, permissions: ["orders.fulfil"] as const } };
  const resend = () => shop.staff("orders.send_again", { id, parcel: 1 }, packer);
  await expect(resend()).rejects.toMatchObject({ code: "condition" });
  expect(await shop.staff("orders.claims", { id })).toEqual([]);
  expect((await get()).lines.find((line) => line.id === sent.id)).toMatchObject({
    toSend: 0,
    stranded: 2,
  });

  const [dispute] = await shop.refunds();
  assert.isDefined(dispute);
  await shop.decide(dispute.id, "won");
  await shop.compareWithBank();
  await resend();
  expect(await get()).toMatchObject({
    parcels: [{ decided: "again" }],
    isReleased: false,
    funding: { disputed: pounds(0), due: pounds(1800) },
  });
});
