import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import { sealBuild, type ReleaseBuild } from "@repo/release-format";
import { z } from "zod";

import { inspectDeployment } from "../src/index.ts";

const reference = "c50a52cc-100a-451d-8740-7e828d672de1";
const target = {
  accountId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  token: "operator-token",
  databaseId: "7103231a-77db-462f-854f-483a23390fa5",
};
const forms = {
  id: "forms",
  definitions: { walk: { controls: ["text"], required: {}, initialQuestions: [] } },
} as const;

function release(config: ReleaseBuild["config"]) {
  const file = (path: string) => ({ path, bytes: Buffer.from("private") });
  return sealBuild({
    config,
    mainModule: "site.js",
    modules: [file("site.js")],
    assets: [],
    source: ["AGENTS.md", "pnpm-lock.yaml", "package.json", "pakshi.config.ts", "src/index.ts"].map(
      file,
    ),
  });
}

const submissions = `
  CREATE TABLE forms_submissions(receipt TEXT PRIMARY KEY, owner TEXT, answers TEXT);
  INSERT INTO forms_submissions VALUES ('${reference}', 'guest-secret', 'private answer'), ('other','guest','private');
`;
const deliveries = `
  CREATE TABLE email_deliveries(receipt TEXT UNIQUE, status TEXT, destination TEXT, error TEXT);
  INSERT INTO email_deliveries VALUES
    ('${reference}', 'failed', 'owner@example.org', 'sensitive error'),
    ('other', 'sent', 'staff@example.org', NULL),
    ('processing', 'pending', 'staff@example.org', NULL);
`;
const webhooks = `
  CREATE TABLE forms_webhook_deliveries(receipt TEXT UNIQUE, status TEXT, destination TEXT, error TEXT);
  INSERT INTO forms_webhook_deliveries VALUES
    ('${reference}', 'failed', 'private-crm', 'private response'),
    ('other', 'pending', 'private-crm', NULL);
`;
const purchases = `
  CREATE TABLE payments_checkouts(checkout_id TEXT PRIMARY KEY, status TEXT, buyer TEXT, terms TEXT);
  INSERT INTO payments_checkouts VALUES ('${reference}', 'pending', 'user:private', '{
    "amount":800,"fulfilment":{"kind":"access","resource":"harbour","customerId":"recipient"}
  }');
`;
const access = `
  CREATE TABLE customers(id TEXT PRIMARY KEY, user_id TEXT UNIQUE);
  CREATE TABLE access_reports(reference TEXT PRIMARY KEY, user_id TEXT, resource TEXT, checkout_id TEXT, granted INTEGER, expires_at INTEGER);
  CREATE TABLE access_purchases(checkout_id TEXT, customer_id TEXT, resource TEXT, refunded_at INTEGER);
  CREATE TABLE access_memberships(checkout_id TEXT, customer_id TEXT, resource TEXT, starts_at INTEGER, ends_at INTEGER, revoked_at INTEGER);
  INSERT INTO customers VALUES ('recipient','private');
  INSERT INTO access_memberships VALUES ('pass','recipient','harbour',0,9999999999999,NULL);
  INSERT INTO access_reports VALUES ('pk_4cd92f81f3a744a0','private','harbour','${reference}',1,9999999999999);
`;

function d1(db: DatabaseSync): typeof fetch {
  db.exec("PRAGMA query_only=ON");
  return async (input, init) => {
    const request = new Request(input, init);
    assert.equal(
      request.url,
      `https://api.cloudflare.com/client/v4/accounts/${target.accountId}/d1/database/${target.databaseId}/query`,
    );
    assert.equal(request.headers.get("authorization"), "Bearer operator-token");
    assert.equal(request.redirect, "error");
    const { sql, params } = z
      .object({ sql: z.string(), params: z.array(z.string()) })
      .parse(await request.json());
    assert.ok(!sql.includes(reference));
    const results = db.prepare(sql).all(...params);
    return Response.json({ success: true, result: [{ success: true, results }] });
  };
}

