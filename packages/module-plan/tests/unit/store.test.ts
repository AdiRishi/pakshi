import assert from "node:assert/strict";
import { test } from "node:test";

import { planModules, readSite } from "@repo/module-plan";

const auth = { id: "auth" } as const;
const commerce = { id: "commerce" } as const;
const checkout = { id: "payments", runtime: "@pakshi/payments-runtime", options: {} } as const;

await test("a site can sell without Commerce or Orders", () => {
  const plan = planModules({ modules: { auth, checkout } });
  assert.deepEqual(Object.keys(plan).toSorted(), ["auth", "modules", "order"]);
});

await test("Commerce needs Payments to sell", () => {
  assert.throws(() => planModules({ modules: { commerce } }), {
    message: "Enable Checkout with @pakshi/payments to take payments.",
  });
});

await test("a settings error names every wrong value and nothing else", () => {
  const places = { id: "Places!", runtime: "@example/places", options: {} };
  const maps = { id: "maps", runtime: "", options: {} };
  assert.throws(() => readSite({ modules: { maps, places } }), {
    message: /at \["modules"\]\["maps"\]\["runtime"\][^]*at \["modules"\]\["places"\]\["id"\]$/u,
  });
});

await test("a module needs a name, because site code uses it", () => {
  assert.throws(() => readSite({ modules: { commerce, "": checkout } }), {
    message: 'Give each module a name in pakshi.config.ts, such as "checkout".',
  });
});
