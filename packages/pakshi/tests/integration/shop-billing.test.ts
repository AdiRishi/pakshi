import { createStaffClient } from "@repo/staff-client";
import { assert, expect } from "vitest";

import { test } from "../support/local.ts";
import { seller } from "../support/seller.ts";
import { site } from "../types/sites/shop/src/site.ts";

test("asks for an Australian company's ABN on a guest's British pickup", async ({ local }) => {
  const { visit, runtime } = await local.site(site);
  const staff = createStaffClient({ send: runtime.askAsStaff });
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
    changes: [{ product: entry.id, variant: "small", revision: 0, from: 0, to: 1 }],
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
  const cookie = "__Host-pakshi-guest=asha";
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
