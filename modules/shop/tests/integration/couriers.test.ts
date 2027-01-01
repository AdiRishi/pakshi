import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { expect, it } from "vitest";

import { Couriers, CourierUnclear, pretendCouriers } from "../../src/runtime.ts";
import { addDeliveries, addProduct, allowCash, browserOf, setDelivery } from "../buyer.ts";
import { quote, sending } from "../courier.ts";
import { minute, mira, openShop, pounds } from "../site.ts";

const packer = { staff: { ...mira, permissions: ["orders.read", "orders.fulfil"] as const } };

async function pack(acceptReturns = false) {
  const post = {
    connection: "ready",
    answer: "yes",
    visible: true,
    refundPending: false,
    refunded: false,
    charges: 0,
    label: "first",
    tracking: "AB1",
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
            tracking: post.tracking,
            trackingUrl: "https://post.example/track/" + post.tracking,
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
  const shop = await openShop({
    courier,
    ...(acceptReturns && {
      returns: {
        automatic: true,
        days: 14,
        reasons: ["Wrong size"],
        shipping: [{ name: "Post", instructions: "Post to Mill Street.", deduction: 200 }],
      },
    }),
  });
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
  return { shop, post, order, get, request, book, packing, label, send, line, asha };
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
  const { post, request, book, packing, label, line, get, send } = await pack();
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
  expect(await get()).toMatchObject({ status: "to_send", parcels: [] });
  const sent = await send();
  expect(await send()).toEqual(sent);
  expect(await get()).toMatchObject({
    status: "sent",
    parcels: [{ courier: "Post", tracking: "AB1", trackingUrl: "https://post.example/track/AB1" }],
  });
});

