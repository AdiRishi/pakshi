import { shopCollections } from "@repo/definition";
import { expect, it } from "vitest";

import { openAsColleague, openAsOwner, openSite, siteOf } from "../support/studio.ts";

const shop = { deliverTo: ["GB"], fields: {} };
const ireland = { id: "ie", name: "Ireland", currency: "EUR", countries: ["IE"], revision: 0 };

it("tells somebody who only has the settings whether buyers of any market can choose a pickup site", async () => {
  await openSite(
    siteOf({
      payments: { currencies: { GBP: "stripe", EUR: "stripe" } },
      shop,
      collections: shopCollections(shop),
      roles: { keeper: { label: "Keeper", can: ["settings.edit"] } },
    }),
  );
  const owner = await openAsOwner("Olga");
  const keeper = await openAsColleague(owner, "Kit", "keeper");
  await expect(keeper.call("pricing.save_market", ireland)).rejects.toMatchObject({
    code: "not_allowed",
  });
  await owner.call("pricing.save_market", ireland);
  await keeper.call("stock.save_location", {
    id: "leeds",
    name: "Leeds",
    address: {
      name: "Mill",
      phone: "",
      line1: "1 Mill Street",
      line2: "",
      city: "Leeds",
      region: "",
      postcode: "LS1 1AA",
      country: "GB",
    },
    active: true,
    pickup: true,
    instructions: null,
    revision: 0,
  });
  const offered = async () => {
    const markets = await keeper.call("pricing.markets", {});
    const found = [];
    for (const { id: market } of markets)
      for (const { id, location } of await keeper.call("shop.deliveries", { market }))
        if (location === "leeds") found.push({ market, id });
    return found;
  };
  expect(await offered()).toEqual([]);
  await keeper.call("shop.save_delivery", {
    market: "ie",
    id: "collect",
    revision: 0,
    name: { en: "Collect in Leeds" },
    help: {},
    goesTo: [],
    notTo: [],
    collects: true,
    location: "leeds",
    price: { by: "order", price: { $money: [0, "EUR"] } },
    freeFrom: null,
    notFor: [],
  });
  expect(await offered()).toEqual([{ market: "ie", id: "collect" }]);
});
