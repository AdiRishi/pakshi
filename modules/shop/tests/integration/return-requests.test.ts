import { epochMillis } from "@repo/definition/time";
import { assert, expect, it } from "vitest";

import { addDeliveries, addProduct, browserOf } from "../buyer.ts";
import { day, mira, openShop, pounds, type Shop } from "../site.ts";

async function cups(automatic = false, deduction = 400, days = 14, dispatch?: string) {
  const shop = await openShop({
    returns: {
      reasons: ["Damaged", "Wrong size"],
      days,
      automatic,
      shipping: [
        { name: "Parcel post", instructions: "Post to the pottery.", deduction },
        { name: "In person", instructions: "Visit the counter." },
      ],
    },
  });
  await addDeliveries(shop);
  const { ids } = await addProduct(shop, { title: "Ceramic cup", sizes: { "": [2800, 3] } });
  const item = ids[""]!;
  const buyer = browserOf(shop, "guest");
  await buyer.add(item, 2);
  const id = await buyer.buy({ delivery: "post" });
  const show = () => shop.staff("orders.get", { order: id });
  const line = (await show()).lines[0]!.id;
  if (dispatch) shop.elapse(epochMillis(dispatch) - shop.now());
  await shop.staff("orders.send", { id, tracking: "CUPTEST001" });
  const order = await buyer.order(id);
  assert.isNotNull(order);
  const link = new URL(order.url).pathname.split("/").at(-1)!;
  return { shop, buyer, item, id, line, show, link, url: order.url };
}

const verified = { staff: { ...mira, passedSecondStep: true } };
const reading = { staff: { ...mira, permissions: ["orders.read"] as const } };
const choice = (line: string) => ({
  once: "request",
  parcel: 1,
  reason: "Damaged",
  shipping: "Parcel post",
  deduction: 400,
  things: [{ line, quantity: 2 }],
});

