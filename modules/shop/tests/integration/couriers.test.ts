import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { expect, it } from "vitest";

import { Couriers, CourierUnclear, pretendCouriers } from "../../src/runtime.ts";
import { addDeliveries, addProduct, allowCash, browserOf } from "../buyer.ts";
import { quote, sending } from "../courier.ts";
import { minute, mira, openShop, pounds } from "../site.ts";

async function pack() {
  const post = {
    connection: "ready",
    answer: "yes",
    visible: true,
    refundPending: false,
    refunded: false,
    charges: 0,
    label: "first",
    state: "waiting",
  };
  const courier = Layer.succeed(Couriers, {
    missing: () => Effect.succeed([]),
    ask: (_id, { ask, about }) => {
      switch (ask) {
        case "check":
          return Effect.succeed(post.connection);
        case "offers":
          return Effect.succeed([
            { id: "tracked", service: "Tracked 48", price: { minorUnits: 420, currency: "GBP" } },
          ]);
        case "book":
          if (post.answer === "no") return Effect.succeed({ refused: "Too large" });
          post.charges += 420;
          if (post.answer === "lost")
            return Effect.fail(new CourierUnclear({ message: "Timed out" }));
          return Effect.succeed({
            state: "booked",
            reference: about.id,
            tracking: "AB1",
            label: "https://post.example/label",
          });
        case "look":
          if (post.refunded) return Effect.succeed({ state: "failed" });
          if (post.refundPending)
            return Effect.succeed({ state: "processing", reference: about.id });
          return Effect.succeed(
            post.visible
              ? {
                  state: "booked",
                  reference: about.id,
                  tracking: "AB1",
                  label: "https://post.example/label",
                }
              : null,
          );
        case "readNotice":
          return Effect.succeed({ tracking: "AB1" });
        case "follow":
          return Effect.succeed({ state: post.state, at: new Date(shop.now()).toISOString() });
        case "cancel":
          return Effect.succeed(post.refundPending ? "processing" : null);
      }
    },
    loadLabel: () => Effect.succeed(new TextEncoder().encode(post.label)),
  });
  const shop = await openShop({ courier });
  await shop.staff("couriers.save", sending);
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1000, 4] }, grams: 300 });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "", 2);
  const order = await asha.buy({ delivery: "post" });
  const get = () => shop.staff("orders.get", { order });
  const line = (await get()).lines[0]?.id ?? "";
  const items = [{ line, quantity: 2, of: 2 }];
  const request = { ...(await quote(shop, order)), items };
  const book = () => shop.staff("couriers.book", request);
  const packing = () => shop.staff("couriers.of_order", { order });
  const label = () => shop.staff("couriers.label", { id: request.id });
  const send = () =>
    shop.staff("orders.send", { id: order, once: request.id, tracking: "AB1", items });
  return { shop, post, order, get, request, book, packing, label, send, line };
}

it("shares boxes and the address for notices with staff who only edit settings", async () => {
  const { shop } = await pack();
  const staff = { ...mira, permissions: ["settings.edit"] as const };
  expect(await shop.staff("couriers.all", {}, { staff })).toEqual({
    ...sending,
    couriers: [
      {
        id: "post",
        title: "Post",
        state: "ready",
        missing: [],
        noticesTo: "https://loom.example/pakshi/couriers/post",
      },
    ],
  });
  await expect(
    shop.staff("couriers.all", {}, { staff: { ...staff, permissions: [] } }),
  ).rejects.toMatchObject({ code: "not_allowed" });
});

it("keeps a paid label pending through an empty search and recovers it without buying another", async () => {
  const { shop, post, order, book, packing } = await pack();
  post.answer = "lost";
  post.visible = false;
  expect(await book()).toMatchObject({ state: "asked" });
  await shop.advance(3 * minute);
  expect(await book()).toMatchObject({ state: "asked" });
  await expect(quote(shop, order)).rejects.toThrow("label");
  post.visible = true;
  await shop.advance(4 * minute);
  expect((await packing()).bookings).toMatchObject([{ state: "booked", tracking: "AB1" }]);
  expect(post.charges).toBe(420);
});

it("charges once across a retry, remembers the selected pieces and gets a fresh label for each print", async () => {
  const { post, request, book, packing, label, line } = await pack();
  const first = await book();
  expect(await book()).toEqual(first);
  expect(post.charges).toBe(420);
  expect(await packing()).toMatchObject({
    usual: "Tracked 48",
    weights: { [line]: 300 },
    box: { length: 30, width: 20, height: 10 },
    bookings: [{ items: request.items, price: pounds(420) }],
  });
  expect(await label()).toEqual({ pdf: btoa("first") });
  post.label = "replacement";
  expect(await label()).toEqual({ pdf: btoa("replacement") });
});

