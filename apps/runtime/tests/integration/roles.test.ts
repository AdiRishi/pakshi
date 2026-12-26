import { shopCollections, type SiteDefinition } from "@repo/definition";
import { expect, it } from "vitest";

import { openAsColleague, openAsOwner, openSite, siteOf } from "../support/studio.ts";

const shop = { deliverTo: ["GB"], fields: {} };
const siteWith = (collections: SiteDefinition["collections"]) =>
  siteOf({
    payments: { currencies: { GBP: "stripe" } },
    shop,
    collections: { ...collections, ...shopCollections(shop, "GBP") },
  });
const pounds = (amount: number) => ({ $money: [amount * 100, "GBP"] });

it("lets an editor write about sizes, and only whoever may change prices change those", async () => {
  await openSite(siteWith({}));
  const olga = await openAsOwner();
  const ed = await openAsColleague(olga, "Ed", "editor");
  const hat = { collection: "shop/products", id: "hat", language: "en", seo: null };
  const small = { id: "s", price: pounds(20), was: pounds(25), sku: "HAT" };
  const { revision } = await olga.call("content.save_draft", {
    ...hat,
    values: { title: "Hat", variants: [small] },
    revision: null,
  });
  // They see no amount, so Studio sends it back as hidden. A new size starts without one.
  const hidden = { ...small, price: { $money: null }, was: { $money: null } };
  const saved = await ed.call("content.save_draft", {
    ...hat,
    values: {
      variants: [
        { ...hidden, sku: "HAT-S" },
        { id: "m", price: null },
      ],
    },
    revision,
  });
  const { languages } = await olga.call("content.open", { collection: hat.collection, id: hat.id });
  expect(languages[0]?.values).toMatchObject({
    variants: [
      { ...small, sku: "HAT-S" },
      { id: "m", price: null },
    ],
  });
  // Without its size a price would be gone as well.
  for (const variant of [
    { ...hidden, price: pounds(1) },
    { ...hidden, id: "l", price: pounds(1) },
    { id: "m", price: { $money: null } },
  ])
    await expect(
      ed.call("content.save_draft", {
        ...hat,
        values: { variants: [variant] },
        revision: saved.revision,
      }),
    ).rejects.toMatchObject({
      code: "not_allowed",
      message: expect.stringContaining('"Price"'),
    });
});
