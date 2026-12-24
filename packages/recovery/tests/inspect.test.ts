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
const media = { id: "media", runtime: "@pakshi/media-runtime", options: {} } as const;
const content = { id: "content", runtime: "@pakshi/content-runtime", options: {} } as const;
const forms = {
  id: "forms",
  runtime: "@pakshi/forms-runtime",
  options: { definitions: { walk: { controls: ["text"], required: {}, initialQuestions: [] } } },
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
  CREATE TABLE forms_submissions(receipt TEXT PRIMARY KEY, guest_id TEXT, answers TEXT);
  INSERT INTO forms_submissions VALUES ('${reference}', 'guest-secret', 'private answer'), ('other','guest','private');
`;
const deliveries = `
  CREATE TABLE forms_deliveries(receipt TEXT, channel TEXT, status TEXT, error TEXT);
  INSERT INTO forms_deliveries VALUES
    ('${reference}', 'notification', 'failed', 'sensitive error'),
    ('other', 'notification', 'sent', NULL),
    ('processing', 'notification', 'pending', NULL),
    ('other', 'webhook', 'pending', NULL);
`;
const purchases = `
  CREATE TABLE payments_checkouts(checkout_id TEXT PRIMARY KEY, status TEXT, buyer TEXT, terms TEXT);
  INSERT INTO payments_checkouts VALUES ('${reference}', 'pending', 'user:private', '{
    "quote":{"amount":800,"recipientId":"recipient",
      "lines":[{"fulfilment":{"kind":"access","resource":"harbour"}}]}
  }');
`;
const access = `
  CREATE TABLE customers_records(id TEXT PRIMARY KEY, user_id TEXT UNIQUE);
  CREATE TABLE access_reports(reference TEXT PRIMARY KEY, user_id TEXT, resource TEXT, checkout_id TEXT, granted INTEGER, expires_at INTEGER);
  CREATE TABLE access_purchases(checkout_id TEXT, customer_id TEXT, resource TEXT, refunded_at INTEGER);
  CREATE TABLE access_memberships(checkout_id TEXT, customer_id TEXT, resource TEXT, starts_at INTEGER, ends_at INTEGER, revoked_at INTEGER);
  INSERT INTO customers_records VALUES ('recipient','private');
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

await test("inspection counts what waits and what failed, and explains one receipt", async () => {
  using db = new DatabaseSync(":memory:");
  db.exec(
    submissions +
      deliveries +
      `
    CREATE TABLE content_schedules(due_at INTEGER);
    INSERT INTO content_schedules VALUES(1000), (2000), (9999999999999);
    CREATE TABLE media_assets(status TEXT, created_at INTEGER);
    INSERT INTO media_assets VALUES
      ('staging', 0), ('discarding', 1000), ('ready', 1000), ('staging', unixepoch()*1000);
  `,
  );
  const build = release({
    modules: [forms, media, content],
  });
  assert.deepEqual(await inspectDeployment({ ...target, build, reference, send: d1(db) }), {
    submissions: 2,
    pendingEmails: 1,
    failedEmails: 1,
    pendingWebhooks: 1,
    failedWebhooks: 0,
    dueSchedules: 2,
    staleUploads: 2,
    receipt: { submission: "accepted", delivery: "failed", webhook: "unknown" },
  });
});

await test("a checkout can be pending while the listener can play the walk through a pass", async () => {
  using db = new DatabaseSync(":memory:");
  db.exec(purchases + access);
  const report = await inspectDeployment({
    ...target,
    build: release({ modules: [forms] }),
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