it("takes an order-linked request once on the private page and sends the decision to the buyer", async () => {
  const { shop, buyer, url, id, line, show } = await cups();
  const page = await buyer.get(url);
  expect(page.text).toContain("Request a return");
  expect(page.text).toContain("£4.00");
  const form = {
    once: "ask",
    parcel: "1",
    reason: "Damaged",
    shipping: '["Parcel post",400]',
    ["units:" + line]: "2",
  };
  for (let attempt = 0; attempt < 2; attempt++)
    expect((await buyer.send(url + "/return", form)).location).toBe(new URL(url).pathname);
  expect((await buyer.get(url)).text).toContain("Waiting for approval");
  const queue = () => shop.staff("orders.list", { show: "returns", search: null, cursor: null });
  expect((await queue()).items).toMatchObject([{ id }]);
  const state = (await show()).returnRequests;
  expect(state).toMatchObject({
    offers: [],
    requests: [{ state: "pending", reason: "Damaged", message: "Post to the pottery." }],
  });
  expect((await buyer.order(id))?.returnRequests?.requests[0]?.message).toBeNull();
  expect((await shop.staff("orders.get", { order: id }, reading)).returnRequests).toBeUndefined();
  const request = state!.requests[0]!.id;
  const decision = {
    id,
    request,
    decision: "approved",
    message: "Post to 1 Mill Street.",
  } as const;
  await expect(shop.staff("orders.decide_return", decision, reading)).rejects.toMatchObject({
    code: "not_allowed",
  });
  await expect(
    shop.staff("orders.inspect_return", {
      id,
      request,
      parcel: 1,
      once: "early",
      revision: (await show()).revision,
      from: "buyer",
      things: [{ line, quantity: 1, restock: true }],
    }),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.staff("orders.decide_return", decision);
  await shop.staff("orders.decide_return", decision);
  await shop.settle();
  expect(shop.emails.filter((mail) => mail.text.includes("Post to 1 Mill Street."))).toHaveLength(
    1,
  );
  expect((await buyer.get(url)).text).toContain("Post to 1 Mill Street.");
  expect((await show()).returns).toEqual([]);
  expect(await shop.refunds()).toEqual([]);
});

it("receives one broken cup, then one good cup at another shelf and deducts postage once across refunds", async () => {
  const { shop, buyer, link, id, item, line, show } = await cups(true);
  const input = { link, ...choice(line) };
  const ask = () => shop.call("shop.orders.requestReturn", input, { visitor: buyer.visitor });
  const { id: request } = await ask();
  expect(await ask()).toEqual({ id: request });
  await expect(
    shop.call(
      "shop.orders.requestReturn",
      { ...input, reason: "Wrong size" },
      { visitor: buyer.visitor },
    ),
  ).rejects.toMatchObject({ code: "condition" });
  expect((await buyer.order(id))?.returnRequests).toMatchObject({
    offers: [],
    requests: [
      {
        state: "approved",
        message: "Post to the pottery.",
        deduction: pounds(400),
      },
    ],
  });
  await shop.staff("stock.save_location", {
    id: "kiln",
    revision: 0,
    name: "Kiln",
    address: null,
    instructions: null,
    pickup: false,
    active: true,
  });
  const stock = () => shop.staff("stock.item", { item });
  expect((await stock()).free).toBe(1);
  expect(await shop.refunds()).toEqual([]);
  const receive = async (once: string, restock: boolean) => {
    const inspection = {
      id,
      request,
      once,
      location: "kiln",
      from: "buyer",
      parcel: 1,
      revision: (await show()).revision,
      things: [{ line, quantity: 1, restock }],
    } as const;
    await shop.staff("orders.inspect_return", inspection);
    await shop.staff("orders.inspect_return", inspection);
    await expect(
      shop.staff("orders.inspect_return", { ...inspection, location: "main" }),
    ).rejects.toMatchObject({ code: "condition" });
  };
  const refund = async (inspection: string, price: number) => {
    const check = { id, for: { kind: "return", inspection } } as const;
    const review = await shop.staff("orders.review_refund", check, verified);
    expect(review.amount).toEqual(pounds(price));
    const approve = { ...check, once: "refund-" + inspection, seen: review.seen };
    await shop.staff("orders.approve_refund", approve, verified);
    await shop.staff("orders.approve_refund", approve, verified);
    await shop.settle();
  };
  await expect(
    shop.staff("orders.inspect_return", {
      id,
      request,
      from: "buyer",
      location: "closed",
      parcel: 1,
      once: "wrong-location",
      revision: (await show()).revision,
      things: [{ line, quantity: 1, restock: true }],
    }),
  ).rejects.toMatchObject({ code: "condition" });
  await receive("broken", false);
  await expect(shop.staff("orders.report", { id, parcel: 1, state: "lost" })).rejects.toMatchObject(
    { code: "condition" },
  );
  expect((await stock()).free).toBe(1);
  expect(await shop.refunds()).toEqual([]);
  expect((await show()).returnRequests).toMatchObject({
    offers: [],
    requests: [{ state: "approved", things: [{ received: 1, damaged: 1, outstanding: 1 }] }],
  });
  expect((await buyer.order(id))?.returnRequests?.requests[0]?.things).toMatchObject([
    { received: 1, damaged: 1, outstanding: 1 },
  ]);
  await refund("broken", 2400);
  await receive("good", true);
  expect((await stock()).levels).toMatchObject([
    { location: "main", onShelf: 1 },
    { location: "kiln", onShelf: 1 },
  ]);
  expect((await show()).returnRequests).toMatchObject({
    offers: [],
    requests: [{ state: "received", things: [{ received: 2, damaged: 1, outstanding: 0 }] }],
  });
  expect(
    (await shop.staff("orders.list", { show: "returns", search: null, cursor: null })).items,
  ).toEqual([]);
  await refund("good", 2800);
  expect((await shop.refunds()).map((row) => row.minorUnits).toSorted((a, b) => a - b)).toEqual([
    2400, 2800,
  ]);
  expect((await buyer.order(id))?.refunded).toEqual(pounds(5200));
});

it("reserves only requested quantities, releases declines, and keeps direct inspection available", async () => {
  const { shop, id, line, link, show, buyer } = await cups();
  const input = { ...choice(line), things: [{ line, quantity: 1 }] };
  const request = (more: Partial<typeof input>) =>
    shop.call("shop.orders.requestReturn", { link, ...input, ...more }, { visitor: buyer.visitor });
  for (const wrong of [
    { deduction: 0 },
    { reason: "Unknown" },
    { things: [...input.things, ...input.things] },
    { parcel: 2 },
  ])
    await expect(request(wrong)).rejects.toMatchObject({ code: "condition" });
  await expect(
    shop.call("shop.orders.requestReturn", { link: id, ...input }, { visitor: buyer.visitor }),
  ).rejects.toMatchObject({ code: "not_found" });
  await expect(
    shop.staff("orders.request_return", { id, ...input }, reading),
  ).rejects.toMatchObject({ code: "not_allowed" });
  const { id: asked } = await shop.staff("orders.request_return", { id, ...input });
  expect((await show()).returnRequests?.offers).toMatchObject([
    { things: [{ line, quantity: 1 }] },
  ]);
  await expect(request({ things: [{ line, quantity: 2 }] })).rejects.toMatchObject({
    code: "condition",
  });
  const walkIn = {
    id,
    once: "walk-in",
    from: "buyer",
    parcel: 1,
    revision: (await show()).revision,
  } as const;
  await expect(
    shop.staff("orders.inspect_return", {
      ...walkIn,
      things: [{ line, quantity: 2, restock: true }],
    }),
  ).rejects.toMatchObject({ code: "condition" });
  await shop.staff("orders.inspect_return", {
    ...walkIn,
    things: [{ line, quantity: 1, restock: true }],
  });
  expect((await show()).returnRequests?.offers).toEqual([]);
  await shop.staff("orders.decide_return", {
    id,
    request: asked,
    decision: "declined",
    message: "Keep the damaged cup.",
  });
  expect((await buyer.order(id))?.returnRequests).toMatchObject({
    offers: [{ things: [{ line, quantity: 1 }] }],
    requests: [{ state: "declined", message: "Keep the damaged cup." }],
  });
  await shop.advance(15 * day);
  await expect(request({})).rejects.toMatchObject({ code: "condition" });
});

const returnMails = ({ emails }: Shop) =>
  emails.filter(({ subject }) => subject.startsWith("Return request")).map(({ text }) => text);

it("closes an approved request for the cup that never came back and tells the buyer what arrived", async () => {
  const { shop, buyer, url, id, line, show } = await cups(true);
  const { id: request } = await shop.staff("orders.request_return", { id, ...choice(line) });
  await shop.settle();
  await shop.staff("orders.inspect_return", {
    id,
    request,
    once: "first",
    revision: (await show()).revision,
    parcel: 1,
    from: "buyer",
    things: [{ line, quantity: 1, restock: false }],
  });
  const close = {
    id,
    request,
    decision: "closed",
    message: "You told us you are keeping the second cup.",
  } as const;
  await shop.staff("orders.decide_return", close);
  await shop.staff("orders.decide_return", close);
  await expect(
    shop.staff("orders.decide_return", { ...close, decision: "approved" }),
  ).rejects.toMatchObject({ code: "condition" });
  expect(
    (await shop.staff("orders.list", { show: "returns", search: null, cursor: null })).items,
  ).toEqual([]);
  expect((await show()).returnRequests).toMatchObject({
    offers: [{ things: [{ line, quantity: 1 }] }],
    requests: [{ state: "declined", things: [{ received: 1, outstanding: 0 }] }],
  });
  await shop.settle();
  const [, closed, ...others] = returnMails(shop);
  expect(others).toEqual([]);
  for (const told of [closed, (await buyer.get(url)).text])
    for (const part of [
      "Return closed",
      "Received 1 · Damaged 1 · Still expected 0",
      close.message,
      "We deduct £4.00 once",
    ])
      expect(told).toContain(part);
  const { amount, shippingDeduction } = await shop.staff(
    "orders.review_refund",
    { id, for: { kind: "return", inspection: "first" } },
    verified,
  );
  expect({ amount, shippingDeduction }).toEqual({
    amount: pounds(2400),
    shippingDeduction: pounds(400),
  });
});

it("keeps a colleague's approval when a dialog opened before it declines the request", async () => {
  const { shop, id, line, show } = await cups();
  const { id: request } = await shop.staff("orders.request_return", { id, ...choice(line) });
  const decide = (decision: "approved" | "declined" | "closed", message: string) =>
    shop.staff("orders.decide_return", { id, request, decision, message });
  await expect(decide("closed", "Nothing was approved.")).rejects.toMatchObject({
    code: "condition",
  });
  await decide("approved", "Post it to the pottery.");
  await shop.settle();
  await expect(decide("declined", "Sale items stay sold.")).rejects.toMatchObject({
    code: "condition",
  });
  await shop.settle();
  expect((await show()).returnRequests?.requests).toMatchObject([
    { state: "approved", message: "Post it to the pottery." },
  ]);
  expect(returnMails(shop)).toHaveLength(1);
});

it.each([
  { automatic: true, decision: "closed" },
  { automatic: false, decision: "declined" },
] as const)(
  "only ends a return on a cancelled order, with one email, when approval was automatic: $automatic",
  async ({ automatic, decision }) => {
    const { shop, buyer, url, id, line } = await cups(automatic);
    const { id: request } = await shop.staff("orders.request_return", { id, ...choice(line) });
    await shop.staff("orders.cancel", { id }, verified);
    await shop.settle();
    expect(returnMails(shop)).toEqual([]);
    const message = "Keep the cups. Your money is on its way.";
    await expect(
      shop.staff("orders.decide_return", { id, request, decision: "approved", message }),
    ).rejects.toMatchObject({ code: "condition" });
    await shop.staff("orders.decide_return", { id, request, decision, message });
    await shop.settle();
    const [mail = "", ...others] = returnMails(shop);
    expect(others).toEqual([]);
    for (const told of [mail, (await buyer.get(url)).text]) {
      expect(told).toContain("Return declined");
      expect(told).toContain(message);
      expect(told).not.toContain("We deduct");
    }
  },
);

it.each([
  ["2027-03-27T10:00:00Z", "2027-03-28T08:55:00Z", "2027-03-28T09:05:00Z"],
  ["2027-10-30T09:00:00Z", "2027-10-31T09:55:00Z", "2027-10-31T10:05:00Z"],
] as const)(
  "ends a one-day return window at 10 am in London after dispatch at %s",
  async (dispatch, before, after) => {
    const { shop, buyer, id, line, show, link } = await cups(false, 400, 1, dispatch);
    shop.elapse(epochMillis(before) - shop.now());
    expect((await buyer.order(id))?.returnRequests?.offers).toHaveLength(1);
    expect((await show()).returnRequests?.offers).toHaveLength(1);
    shop.elapse(epochMillis(after) - shop.now());
    expect((await buyer.order(id))?.returnRequests?.offers).toEqual([]);
    expect((await show()).returnRequests).toBeUndefined();
    await expect(
      shop.staff("orders.request_return", { id, ...choice(line) }),
    ).rejects.toMatchObject({ code: "condition" });
    await expect(
      shop.call("shop.orders.requestReturn", { link, ...choice(line) }, { visitor: buyer.visitor }),
    ).rejects.toMatchObject({ code: "condition" });
  },
);

it("keeps a 45-day return policy available to staff after the guest link loses private details", async () => {
  const { shop, buyer, link, id, line, show } = await cups(false, 400, 45);
  const request = () =>
    shop.call("shop.orders.requestReturn", { link, ...choice(line) }, { visitor: buyer.visitor });
  await shop.advance(31 * day);
  expect((await buyer.order(id))?.returnRequests).toBeUndefined();
  await expect(request()).rejects.toMatchObject({ code: "not_found" });
  await shop.staff("orders.request_return", { id, ...choice(line) });
  expect((await show()).returnRequests?.requests).toMatchObject([{ state: "pending" }]);
  expect((await buyer.order(id))?.returnRequests).toBeUndefined();
});

it("closes a pending request on shipment undo and restores eligibility after dispatch", async () => {
  const { shop, id, line, show, buyer } = await cups();
  const parcel = (await show()).parcels[0]!.id;
  const input = { id, ...choice(line) };
  const original = await shop.staff("orders.request_return", input);
  await shop.staff("orders.step_back", { id, parcel, from: "sent" });
  expect((await show()).returnRequests).toMatchObject({
    offers: [],
    requests: [{ state: "declined", things: [{ outstanding: 0 }] }],
  });
  await shop.staff("orders.send", { id, tracking: "CORRECTED" });
  expect(await shop.staff("orders.request_return", input)).toEqual(original);
  expect((await buyer.order(id))?.returnRequests?.offers).toMatchObject([
    { things: [{ line, quantity: 2 }] },
  ]);
  expect(await shop.refunds()).toEqual([]);
});

it("recalculates shipping before approval when another inspection used part of the deduction", async () => {
  const { shop, id, line, show } = await cups(true, 3000);
  const { id: request } = await shop.staff("orders.request_return", {
    id,
    ...choice(line),
    deduction: 3000,
  });
  for (const once of ["first", "second"]) {
    await shop.staff("orders.inspect_return", {
      id,
      request,
      once,
      revision: (await show()).revision,
      parcel: 1,
      from: "buyer",
      things: [{ line, quantity: 1, restock: false }],
    });
  }
  const review = async (inspection: string) => {
    const wanted = { id, for: { kind: "return", inspection } } as const;
    const result = await shop.staff("orders.review_refund", wanted, verified);
    return {
      result,
      approve: () =>
        shop.staff(
          "orders.approve_refund",
          { ...wanted, once: "give-" + inspection, seen: result.seen },
          verified,
        ),
    };
  };
  const stale = await review("second");
  expect(stale.result).toMatchObject({ amount: pounds(0), shippingDeduction: pounds(2800) });
  await (await review("first")).approve();
  await expect(stale.approve()).rejects.toMatchObject({ code: "condition" });
  const fresh = await review("second");
  expect(fresh.result).toMatchObject({ amount: pounds(2600), shippingDeduction: pounds(200) });
  await fresh.approve();
  await shop.settle();
  expect((await shop.refunds()).map((row) => row.minorUnits)).toEqual([2600]);
});

it("keeps the original items in a closed request after staff undo dispatch and replace them", async () => {
  const { shop, buyer, id, line, item, show, url } = await cups();
  const replacement = await addProduct(shop, { title: "Porcelain bowl", sizes: { "": [5600, 1] } });
  const parcel = (await show()).parcels[0]!.id;
  await shop.staff("orders.request_return", { id, ...choice(line) });
  await shop.staff("orders.step_back", { id, parcel, from: "sent" });
  await shop.staff("orders.step_back", { id, parcel, from: "ready" });
  const edit = {
    id,
    revision: (await show()).revision,
    changes: [{ line, variant: item, quantity: 0 }],
    additions: [{ variant: replacement.ids[""]!, quantity: 1 }],
  };
  const { reviewed } = await shop.staff("orders.review_edit", edit);
  await shop.staff("orders.submit_edit", {
    ...edit,
    reviewed,
    action: { kind: "confirm", buyerApproved: true },
  });
  expect((await show()).lines).toMatchObject([{ title: "Porcelain bowl" }]);
  expect((await buyer.get(url)).text).toContain("Ceramic cup × 2");
  expect((await show()).returnRequests?.requests).toMatchObject([
    { state: "declined", things: [{ title: "Ceramic cup", quantity: 2 }] },
  ]);
});
