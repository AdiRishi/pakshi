import { createStaffClient, type StaffClient } from "@repo/staff-client";
import { assert, expect, it } from "vitest";

import { test } from "../support/local.ts";
import { seller } from "../support/seller.ts";
import { openSite } from "../support/site-worker.ts";
import { site } from "../types/sites/shop/src/site.ts";

async function pickup(staff: StaffClient) {
  const entry = { collection: "shop/products", id: "jumpers" };
  const { revision } = await staff.call("content.save_draft", {
    ...entry,
    language: "en-GB",
    values: { title: "Jumper", variants: [{ id: "small", options: [] }] },
    seo: null,
    revision: null,
  });
  await staff.call("shop.set_prices", {
    changes: [
      { product: entry.id, variant: "small", price: { from: null, to: { $money: [1200, "GBP"] } } },
    ],
  });
  await staff.call("stock.count", {
    once: "count",
    changes: [{ product: entry.id, variant: "small", revision: 0, from: 0, to: 2 }],
  });
  await staff.call("content.publish", { ...entry, languages: ["en-GB"], revision });
  await staff.call("shop.save_delivery", {
    id: "collect",
    revision: 0,
    name: { "en-GB": "Collect" },
    help: {},
    goesTo: [],
    notTo: [],
    collects: true,
    notFor: [],
    price: { by: "order", price: { $money: [0, "GBP"] } },
    freeFrom: null,
  });
}

const cookie = "__Host-pakshi-guest=asha";

test("asks for an Australian company's ABN on a guest's British pickup", async ({ local }) => {
  const { visit, runtime } = await local.site(site);
  const staff = createStaffClient({ send: runtime.askAsStaff });
  await pickup(staff);
  const { result } = await visit(async () => {
    await site.shop.cart.add("small");
    return site.shop.checkout.start();
  }, cookie);
  const checkout = new URL(result.url).pathname.split("/").at(-1);
  const path = `/checkout?checkout=${checkout}`;
  const unavailable = await visit(() => site.shop.checkout.open(), cookie, path);
  expect(unavailable.result?.billing).toBeNull();
  await staff.call("invoices.save_issuer", {
    id: null,
    issuer: { ...seller, collects: [] },
    next: { invoice: null, credit_note: null },
  });
  const billing = {
    name: "Coast Textiles",
    address: {
      line1: "4 George St",
      city: "Sydney",
      region: "NSW",
      postcode: "2000",
      country: "AU",
    },
    taxNumber: { name: "ABN", number: "51 824 753 556" },
  };
  const { result: page } = await visit(
    () => site.shop.checkout.open({ billingCountry: "AU", billing }),
    cookie,
    path,
  );
  expect(page?.billing).toMatchObject({ country: "AU", taxNumber: "ABN" });
  const saved = page?.typed.billing;
  assert.isDefined(saved);
  assert.isNotNull(saved);
  expect(saved).toMatchObject(billing);
  const seen = page?.deliveries[0]?.seen;
  assert.isDefined(seen);
  const place = (company: typeof saved) =>
    visit(
      () =>
        site.shop.checkout.place({
          seen,
          name: "Asha Verma",
          email: "asha@home.example",
          delivery: "collect",
          billing: company,
        }),
      cookie,
      path,
    );
  await expect(
    place({ ...saved, taxNumber: { name: "ABN", number: "123" } }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect((await place(saved)).result.url).toContain("/go");
});

test("a custom order page can request a return and show the shop's reply", async ({ local }) => {
  const { visit, runtime } = await local.site(site);
  const staff = createStaffClient({ send: runtime.askAsStaff });
  await pickup(staff);
  const { result: checkout } = await visit(async () => {
    await site.shop.cart.add("small", 2);
    return site.shop.checkout.start();
  }, cookie);
  const path = "/checkout?checkout=" + new URL(checkout.url).pathname.split("/").at(-1);
  const { result: page } = await visit(() => site.shop.checkout.open(), cookie, path);
  const seen = page?.deliveries[0]?.seen;
  assert.isDefined(seen);
  const { result: payment } = await visit(
    () =>
      site.shop.checkout.place({
        seen,
        name: "Asha Verma",
        email: "asha@home.example",
        delivery: "collect",
      }),
    cookie,
    path,
  );
  await runtime.pay(payment.url, "paid");
  await runtime.settle();
  const {
    items: [placed],
  } = await staff.call("orders.list", { show: "all", search: null, cursor: null });
  assert.isDefined(placed);
  const { id } = placed;
  await staff.call("orders.ready", { id });
  await staff.call("orders.collected", { id });
  const { result: order } = await visit(() => site.system.shop.orders.get({ id }));
  assert.isNotNull(order);
  const link = new URL(order.url).searchParams.get("order");
  assert.isNotNull(link);
  const open = () => visit(() => site.shop.orders.get({ link }));
  const choices = (await open()).result?.returnRequests;
  assert.isDefined(choices);
  const offer = choices.offers[0]!;
  const option = choices.shipping[0]!;
  expect(option.deduction).toMatchObject({ minorUnits: 400, currency: "GBP" });
  const { result: request } = await visit(() =>
    site.shop.orders.requestReturn({
      link,
      ...offer,
      once: crypto.randomUUID(),
      shipping: option.name,
      deduction: option.deduction.minorUnits,
      reason: "Damaged",
    }),
  );
  await visit(() =>
    site.system.shop.orders.decideReturn({
      id,
      request: request.id,
      decision: "approved",
      message: "Bring both items to the counter.",
    }),
  );
  expect((await open()).result?.returnRequests?.requests).toMatchObject([
    {
      state: "approved",
      deducts: true,
      message: "Bring both items to the counter.",
      things: [{ outstanding: 2 }],
    },
  ]);
  const { revision } = await staff.call("orders.get", { order: id });
  const [item] = offer.things;
  assert.isDefined(item);
  await visit(() =>
    site.system.shop.orders.inspectReturn({
      id,
      request: request.id,
      once: "first",
      revision,
      from: "buyer",
      parcel: offer.parcel,
      things: [{ line: item.line, quantity: 1, restock: true }],
    }),
  );
  await visit(() =>
    site.system.shop.orders.decideReturn({
      id,
      request: request.id,
      decision: "closed",
      message: "Keep the other jumper.",
    }),
  );
  expect((await open()).result?.returnRequests?.requests).toMatchObject([
    {
      state: "closed",
      deducts: true,
      deduction: { minorUnits: 400 },
      message: "Keep the other jumper.",
      things: [{ received: 1, outstanding: 0 }],
    },
  ]);
});

it.each([
  { status: "sent", stored: "declined", received: 1, state: "closed", deducts: true },
  { status: "sent", stored: "declined", received: 0, state: "declined", deducts: false },
  { status: "cancelled", stored: "approved", received: 0, state: "approved", deducts: false },
  { status: "cancelled", stored: "declined", received: 1, state: "closed", deducts: false },
])(
  "a custom order page reads a stored $stored return with $received received on a $status order as $state",
  async ({ status, stored, received, state, deducts }) => {
    const { visit } = openSite(site, {
      answer: () => ({
        status,
        returnRequests: {
          offers: [],
          requests: [
            { state: stored, deduction: { $money: [400, "GBP"] }, things: [{ received }] },
          ],
        },
      }),
    });
    const { result } = await visit(() => site.shop.orders.get({ link: "receipt-link" }));
    expect(result?.returnRequests?.requests).toMatchObject([
      { state, deducts, deduction: { minorUnits: 400 } },
    ]);
  },
);
