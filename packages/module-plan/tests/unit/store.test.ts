import assert from "node:assert/strict";
import { test } from "node:test";

import { planModules, readSite, type SiteConfig } from "@repo/module-plan";

type Modules = SiteConfig["modules"];

const auth = { id: "auth" } as const;
const access = { id: "access" } as const;
const subscriptions = { id: "subscriptions" } as const;
const orders = { id: "orders", path: "/order" } as const;
const commerce = { id: "commerce" } as const;
const checkout = { id: "payments", runtime: "@pakshi/payments-runtime", options: {} } as const;

await test("a site can sell access and passes without Commerce or Orders", () => {
  const plan = planModules({ modules: { auth, access, subscriptions, checkout } });
  assert.deepEqual(Object.keys(plan).toSorted(), ["access", "auth", "modules", "subscriptions"]);
});

const refused: readonly [string, Modules, string][] = [
  [
    "Commerce without Payments",
    { commerce, orders },
    "Enable Checkout with @pakshi/payments to take payments.",
  ],
  ["Commerce without Orders", { commerce, checkout }, "Commerce requires Orders."],
  ["Access without Auth", { access, checkout }, "Personal access requires Auth."],
  [
    "Subscriptions without Access",
    { auth, subscriptions, checkout },
    "A subscription pass requires Access.",
  ],
];

for (const [mistake, modules, message] of refused) {
  await test(`planning names the fix for ${mistake}`, () => {
    assert.throws(() => planModules({ modules }), { message });
  });
}

await test("a settings error names every wrong value and nothing else", () => {
  const places = { id: "Places!", runtime: "@example/places", options: {} };
  assert.throws(() => readSite({ modules: { orders: { ...orders, path: "order" }, places } }), {
    message: /at \["modules"\]\["orders"\]\["path"\][^]*at \["modules"\]\["places"\]\["id"\]$/u,
  });
});

await test("a module needs a name, because site code uses it", () => {
  assert.throws(() => readSite({ modules: { orders, "": checkout } }), {
    message: 'Give each module a name in pakshi.config.ts, such as "checkout".',
  });
});
