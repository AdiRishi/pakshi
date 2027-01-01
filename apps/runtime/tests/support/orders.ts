import { assert } from "vitest";

import { openDeployer } from "../integration/deployer.ts";
import { setPrices, settle, type Studio } from "./studio.ts";

export async function stockSongbooks(studio: Studio, { price = 1800, postage = 0 } = {}) {
  const { call } = studio;
  const product = { collection: "shop/products", id: "songbook" };
  const { revision } = await call("content.save_draft", {
    ...product,
    language: "en",
    values: { title: "Choir songbook", variants: [{ id: "paper", options: [] }] },
    seo: null,
    revision: null,
  });
  await setPrices(studio, product.id, { paper: price });
  await call("content.publish", { ...product, languages: ["en"], revision });
  await call("stock.count", {
    once: "opening",
    changes: [{ product: product.id, variant: "paper", revision: 0, from: 0, to: 5 }],
  });
  await call("shop.save_delivery", {
    id: "post",
    name: { en: "Post" },
    help: {},
    goesTo: ["GB"],
    notTo: [],
    collects: false,
    price: { by: "order", price: { $money: [postage, "GBP"] } },
    freeFrom: null,
    notFor: [],
    revision: 0,
  });
}

export async function orderSongbook({ call }: Studio, name: string) {
  const id = crypto.randomUUID();
  const { revision } = await call("orders.save_draft", {
    id,
    revision: 0,
    language: "en",
    market: "default",
    accountId: null,
    name,
    email: `${name.toLowerCase()}@home.example`,
    phone: null,
    address: {
      line1: "1 Mill Street",
      line2: "",
      city: "Leeds",
      region: "",
      postcode: "LS1 1AA",
      country: "GB",
    },
    items: [{ variant: "paper", quantity: 1 }],
    code: null,
    delivery: "post",
    payBy: "online",
    deposit: null,
  });
  const { confirmation } = await call("orders.review_draft", { id, revision });
  const { url, payment } = await call("orders.submit_draft", { id, revision, confirmation });
  assert.isNotNull(url);
  assert.isNotNull(payment);
  return { id, payment, url };
}

export async function payForSongbook(url: string) {
  const deployer = await openDeployer();
  const response = await deployer.post("/simulation/pay", JSON.stringify({ url, outcome: "paid" }));
  assert.isTrue(response.ok, await response.text());
  await settle();
}
