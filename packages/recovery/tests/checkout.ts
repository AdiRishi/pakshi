import assert from "node:assert/strict";
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";

import type {
  CheckoutOptions,
  CheckoutPaid,
  Confirmation,
  PaymentWebhook,
} from "@pakshi/payments-runtime";
import { createBackup, restoreBackup, type BackupSource } from "@repo/recovery-kit";
import { sealBuild } from "@repo/release-format";
import { openShop, type Shop } from "@repo/store-fixture";
import { makeTestPayments } from "@repo/test-payments";
import { Effect } from "effect";
import { Miniflare } from "miniflare";
import { z } from "zod";

const run = Effect.runPromise;
export const buyer = "guest:walks";
const siteOrigin = "https://walks.example";
const origin = "https://merchant.example";
const file = (path: string) => ({ path, bytes: Buffer.from("export default {}") });
const build = sealBuild({
  config: { auth: { id: "auth" } },
  mainModule: "site.js",
  modules: [file("site.js")],
  assets: [],
  source: ["AGENTS.md", "pnpm-lock.yaml", "package.json", "pakshi.config.ts", "src/index.ts"].map(
    file,
  ),
});
const identity = {
  host: "standalone",
  environment: "production",
  project: "walks",
  databaseId: "walks-db",
  deployment: 2,
  runtimeVersion: "walks-2",
} as const;

type Database = Parameters<typeof openShop>[0]["db"];

function localSource(db: Database): BackupSource {
  return {
    async moduleTables() {
      const { results } = await db
        .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
        .all<{ name: string }>();
      return results.map(({ name }) => name);
    },
    async exportDatabase(tables) {
      const [dump] = await db
        .prepare("PRAGMA miniflare_d1_export(?,?,?);")
        .bind(0, 0, ...tables)
        .raw<string[]>();
      assert.ok(dump);
      return { bookmark: "before-payment", sql: new Blob([dump.join("\n")]).stream() };
    },
    listFiles: async () => [],
    async readFile() {
      assert.fail("A checkout backup has no files.");
    },
    async readObject() {
      assert.fail("A checkout backup has no objects.");
    },
  };
}

// Load the inspected rows before initialize() recreates the stock and gift balance triggers.
async function loadCopy(path: string, target: Database) {
  using copy = new DatabaseSync(path, { readOnly: true });
  const table = z.object({ name: z.string(), sql: z.string() });
  const statements = [target.prepare("PRAGMA defer_foreign_keys=ON")];
  for (const row of copy
    .prepare("SELECT name,sql FROM sqlite_schema WHERE type='table'")
    .iterate()) {
    const { name, sql } = table.parse(row);
    statements.push(target.prepare(sql));
    for (const record of copy.prepare(`SELECT * FROM "${name}"`).iterate()) {
      const values = Object.values(record);
      statements.push(
        target
          .prepare(`INSERT INTO "${name}" VALUES(${values.map(() => "?").join(",")})`)
          .bind(...values),
      );
    }
  }
  await target.batch(statements);
}

export async function rehearsal(context: TestContext) {
  const root = mkdtempDisposableSync(join(tmpdir(), "checkout-"));
  context.after(() => root.remove());
  const runtime = new Miniflare({
    cf: false,
    enableDevRegistry: false,
    host: "127.0.0.1",
    port: 0,
    workers: [
      {
        config: {
          name: "checkout",
          compatibilityDate: "2026-12-01",
          manifest: {
            mainModule: "worker.mjs",
            modulesRoot: process.cwd(),
            modules: { "worker.mjs": { type: "esm", contents: "export default {}" } },
          },
          env: {
            DB: { type: "d1", id: "original" },
            RESTORED: { type: "d1", id: "restored" },
          },
        },
      },
    ],
  });
  context.after(() => runtime.dispose());
  const { DB, RESTORED } = await runtime.getBindings<{
    DB: Database;
    RESTORED: Database;
  }>();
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
    DB.prepare("CREATE TABLE payments_credentials(secret TEXT)"),
    DB.prepare("INSERT INTO payments_credentials VALUES (?)").bind(privateValue),
  ]);
  const merchant = makeTestPayments({ db: DB, origin, siteOrigin, merchant: "walks" });
  await merchant.initialize();
  const options = {
    db: DB,
    provider: merchant.provider,
    returnOrigin: siteOrigin,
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
    enqueuePaid: () => Effect.fail("Handoff paused"),
  } satisfies CheckoutOptions;
  const checkout = await openShop(options);
  const recipientId = await run(checkout.customers.resolve("kim"));
  const archive = join(root.path, "archive");
  const directory = join(root.path, "inspection");
  const delivered: CheckoutPaid[] = [];

  async function backup(...credentials: string[]) {
    const report = await createBackup({
      directory: archive,
      build,
      identity,
      source: localSource(DB),
    });
    const { results } = await DB.prepare(
      "SELECT token, webhook_key FROM test_payment_sessions",
    ).all<{
      token: string;
      webhook_key: string | null;
    }>();
    const privateData = [
      privateValue,
      ...credentials,
      ...results.flatMap(({ token, webhook_key }) => [token, webhook_key]),
    ];
    for (const name of ["database.sqlite", "manifest.json", "build.pakshi"]) {
      const bytes = readFileSync(join(archive, name));
      for (const value of privateData) {
        if (value) assert.equal(bytes.includes(value), false, `Credential in ${name}`);
      }
    }
    assert.equal(report.objects, 0);
    return report;
  }

  async function restore() {
    await restoreBackup({ archive, directory });
    await loadCopy(join(directory, "database.sqlite"), RESTORED);
    return openShop({
      ...options,
      db: RESTORED,
      offers: {},
      enqueuePaid: (event) =>
        Effect.sync(() => {
          delivered.push(event);
        }),
    });
  }

  async function pay(service: Shop, url: string) {
    const notices: PaymentWebhook[] = [];
    const response = await merchant.fetch(
      new Request(url, {
        method: "POST",
        headers: { Origin: origin },
        body: new URLSearchParams({ decision: "pay" }),
      }),
      async (notice) => {
        notices.push(notice);
        return true;
      },
    );
    assert.equal(response.status, 303);
    const [notice] = notices;
    assert.ok(notice);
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

export async function basket(checkout: Shop, recipientId: string, credit = 300) {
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
  const prepared = await run(site.prepare({ ...cart, recipientId }));
  assert.equal(prepared.status, "ready");
  const key = { source: "commerce", buyer, quoteId: prepared.quote.id };
  return { key, confirmation: await run(checkout.confirm({ ...key, recipientId })), giftCardCode };
}