it("lets packers book and read labels without seeing postage or the buyer charge", async () => {
  const { shop, order, request } = await pack();
  const id = crypto.randomUUID();
  const offers = await shop.staff(
    "couriers.offers",
    {
      id,
      order,
      courier: "post",
      grams: 650,
      box: { length: 30, width: 20, height: 10 },
    },
    packer,
  );
  expect(offers).toMatchObject([{ service: "Tracked 48", price: { $money: null } }]);
  expect(await shop.staff("couriers.book", request, packer)).toMatchObject({
    state: "booked",
    price: { $money: null },
  });
  expect(await shop.staff("couriers.of_order", { order }, packer)).toMatchObject({
    buyerCharge: { $money: null },
    bookings: [{ tracking: "AB1", price: { $money: null } }],
  });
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
    revision: (await shop.staff("orders.get", { order })).revision,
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
  await expect(send()).rejects.toMatchObject({ code: "condition" });
  expect(await shop.staff("orders.get", { order })).toMatchObject({
    status: "to_send",
    parcels: [],
  });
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
    post.tracking = "NEW1";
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
  await shop.staff("orders.send", { id: order, tracking: "RM2" });
  await shop.advance(minute);
  post.state = "delivered";
  await notice();
  expect((await get()).parcels).toMatchObject([
    { state: "back", decided: "again", lateDeliveryAt: expect.any(Number) },
    { state: "sent", tracking: "RM2" },
  ]);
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
  const [sent] = (await get()).parcels;
  await shop.staff("orders.correct_tracking", {
    id: order,
    parcel: sent!.id,
    tracking: "REVISED",
    tellBuyer: false,
  });
  await shop.staff("orders.send", { id: order, tracking: "AB2" });
  await shop.erase("asha");
  await expect(label()).rejects.toThrow("no label");
  expect((await get()).parcels).toMatchObject([
    { tracking: null, trackingUrl: null, trackingHistory: [], address: null },
    { tracking: null, trackingUrl: null, trackingHistory: [], address: null },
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
  const slips = { orders: [id] };
  expect(await shop.staff("orders.slips", slips, packer)).toMatchObject([
    { cashDue: true, collect: null, address: { city: "Leeds" } },
  ]);
  expect(await shop.staff("orders.slips", slips)).toMatchObject([
    { cashDue: true, collect: "£13.00" },
  ]);
  const { parcel } = await shop.staff("orders.send", { id, tracking: "RM1" });
  expect(await shop.staff("orders.slips", slips, packer)).toMatchObject([
    { cashDue: true, collect: null },
  ]);
  expect((await shop.staff("orders.get", { order: id })).parcels).toMatchObject([
    { tracking: "RM1", collect: pounds(1300) },
  ]);
  await shop.staff("orders.report", { id, parcel: 1, state: "delivered" });
  expect(await shop.staff("orders.slips", { ...slips, only: { parcel } }, packer)).toMatchObject([
    { cashDue: false, collect: null },
  ]);
});

it("reconfirms changed courier prices and keeps postage apart from free delivery", async () => {
  let postage = 425;
  const courier = Layer.succeed(Couriers, {
    missing: () => Effect.succeed([]),
    ask: (_id, question) => {
      if (question.ask === "check") return Effect.succeed("ready");
      if (question.ask !== "offers") return Effect.die("Only a rate was requested");
      const { to, from, box, grams } = question.about;
      if (
        to.postcode !== "LS1 1AA" ||
        from.postcode !== "YO1 7HH" ||
        box.length !== 30 ||
        grams !== 350
      )
        return Effect.succeed({ refused: "No service for this route or package" });
      if (postage === 0) return Effect.fail(new CourierUnclear({ message: "No response" }));
      return Effect.succeed([
        { id: "foreign", service: "Express", price: { minorUnits: 1, currency: "USD" } },
        { id: "other", service: "Economy", price: { minorUnits: 100, currency: "GBP" } },
        {
          id: crypto.randomUUID(),
          service: "Express",
          price: { minorUnits: postage, currency: "GBP" },
        },
      ]);
    },
    loadLabel: () => Effect.die("Not booked"),
  });
  const shop = await openShop({ courier });
  await shop.staff("couriers.save", sending);
  await shop.staff("stock.save_location", {
    id: "north",
    name: "York",
    pickup: false,
    active: true,
    revision: 0,
    instructions: null,
    address: {
      name: "Dispatch",
      line1: "1 High Street",
      line2: "",
      city: "York",
      region: "",
      postcode: "YO1 7HH",
      country: "GB",
      phone: "",
    },
  });
  const method = {
    id: "express",
    location: "north",
    name: { "en-GB": "Express" },
    help: {},
    goesTo: ["GB"],
    notTo: [],
    notFor: [],
    collects: false,
    price: { by: "order", price: pounds(300) } as const,
    freeFrom: null,
    carrier: {
      courier: "post",
      service: "Express",
      box: "small",
      gramsWithout: 600,
      charge: "carrier",
    } as const,
  };
  await setDelivery(shop, {
    ...method,
    id: "van",
    name: { "en-GB": "Local van" },
    carrier: null,
    price: { by: "weight", gramsWithout: 300, steps: [{ upTo: 200, price: pounds(100) }] },
  });
  await setDelivery(shop, method);
  const leeds = {
    country: "GB",
    line1: "1 Mill Street",
    line2: "",
    city: "Leeds",
    region: "",
    postcode: "LS1 1AA",
  };
  const sample = { courier: "post", box: "small", location: "north", to: leeds, grams: 300 };
  await expect(
    shop.staff("couriers.services", sample, {
      staff: { ...mira, permissions: ["settings.edit"] },
    }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  expect(await shop.staff("couriers.services", sample)).toMatchObject([
    { service: "Express", price: { $money: [1, "USD"] } },
    { service: "Economy", price: pounds(100) },
    { service: "Express", price: pounds(425) },
  ]);
  await expect(
    shop.staff("couriers.services", { ...sample, to: { ...leeds, postcode: "KW1 4AA" } }),
  ).rejects.toThrow("No service for this route");
  const tried = (to: typeof leeds) =>
    shop.staff("shop.try_delivery", { to, worth: pounds(1000), grams: 300 });
  expect(await tried(leeds)).toMatchObject({
    offered: [{ id: "express", price: pounds(425), postage: { price: pounds(425) } }],
  });
  const whyNot = async (to: typeof leeds) =>
    (await tried(to)).others.find(({ id }) => id === "express")?.why;
  expect(await whyNot({ ...leeds, line1: "" })).toBe("whole_address");
  expect(await whyNot({ ...leeds, postcode: "KW1 4AA" })).toBe("no_quote");
  await expect(shop.staff("couriers.save", { ...sending, boxes: [] })).rejects.toMatchObject({
    code: "condition",
    fields: ["boxes"],
  });
  const { ids } = await addProduct(shop, { sizes: { S: [1000, 5] }, grams: 300 });
  const buyer = browserOf(shop, "guest");
  await buyer.add(ids["S"] ?? "");
  const url = await buyer.checkout();
  const page = await buyer.get(url);
  expect(page.text).toContain("Write your address to see how your order can reach you.");
  expect(page.text).not.toContain("Express");
  const review = () => buyer.fill(url, page, { looks: "yes" });
  const quoted = await review();
  expect(quoted.text).toContain("Pay £14.25");
  postage = 500;
  const changed = await buyer.fill(url, quoted, { delivery: "express" });
  expect(changed.location).toBeNull();
  expect(changed.text).toContain("Pay £15.00");
  postage = 0;
  const unavailable = await review();
  expect(unavailable.text).not.toContain("Express");
  expect(unavailable.text).toContain("try again later");
  postage = 500;
  await setDelivery(shop, {
    ...method,
    carrier: { ...method.carrier, charge: "tariff" },
  });
  expect((await review()).text).toContain("Pay £13.00");
  expect(await tried(leeds)).toMatchObject({
    offered: [{ price: pounds(300), postage: { price: pounds(500) } }],
  });
  await setDelivery(shop, { ...method, freeFrom: pounds(1000) });
  const free = await review();
  expect(free.text).toContain("Pay £10.00");
  const { bank, url: payment } = await buyer.pressPay(url, free, { delivery: "express" });
  await shop.pay(bank ?? "");
  const order = await buyer.orderAt(await buyer.comeBack(payment));
  expect(await shop.staff("couriers.of_order", { order }, packer)).toMatchObject({
    buyerCharge: { $money: null },
    quote: { price: { $money: null } },
  });
  expect(await shop.staff("couriers.of_order", { order })).toMatchObject({
    buyerCharge: pounds(0),
    quote: { courier: "post", service: "Express", price: pounds(500), grams: 350 },
    bookings: [],
  });
});

it.each(["lost", "back"] as const)(
  "applies a courier report of %s despite automatic permission to return the parcel",
  async (state) => {
    const { shop, post, order: id, book, send, get, line, asha, packing } = await pack(true);
    await book();
    await send();
    const order = await asha.order(id);
    expect.assert(order);
    const link = new URL(order.url).pathname.split("/").at(-1)!;
    const ask = () =>
      shop.call(
        "shop.orders.requestReturn",
        {
          link,
          once: "return",
          parcel: 1,
          things: [{ line, quantity: 2 }],
          reason: "Wrong size",
          shipping: "Post",
          deduction: 200,
        },
        { visitor: asha.visitor },
      );
    const request = await ask();
    await shop.settle();
    expect((await get()).returnRequests?.requests).toMatchObject([{ state: "approved" }]);
    post.state = state;
    for (let i = 0; i < 2; i++) {
      await shop.fetchPage(
        new Request("https://loom.example/pakshi/couriers/post", { method: "POST", body: "{}" }),
      );
      await shop.settle();
    }
    expect((await packing()).bookings).toMatchObject([{ said: { state } }]);
    expect(await get()).toMatchObject({
      status: "not_delivered",
      parcels: [{ state }],
      returns: [],
      returnRequests: {
        offers: [],
        requests: [{ state: "declined", things: [{ received: 0, outstanding: 0 }] }],
      },
    });
    expect(await ask()).toEqual(request);
    expect(
      (await shop.staff("orders.list", { show: "returns", search: null, cursor: null })).items,
    ).toEqual([]);
    const receipt = await asha.order(id);
    expect(receipt?.returnRequests?.requests[0]?.message).toContain("Do not send");
    expect(shop.emails.filter((mail) => mail.text.includes("Do not send"))).toHaveLength(1);
    expect(await shop.refunds()).toEqual([]);
    if (state === "back")
      await shop.staff("orders.report", { id, parcel: 1, state: "back", unfit: [] });
    await shop.staff("orders.send_again", { id, parcel: 1 });
    expect((await get()).status).toBe("to_send");
  },
);
