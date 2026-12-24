import assert from "node:assert/strict";
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";

import payments from "@pakshi/payments-runtime";
import type { Json } from "@pakshi/runtime";
import type { Confirmation } from "@repo/payments-contract";
import { createBackup, restoreBackup } from "@repo/recovery-kit";
import { openSite, RefundingMerchant, shared, type Settings, type Site } from "@repo/store-fixture";
import { Effect } from "effect";

import { loadCopy, localSource, siteBuild, twoDatabases } from "./database.ts";

const run = Effect.runPromise;
export const buyer = "user:kim";
const build = siteBuild({
  auth: { id: "auth" },
  modules: ["payments", "customers", "access", "subscriptions", "orders"].map((id) => ({
    id,
    runtime: `@pakshi/${id}-runtime`,
    options: {},
  })),
});
const identity = {
  host: "standalone",
  environment: "production",
  project: "walks",
  databaseId: "walks-db",
  deployment: 2,
  runtimeVersion: "walks-2",
} as const;

export async function rehearsal(context: TestContext) {
  const root = mkdtempDisposableSync(join(tmpdir(), "checkout-"));
  context.after(() => root.remove());
  const { DB, RESTORED } = await twoDatabases(context);
  const privateValue = crypto.randomUUID();
  await DB.batch([
    DB.prepare("CREATE TABLE site_user(id TEXT PRIMARY KEY, email TEXT NOT NULL) STRICT"),
    DB.prepare("INSERT INTO site_user VALUES('kim','kim@example.org')"),
    DB.prepare(
      "CREATE TABLE site_two_factor(userId TEXT PRIMARY KEY REFERENCES site_user(id), state TEXT NOT NULL) STRICT",
    ),
    DB.prepare("CREATE TABLE site_session(token TEXT)"),
    DB.prepare("INSERT INTO site_session VALUES (?)").bind(privateValue),
    DB.prepare("CREATE TABLE site_account(password TEXT)"),
    DB.prepare("INSERT INTO site_account VALUES (?)").bind(privateValue),
    DB.prepare("CREATE TABLE test_auth_messages(code TEXT)"),
    DB.prepare("INSERT INTO test_auth_messages VALUES (?)").bind(privateValue),
  ]);
  const merchant = new RefundingMerchant();
  const delivered: Json[] = [];
  const settings = {
    merchants: [merchant],
    features: ["customers", "access", "subscriptions", "orders", "commerce"],
    tax: { mode: "inclusive", rates: { standard: 2000 } },
    offers: {
      recording: {
        title: "Harbour",
        amount: 900,
        currency: "GBP",
        taxClass: "standard",
        fulfilment: { kind: "access", resource: "harbour" },
      },
      pass: {
        title: "Island pass",
        amount: 1500,
        currency: "GBP",
        taxClass: "standard",
        fulfilment: { kind: "pass", plan: "islands", periodMonths: 1, resources: ["island"] },
      },
    },
    onPaid: async (event) => void delivered.push(event),
  } satisfies Settings;
  const unused = () => assert.fail("A shop keeps no files.");
  const on = (db: typeof DB) => ({
    payments,
    db,
    files: { put: unused, get: unused, delete: unused },
    limiter: { limit: async () => ({ success: true }) },
  });
  const browser = shared();
  const checkout = await run(openSite(on(DB), settings, browser));
  const recipientId = await run(checkout.customers.resolve("kim"));
  const archive = join(root.path, "archive");
  const directory = join(root.path, "inspection");

  async function backup(...credentials: string[]) {
    const report = await createBackup({
      directory: archive,
      build,
      identity,
      source: localSource(DB),
    });
    for (const name of ["database.sqlite", "manifest.json", "build.pakshi"]) {
      const bytes = readFileSync(join(archive, name));
      for (const value of [privateValue, ...credentials])
        assert.equal(bytes.includes(value), false, `Credential in ${name}`);
    }
    assert.equal(report.objects, 0);
    delivered.length = 0;
    return report;
  }

  /** The queue does not survive the restore, unlike the staff member's open page. */
  async function restore() {
    await restoreBackup({ archive, directory });
    await loadCopy(join(directory, "database.sqlite"), RESTORED);
    return run(openSite(on(RESTORED), { ...settings, offers: {} }, { ...browser, queue: [] }));
  }

  async function pay(service: Site, checkoutId: string) {
    merchant.pay(checkoutId);
    const notice = merchant.notice(checkoutId);
    assert.ok(await run(service.webhook(notice)));
    await run(service.drain());
    assert.ok(await run(service.webhook(notice)));
  }

  return { checkout, recipientId, backup, restore, pay, delivered };
}

export function page(result: Confirmation | null) {
  assert.equal(result?.status, "ready");
  assert.equal(result.action.kind, "hosted");
  return { checkoutId: result.checkoutId, url: result.action.url };
}

export const cart = { buyer, cartId: "gifts" };

export async function basket(checkout: Site, recipientId: string, credit = 300) {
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
      amount: credit,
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
  const prepared = await run(site.prepare({ ...cart, recipientId, customerId: recipientId }));
  assert.equal(prepared.status, "ready");
  const key = { source: "commerce", buyer, quoteId: prepared.quote.id };
  return { key, confirmation: await run(checkout.confirm(key)), giftCardCode };
}
