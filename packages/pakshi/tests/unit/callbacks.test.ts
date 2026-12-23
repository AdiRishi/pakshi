import assert from "node:assert/strict";
import { test } from "node:test";

import { defineDiscount, defineSite, on, schedule } from "pakshi";
import { createClient, runDiscount, runJob, type ClientOptions } from "pakshi/server";

const identity = {
  id: "identity",
  client(binding: { readonly environment: string }, { cookie, guest }: ClientOptions = {}) {
    return { environment: binding.environment, cookie, guest, state: new Set<string>() };
  },
};

const env = { PAKSHI: { environment: "walks" }, PAKSHI_RELEASE: "walks-1:3" };
const checkout = { id: "order-1", offer: "walk", recipientId: "ada", resources: [] };
const job = { kind: "checkout.paid", version: 1, deliveryId: "d1", attempt: 1, checkout } as const;
const group = {
  release: "walks-1:3",
  variantId: "group",
  market: "UK",
  currency: "GBP",
  unitPrice: 1000,
  productId: "walk",
  customerId: "ada",
  quantity: 10,
};

await test("a delivery gets a fresh client on every attempt without inheriting a visitor", async () => {
  const config = defineSite({ modules: { identity } }, [
    on("checkout.paid", async ({ site, checkout, deliveryId, attempt }) => {
      assert.equal(site.identity.cookie, undefined);
      assert.equal(site.identity.environment, "walks");
      assert.equal(site.identity.guest, undefined);
      assert.equal(site.identity.state.size, 0);
      site.identity.state.add(checkout.id);
      assert.equal(deliveryId, "d1");
      if (attempt === 1) throw new Error("lost reply");
    }),
    schedule({
      name: "weekly",
      cron: "0 9 * * MON",
      timezone: "Europe/London",
      async run() {
        throw new Error("wrong job");
      },
    }),
  ]);
  const visitor = createClient(config, env.PAKSHI, { cookie: "visitor", guest: "guest" });
  await assert.rejects(runJob(config, env, job), /lost reply/u);
  await runJob(config, env, { ...job, attempt: 2 });
  assert.equal(visitor.identity.cookie, "visitor");
  assert.equal(visitor.identity.state.size, 0);
});

await test("a quote requires the configured variant and the release that started the calculation", async () => {
  const config = defineSite({ modules: { identity } }, [
    defineDiscount("group", ({ site, customerId, quantity }) =>
      customerId === "ada" && quantity >= 10 && !site.identity.cookie
        ? { percentOff: 15, label: "Partner" }
        : null,
    ),
  ]);
  assert.deepEqual(await runDiscount(config, env, group), { percentOff: 15, label: "Partner" });
  assert.equal(await runDiscount(config, env, { ...group, quantity: 9 }), null);
  await assert.rejects(runDiscount(config, env, { ...group, variantId: "map" }), /unavailable/u);
  await assert.rejects(runDiscount(config, env, { ...group, release: "walks-1:1" }), /release/u);
});