it("lets only one of two packers buy a label and keeps the order out of bulk sending", async () => {
  const { shop, post, order, request, book } = await pack();
  const second = { ...(await quote(shop, order)), items: request.items };
  const both = await Promise.allSettled([
    book(),
    shop.staff("couriers.book", second, { staff: { ...mira, id: "ben" } }),
  ]);
  expect(both.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
  expect(post.charges).toBe(420);
  const list = await shop.staff("orders.list", { show: "to_send", cursor: null, search: null });
  expect(list.items).toMatchObject([{ id: order, label: "booked" }]);
  await expect(shop.staff("orders.send", { id: order, tracking: null })).rejects.toThrow("label");
});

it("won't spend a second packer's quote on pieces that have already left", async () => {
  const { shop, order, request, line, post } = await pack();
  const second = await quote(shop, order);
  const items = [{ line, quantity: 1, of: 2 }];
  const { id: once, tracking } = await shop.staff("couriers.book", { ...request, items });
  await shop.staff("orders.send", { id: order, items, once, tracking });
  await expect(shop.staff("couriers.book", { ...second, items })).rejects.toMatchObject({
    code: "condition",
  });
  expect(post.charges).toBe(420);
});

it("keeps a label with an old address for cancellation but refuses to send it", async () => {
  const { shop, order, book, packing, send, label } = await pack();
  await book();
  await shop.staff("orders.change_buyer", {
    id: order,
    name: "Asha Verma",
    email: "asha@home.example",
    phone: null,
    address: {
      line1: "2 Mill Street",
      line2: "",
      city: "Leeds",
      region: "",
      country: "GB",
      postcode: "LS1 1AA",
    },
  });
  expect((await packing()).bookings).toMatchObject([{ isForOldAddress: true, canCancel: true }]);
  await expect(label()).rejects.toThrow("old address");
  await expect(send()).rejects.toThrow("old address");
});

it("keeps a label out of use while the courier processes the refund", async () => {
  const { shop, order, post, book, request, send, packing } = await pack();
  await book();
  post.refundPending = true;
  await shop.staff("couriers.cancel", { id: request.id });
  await shop.advance(3 * minute);
  await expect(send()).rejects.toMatchObject({ code: "condition" });
  await expect(quote(shop, order)).rejects.toThrow("label");
  post.refunded = true;
  await shop.advance(4 * minute);
  expect((await packing()).bookings).toMatchObject([{ state: "cancelled" }]);
});

it.each(["by hand", "with a new label"])(
  "lets staff discard a label awaiting a refund and send %s",
  async (how) => {
    const { shop, order, post, request, book, send, get, label } = await pack();
    await book();
    const { parcel } = await send();
    await shop.staff("orders.step_back", { id: order, parcel, from: "sent" });
    post.refundPending = true;
    await shop.staff("couriers.cancel", { id: request.id });
    await shop.advance(24 * 60 * minute);
    await expect(quote(shop, order)).rejects.toThrow("label");
    await shop.staff("couriers.discard", { id: request.id });
    expect((await get()).parcels).toMatchObject([
      { state: "packed", tracking: null, trackingUrl: null },
    ]);
    post.refundPending = false;
    await shop.advance(7 * 60 * minute);
    await expect(send()).rejects.toMatchObject({ code: "condition" });
    await expect(label()).rejects.toThrow("no label");
    const once =
      how === "by hand"
        ? "by-hand"
        : (
            await shop.staff("couriers.book", {
              ...(await quote(shop, order)),
              items: request.items,
            })
          ).id;
    await shop.staff("orders.send", { id: order, once, items: request.items, tracking: "NEW1" });
    expect(await get()).toMatchObject({
      status: "sent",
      label: null,
      parcels: [{ tracking: "NEW1" }],
    });
  },
);

it("lets staff return the unused label after cancelling the order", async () => {
  const { shop, order, book, request, get, label } = await pack();
  await book();
  await shop.staff("orders.cancel", { id: order });
  expect(await get()).toMatchObject({ status: "cancelled", label: "booked" });
  await shop.staff("couriers.cancel", { id: request.id });
  expect((await get()).label).toBeNull();
  await expect(label()).rejects.toThrow("no label");
});

it("offers another booking only after the courier says it refused the first", async () => {
  const { shop, post, book, order, request } = await pack();
  post.answer = "no";
  expect(await book()).toMatchObject({ state: "failed", because: "Too large" });
  post.answer = "yes";
  expect(
    await shop.staff("couriers.book", { ...(await quote(shop, order)), items: request.items }),
  ).toMatchObject({ state: "booked" });
  expect(post.charges).toBe(420);
});

it("asks the courier about a forged delivery and keeps a returned parcel's label with that parcel", async () => {
  const { shop, post, order, book, get, packing, send } = await pack();
  await book();
  await send();
  const notice = async () => {
    const response = await shop.fetchPage(
      new Request("https://loom.example/pakshi/couriers/post", {
        method: "POST",
        body: JSON.stringify({ tracking: "AB1", state: "delivered" }),
      }),
    );
    expect(response.status).toBe(204);
    await shop.settle();
  };
  await notice();
  expect((await get()).status).toBe("sent");
  expect((await packing()).bookings).toMatchObject([
    { parcel: 1, canCancel: true, said: { state: "waiting" } },
  ]);
  post.state = "sent";
  await notice();
  expect((await packing()).bookings).toMatchObject([{ canCancel: false, said: { state: "sent" } }]);
  post.state = "back";
  await notice();
  expect(await get()).toMatchObject({ status: "not_delivered", parcels: [{ state: "back" }] });
  await shop.staff("orders.report", { id: order, parcel: 1, state: "back", unfit: [] });
  await shop.staff("orders.send_again", { id: order, parcel: 1 });
  expect(await get()).toMatchObject({ status: "to_send", label: null });
  expect((await packing()).bookings).toMatchObject([{ parcel: 1, said: { state: "back" } }]);
});

it("forgets the label, number and tracking link when the buyer is erased", async () => {
  const { shop, order, line, request, get, label } = await pack();
  const items = [{ line, quantity: 1 }];
  await shop.staff("couriers.book", { ...request, items });
  await shop.staff("orders.send", {
    id: order,
    once: request.id,
    items,
    tracking: "https://post.example/AB1",
  });
  await shop.staff("orders.send", { id: order, tracking: "AB2" });
  await shop.erase("asha");
  await expect(label()).rejects.toThrow("no label");
  expect((await get()).parcels).toMatchObject([
    { tracking: null, trackingUrl: null },
    { tracking: null, trackingUrl: null },
  ]);
});

it("prints just the booked pieces when a second packer resumes a split order", async () => {
  const { shop, order, line, request } = await pack();
  await shop.staff("couriers.book", { ...request, items: [{ line, quantity: 1 }] });
  expect(await shop.staff("orders.slips", { orders: [order] })).toMatchObject([
    {
      things: [{ title: "Moor jumper", quantity: 1 }],
      later: [{ title: "Moor jumper", quantity: 1 }],
    },
  ]);
});

it("blocks test postage even when the key changes after the quote", async () => {
  const { shop, post, order, book, send, get } = await pack();
  post.connection = "test";
  await expect(quote(shop, order)).rejects.toThrow("test key");
  await expect(book()).rejects.toThrow("test key");
  await expect(send()).rejects.toMatchObject({ code: "condition" });
  expect(post.charges).toBe(0);
  expect((await get()).status).toBe("to_send");
});

it("books only the pieces already on the shelf", async () => {
  const shop = await openShop({ courier: pretendCouriers });
  await shop.staff("couriers.save", sending);
  await addDeliveries(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1000, 1] } });
  const variant = jumper.ids["S"] ?? "";
  await shop.staff("stock.expect", {
    id: "more",
    variant,
    units: 1,
    sells: true,
    day: "2027-03-17",
  });
  const asha = browserOf(shop, "asha");
  await asha.add(variant, 2);
  const order = await asha.buy({ delivery: "post" });
  const offer = await quote(shop, order);
  const line = (await shop.staff("orders.get", { order })).lines[0]!.id;
  const book = (quantity: number) =>
    shop.staff("couriers.book", { ...offer, items: [{ line, quantity }] });
  await expect(book(2)).rejects.toMatchObject({ code: "condition" });
  await book(1);
  expect(await shop.staff("orders.slips", { orders: [order] })).toMatchObject([
    { things: [{ quantity: 1 }], later: [{ quantity: 1 }] },
  ]);
});

it("keeps cash collection with staff when the courier only ships prepaid orders", async () => {
  const shop = await openShop({ courier: pretendCouriers });
  await shop.staff("couriers.save", sending);
  await addDeliveries(shop);
  await allowCash(shop);
  const jumper = await addProduct(shop, { sizes: { S: [1000, 1] } });
  const asha = browserOf(shop, "asha");
  await asha.add(jumper.ids["S"] ?? "");
  const id = await asha.orderWithCash();
  await expect(quote(shop, id)).rejects.toMatchObject({ code: "condition" });
  await shop.staff("orders.send", { id, tracking: "RM1" });
  expect((await shop.staff("orders.get", { order: id })).parcels).toMatchObject([
    { tracking: "RM1", collect: pounds(1300) },
  ]);
});