await test("inspection still reports email failures on databases that predate webhooks and erasure", async () => {
  using db = new DatabaseSync(":memory:");
  db.exec(
    submissions +
      deliveries +
      `
    CREATE TABLE content_schedule(due INTEGER);
    INSERT INTO content_schedule VALUES(1000), (2000), (9999999999999);
    CREATE TABLE media_assets(status TEXT, created_at INTEGER);
    INSERT INTO media_assets VALUES
      ('staging', 0), ('discarding', 1000), ('ready', 1000), ('staging', unixepoch()*1000);
  `,
  );
  const build = release({
    forms: { ...forms, notify: "owner@example.org" },
    media: { id: "media" },
    content: {
      id: "content",
      locales: ["en"],
      defaultLocale: "en",
      collections: { walks: { publishing: true, fields: { title: { type: "text" } } } },
    },
  });
  assert.deepEqual(await inspectDeployment({ ...target, build, reference, send: d1(db) }), {
    submissions: 2,
    pendingEmails: 1,
    failedEmails: 1,
    pendingWebhooks: null,
    failedWebhooks: null,
    dueSchedules: 2,
    staleUploads: 2,
    receipt: { submission: "accepted", delivery: "failed", webhook: "unknown" },
  });
});

await test("a webhook failure is visible even when the form sends no email", async () => {
  using db = new DatabaseSync(":memory:");
  db.exec(submissions + webhooks);
  const build = release({ forms: { ...forms, webhook: "private-crm" } });
  assert.deepEqual(await inspectDeployment({ ...target, build, reference, send: d1(db) }), {
    submissions: 2,
    pendingEmails: null,
    failedEmails: null,
    pendingWebhooks: 1,
    failedWebhooks: 1,
    dueSchedules: null,
    staleUploads: null,
    receipt: { submission: "accepted", delivery: "unknown", webhook: "failed" },
  });
});

