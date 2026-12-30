import { expect, it } from "vitest";

import { openShop } from "../site.ts";

const select = { country: "GB", provider: "postcode", expected: null };

async function installed() {
  const settings = { POSTCODE_KEY: "sample" };
  const shop = await openShop({
    tax: {
      settings,
      send: async () => Response.json({ ok: "test" }),
    },
  });
  return { shop, settings };
}

it("lets settings editors choose a calculator and rejects stale or unknown choices", async () => {
  const { shop } = await installed();
  expect(await shop.staff("taxes.providers", {})).toEqual({
    providers: [{ id: "postcode", title: "Postcode", state: "test", missing: [] }],
    countries: [{ country: "GB", provider: null, registered: true }],
  });
  for (const invalid of [
    { ...select, provider: "unknown" },
    { ...select, country: "IE" },
  ])
    await expect(shop.staff("taxes.set_provider", invalid)).rejects.toMatchObject({
      code: "invalid",
    });
  await shop.staff("taxes.set_provider", select);
  await expect(
    shop.staff("taxes.set_provider", { ...select, provider: null }),
  ).rejects.toMatchObject({
    code: "condition",
  });
  expect((await shop.staff("taxes.providers", {})).countries).toEqual([
    { country: "GB", provider: "postcode", registered: true },
  ]);
});

it("keeps a disconnected choice visible when the seller stops collecting and allows a reset", async () => {
  const { shop, settings } = await installed();
  await shop.staff("taxes.set_provider", select);
  settings.POSTCODE_KEY = "";
  const { issuer } = await shop.staff("taxes.places", {});
  await shop.saveSeller({ collects: [], taxNumber: "" }, issuer);
  expect(await shop.staff("taxes.providers", {})).toEqual({
    providers: [
      {
        id: "postcode",
        title: "Postcode",
        state: "missing",
        missing: [{ name: "POSTCODE_KEY", help: "Under Keys." }],
      },
    ],
    countries: [{ country: "GB", provider: "postcode", registered: false }],
  });
  await shop.staff("taxes.set_provider", { country: "GB", provider: null, expected: "postcode" });
  expect((await shop.staff("taxes.providers", {})).countries).toEqual([]);
});

it("checks the selected provider instead of asking for a local US rate", async () => {
  const { shop, settings } = await installed();
  const { issuer } = await shop.staff("taxes.places", {});
  await shop.saveSeller(
    {
      collects: [
        {
          place: "US",
          ratesOf: { country: "US", region: "" },
          taxNumber: null,
          goodsUpTo: null,
        },
      ],
    },
    issuer,
  );
  await shop.staff("pricing.save_market", {
    id: "usa",
    countries: ["US"],
    revision: 0,
    name: "America",
    currency: "GBP",
  });
  await shop.staff("taxes.set_provider", { ...select, country: "US" });
  const us = async () =>
    (await shop.staff("pricing.readiness", {})).find(({ id }) => id === "usa")?.countries[0];
  expect(await us()).toMatchObject({ provider: { id: "postcode", title: "Postcode" }, tax: [] });
  expect(await shop.attention()).toEqual([]);
  settings.POSTCODE_KEY = "";
  expect(await us()).toMatchObject({ provider: { id: "postcode" }, tax: null });
  expect(await shop.attention()).toMatchObject([{ title: expect.stringContaining("calculator") }]);
});
