import assert from "node:assert/strict";
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";

import payments from "@pakshi/payments-runtime";
import type { Json } from "@pakshi/runtime";
import type { Confirmation } from "@repo/payments-contract";
import { createBackup, restoreBackup } from "@repo/recovery-kit";
import { openSite, Merchant, shared, type Settings, type Site } from "@repo/store-fixture";
import { Effect } from "effect";

import { loadCopy, localSource, siteBuild, twoDatabases } from "./database.ts";

const run = Effect.runPromise;
export const buyer = "user:kim";
const build = siteBuild({
  modules: ["payments", "customers", "access", "orders", "commerce"].map((id) => ({
    id,
    runtime: `@pakshi/${id}-runtime`,
    options: {},
  })),
});
const identity = {
  host: "standalone",
  project: "walks",
  databaseId: "walks-db",
  deployment: 2,
  runtimeVersion: "walks-2",
} as const;

export async function rehearsal(context: TestContext) {
  const root = mkdtempDisposableSync(join(tmpdir(), "checkout-"));
  context.after(() => root.remove());
  const { DB, RESTORED } = await twoDatabases(context);
  const merchant = new Merchant();
  const delivered: Json[] = [];
  const settings = {
    merchants: [merchant],
    features: ["customers", "access", "orders", "commerce"],
    tax: { mode: "inclusive", rates: { standard: 2000 } },
    offers: {},
    onPaid: async (event) => void delivered.push(event),
  } satisfies Settings;
  const unused = () => assert.fail("A shop keeps no files.");
  const on = (db: typeof DB) => ({
    payments,
    db,
    files: {
      put: unused,
      get: unused,
      delete: unused,
      createMultipartUpload: unused,
      resumeMultipartUpload: unused,
    },
    limiter: { limit: async () => ({ success: true }) },
  });
  const browser = shared();
  const checkout = await run(openSite(on(DB), settings, browser));
  const archive = join(root.path, "archive");
  const directory = join(root.path, "inspection");

  async function backup(...credentials: string[]) {
    await createBackup({
      directory: archive,
      build,
      identity,
      mode: "production",
      source: localSource(DB),
    });
    for (const name of ["database.sqlite", "manifest.json", "build.pakshi"]) {
      const bytes = readFileSync(join(archive, name));
      for (const value of credentials)
        assert.equal(bytes.includes(value), false, `Credential in ${name}`);
    }
  }

  /** The queue does not survive the restore, unlike the staff member's open page. */
  async function restore() {
    await restoreBackup({ archive, directory });
    await loadCopy(join(directory, "database.sqlite"), RESTORED);
    return run(openSite(on(RESTORED), settings, { ...browser, queue: [] }));
  }

  async function pay(service: Site, checkoutId: string) {
    merchant.pay(checkoutId);
    const notice = merchant.notice(checkoutId);
    assert.ok(await run(service.webhook(notice)));
    await run(service.drain());
    assert.ok(await run(service.webhook(notice)));
  }

  return { checkout, backup, restore, pay, delivered };
}

export function page(result: Confirmation | null) {
  assert.equal(result?.status, "ready");
  assert.equal(result.action.kind, "hosted");
  return { checkoutId: result.checkoutId, url: result.action.url };
}

export const cart = { buyer, cartId: "gifts" };

export async function basket(checkout: Site) {
  const { staff, site } = checkout.commerce;
  const giftCardCode = crypto.randomUUID();
  const market = { market: "uk", currency: "GBP" };
  const active = { revision: null, active: true };
  const productId = "harbour";
  const taxClass = "standard";
  const map = {
    ...active,
    taxClass,
    id: "map",
    productId,
    title: "Printed map",
    idempotencyKey: "map",
  };
  const audio = {
    ...active,
    taxClass,
    id: "audio",
    productId,
    title: "Audio guide",
    idempotencyKey: "audio",
  };
  const writes = [
    staff.saveProduct({
      ...active,
      id: productId,
      title: "Harbour walk",
      description: "",
      categories: [],
      images: [],
      idempotencyKey: "product",
    }),
    staff.saveVariant({ ...map, fulfilment: { kind: "physical" } }),
    staff.saveVariant({ ...audio, fulfilment: { kind: "access", resource: "harbour" } }),
    staff.savePrice({
      ...active,
      ...market,
      variantId: "map",
      amount: 500,
      idempotencyKey: "print-price",
    }),
    staff.savePrice({
      ...active,
      ...market,
      variantId: "audio",
      amount: 900,
      idempotencyKey: "audio-price",
    }),
    staff.saveTax({
      ...market,
      country: "GB",
      rates: { standard: 0 },
      mode: "inclusive",
      taxShipping: false,
      revision: null,
      idempotencyKey: "tax",
    }),
    staff.saveShipping({
      ...active,
      ...market,
      id: "pickup",
      label: "Clock tower",
      amount: 0,
      kind: "collection",
      idempotencyKey: "pickup",
    }),
    staff.saveDiscount({
      ...active,
      ...market,
      code: "club",
      label: "Club",
      minimumSubtotal: 0,
      benefit: { kind: "fixed", amount: 100 },
      idempotencyKey: "club",
    }),
    staff.adjustStock({
      variantId: "map",
      delta: 5,
      reason: "First printing",
      revision: null,
      idempotencyKey: "print",
    }),
    staff.issueGiftCard({
      id: "card",
      code: giftCardCode,
      currency: "GBP",
      amount: 300,
      idempotencyKey: "issue",
    }),
    site.saveCart({
      ...market,
      ...cart,
      revision: null,
      idempotencyKey: "gift",
      giftCardCode,
      delivery: { methodId: "pickup" },
      discountCode: "club",
      lines: [
        { variantId: "map", quantity: 1 },
        { variantId: "audio", quantity: 1 },
      ],
    }),
  ];
  for (const write of writes) assert.equal((await run(write)).status, "saved");
  const prepared = await run(site.prepare(cart));
  assert.equal(prepared.status, "ready");
  const key = { source: "commerce", buyer, quoteId: prepared.quote.id };
  return { key, confirmation: await run(checkout.confirm(key)), giftCardCode };
}