await test("an erased receipt confirms past acceptance without exposing retry fingerprints", async () => {
  using db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE forms_submissions(receipt TEXT PRIMARY KEY);
    CREATE TABLE forms_tombstones(receipt TEXT PRIMARY KEY, owner TEXT, key_hash TEXT, answers_mac TEXT);
    INSERT INTO forms_tombstones VALUES ('${reference}', 'guest-secret', 'key-hash', 'answers-mac');
  `);
  const build = release({ forms });
  assert.deepEqual(await inspectDeployment({ ...target, build, reference, send: d1(db) }), {
    submissions: 0,
    pendingEmails: null,
    failedEmails: null,
    pendingWebhooks: null,
    failedWebhooks: null,
    dueSchedules: null,
    staleUploads: null,
    receipt: { submission: "erased", delivery: "unknown", webhook: "unknown" },
  });
});

await test("a form receipt keeps its meaning if a checkout has the same UUID", async () => {
  using db = new DatabaseSync(":memory:");
  db.exec(submissions + purchases + access);
  const report = await inspectDeployment({
    ...target,
    build: release({ forms }),
    reference,
    send: d1(db),
  });
  assert.equal(report.receipt?.submission, "accepted");
  assert.ok(!("purchase" in report));
});

await test("a checkout can be pending while the listener can play the walk through a pass", async () => {
  using db = new DatabaseSync(":memory:");
  db.exec(purchases + access);
  const report = await inspectDeployment({
    ...target,
    build: release({ forms }),
    reference: "pk_4cd92f81f3a744a0",
    send: d1(db),
  });
  assert.ok("purchase" in report);
  assert.deepEqual(report.purchase, {
    payment: "pending",
    grant: "missing",
    recipientAccess: "granted",
    listenerAccess: "granted",
    reportedVisit: "granted",
    accountAtReport: "recipient",
  });
});

await test("an older checkout can confirm payment without access or visit records", async () => {
  using db = new DatabaseSync(":memory:");
  db.exec(purchases + "UPDATE payments_checkouts SET status='paid'");
  const report = await inspectDeployment({
    ...target,
    build: release({ forms }),
    reference,
    send: d1(db),
  });
  assert.ok("purchase" in report);
  assert.deepEqual(report.purchase, {
    payment: "verified",
    grant: "unknown",
    recipientAccess: "unknown",
    listenerAccess: "unknown",
    reportedVisit: "unknown",
    accountAtReport: "unknown",
  });
});

await test("a withdrawn basket grant leaves the recipient's other source of access intact", async () => {
  using db = new DatabaseSync(":memory:");
  db.exec(
    purchases +
      access +
      `
    CREATE TABLE commerce_quotes(id TEXT PRIMARY KEY, buyer TEXT, terms TEXT);
    INSERT INTO commerce_quotes VALUES ('selection','user:private','{
      "recipientId":"recipient","lines":[{"fulfilment":{"kind":"physical"}},
        {"fulfilment":{"kind":"access","resource":"harbour"}}]
    }');
    UPDATE payments_checkouts SET status='paid', terms='{
      "amount":0,"fulfilment":{"kind":"order","reference":"selection","recipientId":"recipient"}
    }';
    INSERT INTO access_purchases VALUES ('${reference}','recipient','harbour',1000);
  `,
  );
  const report = await inspectDeployment({
    ...target,
    build: release({ forms }),
    reference: "pk_4cd92f81f3a744a0",
    send: d1(db),
  });
  assert.ok("purchase" in report);
  assert.deepEqual(report.purchase, {
    payment: "covered",
    grant: "inactive",
    recipientAccess: "granted",
    listenerAccess: "granted",
    reportedVisit: "granted",
    accountAtReport: "recipient",
  });
});

await test("an unrelated recording cannot link a report to a different purchase", async () => {
  using db = new DatabaseSync(":memory:");
  db.exec(
    purchases +
      access +
      `
    UPDATE payments_checkouts SET status='paid', terms='{
      "amount":1200,"fulfilment":{"kind":"pass","resources":["marsh","hills"],"customerId":"recipient"}
    }';
  `,
  );
  const report = await inspectDeployment({
    ...target,
    build: release({ forms }),
    reference: "pk_4cd92f81f3a744a0",
    send: d1(db),
  });
  assert.ok("purchase" in report);
  assert.deepEqual(report.purchase, {
    payment: "unknown",
    grant: "unknown",
    recipientAccess: "unknown",
    listenerAccess: "granted",
    reportedVisit: "granted",
    accountAtReport: "unknown",
  });
});

await test("absent modules and unknown receipts remain distinguishable from empty queues", async () => {
  using db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE forms_submissions(receipt TEXT PRIMARY KEY)");
  const options = { ...target, build: release({ forms }), send: d1(db) };
  assert.deepEqual(await inspectDeployment({ ...options, reference }), {
    submissions: 0,
    pendingEmails: null,
    failedEmails: null,
    pendingWebhooks: null,
    failedWebhooks: null,
    dueSchedules: null,
    staleUploads: null,
    receipt: { submission: "unknown", delivery: "unknown", webhook: "unknown" },
  });
  assert.equal((await inspectDeployment(options)).receipt, null);
});

await test("disabling both channels preserves their independent delivery histories", async () => {
  using db = new DatabaseSync(":memory:");
  db.exec(
    submissions + deliveries + webhooks + "UPDATE forms_webhook_deliveries SET status='sent'",
  );
  const report = await inspectDeployment({
    ...target,
    build: release({ forms }),
    reference,
    send: d1(db),
  });
  assert.deepEqual(report.receipt, { submission: "accepted", delivery: "failed", webhook: "sent" });
  assert.equal(report.failedEmails, 1);
  assert.equal(report.failedWebhooks, 0);
  assert.equal(report.pendingWebhooks, 0);
});

await test("a media-only release reports only uploads eligible for cleanup", async () => {
  using db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE media_assets(status TEXT, created_at INTEGER);
    INSERT INTO media_assets VALUES
      ('staging', unixepoch('now', '-23 hours')*1000),
      ('staging', unixepoch('now', '-25 hours')*1000),
      ('ready', unixepoch('now', '-25 hours')*1000);
  `);
  const build = release({ media: { id: "media" } });
  assert.deepEqual(await inspectDeployment({ ...target, build, send: d1(db) }), {
    submissions: null,
    pendingEmails: null,
    failedEmails: null,
    pendingWebhooks: null,
    failedWebhooks: null,
    dueSchedules: null,
    staleUploads: 1,
    receipt: null,
  });
});

await test("invalid references and target IDs cannot change the diagnostic query or endpoint", async () => {
  using db = new DatabaseSync(":memory:");
  const options = { ...target, build: release({ forms }), send: d1(db) };
  await assert.rejects(
    inspectDeployment({ ...options, reference: "' OR 1=1 --" }),
    /valid form receipt/,
  );
  await assert.rejects(
    inspectDeployment({ ...options, databaseId: "../other" }),
    /Invalid D1 database ID/,
  );
});

await test("provider failures and unrecognized delivery states cannot disclose private details", async () => {
  const options = { ...target, build: release({ forms }), reference };
  const error = { message: "D1 could not provide deployment diagnostics." };
  for (const history of [
    deliveries + "UPDATE email_deliveries SET status='private error'",
    webhooks + "UPDATE forms_webhook_deliveries SET status='private response'",
  ]) {
    using db = new DatabaseSync(":memory:");
    db.exec(submissions + history);
    await assert.rejects(inspectDeployment({ ...options, send: d1(db) }), error);
  }
  await assert.rejects(
    inspectDeployment({
      ...options,
      send: async () => Response.json({ success: false, errors: [{ message: "private error" }] }),
    }),
    error,
  );
});
