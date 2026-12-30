import { createStaffClient } from "@repo/staff-client";
import { defineSite, field, records } from "pakshi";
import { expect } from "vitest";

import { test } from "../support/local.ts";

test("shows a product transcript on its own page and omits it in lists and reviews", async ({
  local,
}) => {
  const site = defineSite({
    name: "Radio",
    timeZone: "Europe/London",
    languages: ["en"],
    data: {
      reviews: records({ fields: { productId: field.reference({ to: "shop/products" }) } }),
    },
    email: { from: "shop@radio.example" },
    payments: { currencies: { GBP: "stripe" } },
    shop: { deliverTo: ["GB"], fields: { words: field.transcript() } },
  });
  const { visit, runtime } = await local.site(site);
  const staff = createStaffClient({ send: runtime.askAsStaff });
  const entry = { collection: "shop/products", id: "morning" };
  const { revision } = await staff.call("content.save_draft", {
    ...entry,
    language: "en",
    revision: null,
    seo: null,
    values: {
      title: "Morning show",
      variants: [{ id: "download", options: [] }],
      words: { $lines: [{ at: 0, end: 2, text: "Good morning" }] },
    },
  });
  await staff.call("shop.set_prices", {
    changes: [
      {
        product: entry.id,
        variant: "download",
        price: { from: null, to: { $money: [500, "GBP"] } },
      },
    ],
  });
  await staff.call("content.publish", { ...entry, languages: ["en"], revision });
  await visit(async () => {
    const { products } = site.shop;
    const { reviews } = site.system.data;
    const { id } = await reviews.create({ productId: entry.id });
    const review = await reviews.get({ id }, { include: { product: true } });
    const { items } = await products.list({ limit: 1 });
    expect(await products.get({ id: entry.id })).toMatchObject({
      words: { plain: "Good morning" },
    });
    expect(items).toMatchObject([{ id: entry.id }]);
    expect(items[0]).not.toHaveProperty("words");
    expect(review?.product).toMatchObject({ id: entry.id });
    expect(review?.product).not.toHaveProperty("words");
  });
});
