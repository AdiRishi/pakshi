import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import { openPurchase, readPurchases, updatePurchase } from "../src/purchase-log.ts";

const pass = { slot: "mara/library-monthly", kind: "library-monthly", locale: "en" } as const;
const basket = { slot: "basket/quote-1", kind: "basket", locale: "en" } as const;

beforeEach(() => {
  const saved = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    },
  });
});

await test("a retry keeps its key even after the buyer starts another purchase", () => {
  const first = openPurchase(pass);
  updatePurchase(first.id, { checkoutId: "checkout-1" });
  openPurchase(basket);

  const retry = openPurchase({ ...pass, locale: "fr" });

  assert.equal(retry.id, first.id);
  assert.equal(retry.checkoutId, "checkout-1");
  // The payment page returns to the purchase the buyer opened last.
  assert.equal(readPurchases().at(-1)?.id, first.id);
});

await test("two accounts on one browser never share a purchase", () => {
  const mara = openPurchase(pass);
  const noor = openPurchase({ ...pass, slot: "noor/library-monthly" });

  assert.notEqual(noor.id, mara.id);
});

for (const settled of ["paid", "expired"] as const) {
  await test(`buying again after a purchase is ${settled} uses a new key`, () => {
    const first = openPurchase(basket);
    updatePurchase(first.id, { settled });

    assert.notEqual(openPurchase(basket).id, first.id);
  });
}

await test("a long history never drops a purchase that is still open", () => {
  const open = openPurchase(pass);
  for (let count = 0; count < 30; count++) {
    updatePurchase(openPurchase(basket).id, { settled: "paid" });
  }

  assert.equal(openPurchase(pass).id, open.id);
});
