import assert from "node:assert/strict";
import { test } from "node:test";

import { planModules, readSite, type SiteConfig } from "@repo/module-plan";

const offer = { title: "Harbour Loop", amount: 800, currency: "GBP", taxClass: "standard" };
const recording = { ...offer, fulfilment: { kind: "access", resource: "harbour-loop" } } as const;
const pass = {
  ...offer,
  fulfilment: { kind: "pass", plan: "library", periodMonths: 1, resources: ["harbour-loop"] },
} as const;
const map = { ...offer, fulfilment: { kind: "order", collection: "Ferry steps" } } as const;

type Modules = SiteConfig["modules"];
type Offers = Extract<Modules[string], { id: "payments" }>["offers"];

const auth = { id: "auth" } as const;
const access = { id: "access" } as const;
const subscriptions = { id: "subscriptions" } as const;
const orders = { id: "orders", path: "/order" } as const;
const commerce = { id: "commerce" } as const;
const selling = (offers: Offers) =>
  ({
    id: "payments",
    presentation: "hosted",
    returnPath: "/",
    tax: { mode: "inclusive", rates: { standard: 2000 } },
    offers,
  }) as const;

await test("a site can sell a recording and a pass without Commerce or Orders", () => {
  const checkout = selling({ "harbour-audio": recording, "library-monthly": pass });
  const plan = planModules({ modules: { auth, access, subscriptions, checkout } });
  assert.deepEqual(Object.keys(plan).toSorted(), ["access", "auth", "payments", "subscriptions"]);
});

const refused: readonly [string, Modules, string][] = [
  [
    "a recording without Access",
    { auth, checkout: selling({ "harbour-audio": recording }) },
    'The offer "harbour-audio" grants access. Enable Access with @pakshi/access.',
  ],
  [
    "a pass without Subscriptions",
    { auth, access, checkout: selling({ "library-monthly": pass }) },
    'The offer "library-monthly" sells a pass. Enable Subscriptions with @pakshi/subscriptions.',
  ],
  [
    "a recording without Auth or Access",
    { checkout: selling({ "harbour-audio": recording }) },
    'The offer "harbour-audio" grants access. Enable Auth with @pakshi/auth and Access with @pakshi/access.',
  ],
  [
    "a recording without Auth",
    { access, checkout: selling({ "harbour-audio": recording }) },
    'The offer "harbour-audio" grants access. Enable Auth with @pakshi/auth.',
  ],
  [
    "a pass without Access",
    { auth, subscriptions, checkout: selling({ "library-monthly": pass }) },
    'The offer "library-monthly" sells a pass. Enable Access with @pakshi/access.',
  ],
  [
    "a map without Orders",
    { checkout: selling({ "printed-map": map }) },
    'The offer "printed-map" is something to collect. Enable Orders with @pakshi/orders.',
  ],
  [
    "an offer in a tax class without a rate",
    { orders, checkout: selling({ "printed-map": { ...map, taxClass: "zero" } }) },
    'The offer "printed-map" has no rate for the tax class "zero".',
  ],
  [
    "a checkout with nothing to sell",
    { checkout: selling({}) },
    "Define at least one offer, or enable Commerce to sell products.",
  ],
];

for (const [mistake, modules, message] of refused) {
  await test(`planning names the fix for ${mistake}`, () => {
    assert.throws(() => planModules({ modules }), { message });
  });
}

await test("a site with Commerce needs no offers", () => {
  assert.ok(planModules({ modules: { orders, commerce, checkout: selling({}) } }).commerce);
});

await test("a settings error names every wrong value and nothing else", () => {
  const checkout = selling({ "printed-map": { ...map, amount: 8.5 } });
  const places = { id: "Places!", runtime: "@example/places", options: {} };
  assert.throws(() => readSite({ modules: { orders, checkout, places } }), {
    message: `Expected an integer
  at ["modules"]["checkout"]["offers"]["printed-map"]["amount"]
Expected a string matching the RegExp ^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$
  at ["modules"]["places"]["id"]`,
  });
});

await test("a module needs a name, because site code uses it", () => {
  assert.throws(() => readSite({ modules: { orders, "": selling({ "printed-map": map }) } }), {
    message: 'Give each module a name in pakshi.config.ts, such as "checkout".',
  });
});
