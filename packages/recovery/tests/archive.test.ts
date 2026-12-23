import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  readdirSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import {
  cloudflareSource,
  createBackup,
  restoreBackup,
  type BackupSource,
} from "@repo/recovery-kit";
import { decodeBuild, encodeBuild, sealBuild } from "@repo/release-format";
import { z } from "zod";

const identity = {
  host: "managed",
  project: "walks",
  environment: "production",
  databaseId: "walks-db",
  runtimeVersion: "runtime-2",
  deployment: 5,
} as const;
const file = (path: string) => ({ path, bytes: Buffer.from('throw new Error("Site executed")') });
const forms = {
  id: "forms",
  definitions: { walk: { controls: ["text"], required: {}, initialQuestions: [] } },
} as const;
const build = sealBuild({
  config: {
    auth: { id: "auth" },
    data: {
      id: "data",
      collections: {
        bookings: {
          label: "Bookings",
          fields: { partySize: { type: "integer", key: "places" }, requestedDates: "dates" },
          managed: { date: { type: "date", key: "confirmedDate" } },
        },
      },
    },
    media: { id: "media" },
    forms: { ...forms, notify: "events@example.com" },
  },
  mainModule: "site.js",
  modules: [file("site.js")],
  assets: [],
  source: ["AGENTS.md", "pnpm-lock.yaml", "package.json", "pakshi.config.ts", "src/index.ts"].map(
    file,
  ),
});
const active = "790e11fd-b452-4a4a-9078-cdf06c549f17";
const archived = "ebe8f937-f750-49ee-8839-f905af928bd5";
const previousForms = `CREATE TABLE forms_revisions(form TEXT,revision INTEGER,questions TEXT,PRIMARY KEY(form,revision)) STRICT;
INSERT INTO "forms_revisions" ("form","revision","questions") VALUES('walk',1,'[]');
CREATE TABLE forms_drafts(form TEXT PRIMARY KEY,version INTEGER,questions TEXT) STRICT;
INSERT INTO forms_drafts VALUES('walk',3,'[{"label":"It''s 5; \u00e9t\u00e9"}]');
CREATE TABLE forms_submissions(receipt TEXT PRIMARY KEY,form TEXT,revision INTEGER,idempotency_key TEXT,
  owner TEXT,answers TEXT,submitted_at INTEGER, FOREIGN KEY(form,revision) REFERENCES forms_revisions(form,revision)) STRICT;
INSERT INTO forms_submissions VALUES('r','walk',1,'k','guest-digest',replace('very;\\nnice','\\n',char(10)),1780000000000);
CREATE INDEX forms_recent ON forms_submissions(submitted_at DESC,receipt DESC);
CREATE TABLE forms_inbox(receipt TEXT PRIMARY KEY REFERENCES forms_submissions(receipt),read INTEGER,archived INTEGER) STRICT;
INSERT INTO forms_inbox VALUES('r',0,0);`;
const retention = `CREATE TABLE forms_retention(form TEXT PRIMARY KEY, days INTEGER NOT NULL CHECK(days IN (30,90,365))) STRICT;
CREATE TABLE forms_tombstones(form TEXT NOT NULL,key_hash TEXT NOT NULL,receipt TEXT PRIMARY KEY,
  owner TEXT NOT NULL,answers_mac TEXT NOT NULL,submitted_at INTEGER NOT NULL,UNIQUE(form,key_hash)) STRICT;`;
const collectionFields = `CREATE TABLE collection_fields(
  source TEXT NOT NULL,name TEXT NOT NULL,definition TEXT NOT NULL,required INTEGER NOT NULL,
  PRIMARY KEY(source,name)) STRICT;`;
const dump = `PRAGMA defer_foreign_keys=TRUE;
${collectionFields}
INSERT INTO collection_fields VALUES('records_626f6f6b696e6773','places','integer',1);
INSERT INTO collection_fields VALUES('records_626f6f6b696e6773','requestedDates','dates',1);
INSERT INTO collection_fields VALUES('records_626f6f6b696e6773','confirmedDate','date',0);
INSERT INTO collection_fields VALUES('records_626f6f6b696e6773','estimate','integer',0);
CREATE TABLE site_user (id TEXT PRIMARY KEY,email TEXT NOT NULL) STRICT;
INSERT INTO site_user VALUES ('visitor','camille@example.com');
CREATE TABLE site_factor (userId TEXT PRIMARY KEY REFERENCES site_user(id) ON DELETE CASCADE,state TEXT NOT NULL) STRICT;
INSERT INTO site_factor VALUES('visitor','encrypted-state');
CREATE TABLE records_626f6f6b696e6773(
  id TEXT PRIMARY KEY,owner TEXT NOT NULL,idempotency_key TEXT NOT NULL,version TEXT NOT NULL,created_at INTEGER NOT NULL,
  field_706c61636573 INTEGER NOT NULL,field_7265717565737465644461746573 TEXT NOT NULL,
  field_636f6e6669726d656444617465 TEXT,field_657374696d617465 INTEGER,UNIQUE(owner,idempotency_key)) STRICT;
INSERT INTO records_626f6f6b696e6773 VALUES('walk-1','visitor','booking','v1',123,3,'["2027-01-03"]','2027-01-03',95);
${previousForms}
${retention}
INSERT INTO forms_retention VALUES('walk',90);
INSERT INTO forms_tombstones VALUES('walk','key-hash','erased','owner-digest','answers-mac',1770000000000);
CREATE TABLE email_deliveries(delivery_id TEXT PRIMARY KEY,receipt TEXT,form TEXT,destination TEXT,
  status TEXT,attempts INTEGER,previous_attempts INTEGER,due_at INTEGER,lease TEXT,error TEXT) STRICT;
INSERT INTO email_deliveries VALUES('delivery','r','walk','events@example.com','pending',1,0,12,'active-lease',NULL);
CREATE TABLE media_assets(id TEXT PRIMARY KEY,status TEXT,name TEXT,type TEXT,width INTEGER,height INTEGER,bytes INTEGER,
  variants TEXT,small_bytes INTEGER,created_at INTEGER,folder TEXT,alt TEXT,archived INTEGER,version TEXT) STRICT;
INSERT INTO media_assets VALUES('${active}','ready','a.png','image/png',200,100,5,
  '[{"size":"small","type":"image/png","width":100,"height":50}]',2,3,'','',0,'v');
INSERT INTO media_assets VALUES('${archived}','ready','b.png','image/png',200,100,5,
  '[{"size":"small","type":"image/png","width":100,"height":50},{"size":"large","type":"image/png","width":200,"height":100}]',2,2,'','',1,'v');
INSERT INTO media_assets VALUES('staged','staging','c.png','image/png',200,100,5,'[]',2,1,'','',0,'v');
CREATE TABLE content_media(asset TEXT,id TEXT,locale TEXT,PRIMARY KEY(id,locale,asset)) STRICT;
INSERT INTO content_media VALUES('${active}','walk','en');
`;

function stream(value: string) {
  const data = Buffer.from(value);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < data.length; i += 17) controller.enqueue(data.subarray(i, i + 17));
      controller.close();
    },
  });
}

function backup(directory: string, sql = dump, missing?: string) {
  const source: BackupSource = {
    async exportDatabase(tables) {
      assert.deepEqual(
        new Set(tables),
        new Set([
          "site_user",
          "site_factor",
          "records_626f6f6b696e6773",
          "collection_fields",
          "forms_revisions",
          "forms_drafts",
          "forms_submissions",
          "forms_inbox",
          "forms_retention",
          "forms_tombstones",
          "email_deliveries",
          "media_assets",
          "content_media",
        ]),
      );
      return { bookmark: "d1-checkpoint", sql: stream(sql) };
    },
    async readObject(key) {
      if (key === missing) throw new Error("Missing R2 object");
      return stream(key.endsWith("/original") ? "photo" : key.endsWith("/small") ? "sm" : "big");
    },
  };
  return createBackup({ directory, identity, build, source });
}

await test("rehearsal preserves the build, submission, draft, ready media and inert notification history", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "rehearsal-"));
  const archive = join(temp.path, "archive");
  const directory = join(temp.path, "inspection");
  const report = await backup(archive);
  assert.partialDeepStrictEqual(JSON.parse(readFileSync(join(archive, "manifest.json"), "utf8")), {
    format: 4,
  });
  assert.equal(report.bookmark, "d1-checkpoint");
  assert.deepEqual(report.identity, identity);
  assert.equal(report.objects, 5);
  assert.equal(report.bytes, 17);
  assert.equal(report.counts.media_assets, 2);
  assert.equal(report.counts.forms_retention, 1);
  assert.equal(report.counts.forms_tombstones, 1);
  assert.equal(report.counts.records_626f6f6b696e6773, 1);
  assert.equal(report.counts.collection_fields, 4);
  assert.deepEqual(await restoreBackup({ archive, directory }), report);
  const restored = decodeBuild(readFileSync(join(directory, "build.pakshi")));
  assert.equal(restored.id, build.id);
  const bookings = restored.config.data?.collections.bookings;
  assert.deepEqual(bookings?.fields.partySize, { type: "integer", key: "places" });
  assert.deepEqual(bookings?.managed.date, { type: "date", key: "confirmedDate" });
  assert.equal(readFileSync(join(directory, "media", active, "original"), "utf8"), "photo");
  assert.equal(readFileSync(join(directory, "media", archived, "large"), "utf8"), "big");
  const file = join(directory, "database.sqlite");
  assert.equal(statSync(archive).mode & 0o777, 0o700);
  assert.equal(statSync(file).mode & 0o777, 0o400);
  using db = new DatabaseSync(file, { readOnly: true });
  const booking = db
    .prepare(`SELECT field_706c61636573 AS places, field_636f6e6669726d656444617465 AS confirmedDate, field_657374696d617465 AS estimate
    FROM records_626f6f6b696e6773 WHERE owner='visitor'`)
    .get();
  assert.deepEqual({ ...booking }, { places: 3, confirmedDate: "2027-01-03", estimate: 95 });
  assert.equal(
    db.prepare("SELECT definition FROM collection_fields WHERE name='estimate'").get()?.definition,
    "integer",
  );
  assert.equal(db.prepare("SELECT days FROM forms_retention WHERE form='walk'").get()?.days, 90);
  assert.deepEqual(
    { ...db.prepare("SELECT * FROM forms_tombstones WHERE receipt='erased'").get() },
    {
      form: "walk",
      key_hash: "key-hash",
      receipt: "erased",
      owner: "owner-digest",
      answers_mac: "answers-mac",
      submitted_at: 1770000000000,
    },
  );
  assert.equal(db.prepare("SELECT answers FROM forms_submissions").get()?.answers, "very;\nnice");
  assert.equal(
    db.prepare("SELECT questions FROM forms_drafts").get()?.questions,
    '[{"label":"It\'s 5; été"}]',
  );
  assert.equal(
    db.prepare("SELECT email FROM site_user WHERE id='visitor'").get()?.email,
    "camille@example.com",
  );
  assert.equal(
    db.prepare("SELECT state FROM site_factor WHERE userId='visitor'").get()?.state,
    "encrypted-state",
  );
  assert.equal(db.prepare("SELECT lease FROM evidence_email_deliveries").get()?.lease, null);
  assert.equal(db.prepare("SELECT status FROM evidence_email_deliveries").get()?.status, "pending");
  assert.equal(
    db
      .prepare(
        "SELECT 1 FROM sqlite_schema WHERE name IN ('email_deliveries','guests','staff_sessions','site_session','site_verification','test_auth_messages','site_account','site_factor_session','site_enrollment')",
      )
      .get(),
    undefined,
  );
});

const formsOnly = sealBuild({ ...build, config: { forms } });

function databaseSource(db: DatabaseSync | undefined, exported: string) {
  const target = { accountId: "account", databaseId: identity.databaseId, token: "operator" };
  return cloudflareSource(target, async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/query")) {
      if (!db) return Response.json({ success: false });
      const { sql, params } = z
        .object({ sql: z.string(), params: z.array(z.string()) })
        .parse(await request.json());
      const results = db.prepare(sql).all(...params);
      return Response.json({ success: true, result: [{ success: true, results }] });
    }
    if (request.url.endsWith("/export")) {
      return Response.json({
        success: true,
        result: {
          status: "complete",
          at_bookmark: "snapshot",
          result: { signed_url: "https://backup.example.org/export.sql" },
        },
      });
    }
    return new Response(exported);
  });
}

await test("a rollback keeps customer records and distinguishes empty modules from absent ones", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "customers-"));
  using db = new DatabaseSync(":memory:");
  const archive = join(temp.path, "archive");
  const directory = join(temp.path, "inspection");
  const exported =
    previousForms +
    retention +
    `
    CREATE TABLE customers(id TEXT PRIMARY KEY, user_id TEXT UNIQUE) STRICT;
    INSERT INTO customers VALUES('listener', 'visitor');
    CREATE TABLE subscription_agreements(agreement_id TEXT PRIMARY KEY, customer_id TEXT NOT NULL,
      plan TEXT NOT NULL, non_renewing_at INTEGER, cancelled_at INTEGER) STRICT;
    CREATE TABLE subscription_periods(checkout_id TEXT PRIMARY KEY,
      agreement_id TEXT NOT NULL REFERENCES subscription_agreements(agreement_id),
      starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL CHECK(ends_at > starts_at), refunded_at INTEGER) STRICT;`;
  db.exec(exported);
  const report = await createBackup({
    directory: archive,
    identity,
    build: formsOnly,
    source: databaseSource(db, exported),
  });
  assert.partialDeepStrictEqual(JSON.parse(readFileSync(join(archive, "manifest.json"), "utf8")), {
    format: 5,
  });
  assert.equal(report.counts.customers, 1);
  assert.equal(report.counts.subscription_periods, 0);
  assert.equal(report.counts.payments_checkouts, undefined);
  assert.equal(report.counts.evidence_payments_paid_events, undefined);
  assert.deepEqual(await restoreBackup({ archive, directory }), report);
});

await test("a missing gift ledger prevents publication of a partial store backup", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "partial-store-"));
  using db = new DatabaseSync(":memory:");
  const exported =
    previousForms +
    retention +
    `
    CREATE TABLE commerce_gift_cards(id TEXT PRIMARY KEY, code_hash TEXT UNIQUE NOT NULL,
      currency TEXT NOT NULL, balance INTEGER NOT NULL, held INTEGER NOT NULL,
      active INTEGER NOT NULL, expires_at INTEGER, revision TEXT NOT NULL) STRICT;`;
  db.exec(exported);
  await assert.rejects(
    createBackup({
      directory: join(temp.path, "archive"),
      identity,
      build: formsOnly,
      source: databaseSource(db, exported),
    }),
    /incomplete/,
  );
  assert.deepEqual(readdirSync(temp.path), []);
});

await test("a live Runtime with the previous Forms schema still produces a restorable format 2 backup", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "legacy-forms-"));
  using db = new DatabaseSync(":memory:");
  db.exec(previousForms);
  const archive = join(temp.path, "archive");
  const source = databaseSource(db, previousForms);
  const report = await createBackup({ directory: archive, identity, build: formsOnly, source });
  assert.partialDeepStrictEqual(JSON.parse(readFileSync(join(archive, "manifest.json"), "utf8")), {
    format: 2,
  });
  assert.equal(report.counts.forms_submissions, 1);
  assert.deepEqual(
    await restoreBackup({ archive, directory: join(temp.path, "inspection") }),
    report,
  );
});

await test("a failed schema query cannot downgrade a Forms backup", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "failed-forms-"));
  const source = databaseSource(undefined, previousForms);
  const directory = join(temp.path, "archive");
  await assert.rejects(
    createBackup({ directory, identity, build: formsOnly, source }),
    /deployment diagnostics/,
  );
  assert.deepEqual(readdirSync(temp.path), []);
});

await test("a Forms-only archive preserves migration checksums and rejects an omitted journal", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "forms-history-"));
  using installed = new DatabaseSync(":memory:");
  const journal = `CREATE TABLE module_migrations (
    owner TEXT NOT NULL, id INTEGER NOT NULL, checksum TEXT NOT NULL, PRIMARY KEY(owner,id)
  ) STRICT;
  INSERT INTO module_migrations VALUES ('forms',1,'${"a".repeat(64)}');`;
  const sql = previousForms + retention;
  installed.exec(sql + journal);
  const archive = join(temp.path, "archive");
  const directory = join(temp.path, "inspection");
  const exportForms = (dump: string) =>
    createBackup({
      directory: archive,
      identity,
      build: formsOnly,
      source: databaseSource(installed, dump),
    });
  await assert.rejects(exportForms(sql), /incomplete/);
  const report = await exportForms(sql + journal);
  assert.equal(report.counts.module_migrations, 1);
  assert.deepEqual(await restoreBackup({ archive, directory }), report);
  using copy = new DatabaseSync(join(directory, "database.sqlite"), { readOnly: true });
  assert.equal(
    copy.prepare("SELECT checksum FROM module_migrations WHERE owner='forms' AND id=1").get()
      ?.checksum,
    "a".repeat(64),
  );
});

await test("an incomplete Forms schema or export cannot pass as a legacy backup", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "partial-forms-"));
  using db = new DatabaseSync(":memory:");
  const source = databaseSource(db, previousForms);
  const backup = () =>
    createBackup({ directory: join(temp.path, "archive"), identity, build: formsOnly, source });
  await assert.rejects(backup(), /incomplete Forms schema/);
  db.exec(previousForms + retention);
  await assert.rejects(backup(), /incomplete/);
  db.exec("DROP TABLE forms_tombstones");
  await assert.rejects(backup(), /incomplete Forms schema/);
  assert.deepEqual(readdirSync(temp.path), []);
});

const webhookBuild = sealBuild({
  ...build,
  config: { forms: { ...forms, webhook: "registrations" } },
});
const webhookHistory = `CREATE TABLE forms_webhook_deliveries(
  delivery_id TEXT PRIMARY KEY,receipt TEXT NOT NULL UNIQUE,form TEXT NOT NULL,destination TEXT NOT NULL,
  status TEXT NOT NULL,attempts INTEGER,previous_attempts INTEGER,due_at INTEGER,lease TEXT,error TEXT
) STRICT;
INSERT INTO forms_webhook_deliveries VALUES('hook-1','r','walk','registrations','pending',2,1,12,'active-lease',NULL);`;

await test("webhook history survives recovery without an active queue or lease", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "webhook-"));
  using db = new DatabaseSync(":memory:");
  const exported = previousForms + retention + webhookHistory;
  db.exec(exported);
  const archive = join(temp.path, "archive");
  const directory = join(temp.path, "inspection");
  const report = await createBackup({
    directory: archive,
    identity,
    build: webhookBuild,
    source: databaseSource(db, exported),
  });
  assert.equal(report.counts.evidence_forms_webhook_deliveries, 1);
  assert.deepEqual(await restoreBackup({ archive, directory }), report);
  using copy = new DatabaseSync(join(directory, "database.sqlite"), { readOnly: true });
  assert.equal(
    copy.prepare("SELECT 1 FROM sqlite_schema WHERE name='forms_webhook_deliveries'").get(),
    undefined,
  );
  const delivery = copy
    .prepare(`SELECT delivery_id, destination, status, attempts, previous_attempts, lease
    FROM evidence_forms_webhook_deliveries WHERE receipt='r'`)
    .get();
  assert.deepEqual(
    { ...delivery },
    {
      delivery_id: "hook-1",
      destination: "registrations",
      status: "pending",
      attempts: 2,
      previous_attempts: 1,
      lease: null,
    },
  );
});

await test("a webhook release requires both retention and delivery history", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "incomplete-webhook-"));
  using db = new DatabaseSync(":memory:");
  db.exec(previousForms + webhookHistory);
  const backup = (exported: string) =>
    createBackup({
      directory: join(temp.path, "archive"),
      identity,
      build: webhookBuild,
      source: databaseSource(db, exported),
    });
  await assert.rejects(backup(previousForms + webhookHistory), /retention schema/);
  db.exec(retention);
  await assert.rejects(backup(previousForms + retention), /incomplete/);
  assert.deepEqual(readdirSync(temp.path), []);
});

await test("only a pre-MFA archive can restore users without a factor table", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "legacy-auth-"));
  const archive = join(temp.path, "archive");
  mkdirSync(archive);
  const release = sealBuild({ ...build, config: { auth: { id: "auth" } } });
  writeFileSync(join(archive, "build.pakshi"), encodeBuild(release));
  {
    using db = new DatabaseSync(join(archive, "database.sqlite"));
    db.exec(
      "CREATE TABLE site_user(id TEXT PRIMARY KEY) STRICT; INSERT INTO site_user VALUES ('visitor')",
    );
  }
  const digest = (file: string) =>
    createHash("sha256")
      .update(readFileSync(join(archive, file)))
      .digest("hex");
  function writeManifest(format: number) {
    writeFileSync(
      join(archive, "manifest.json"),
      JSON.stringify({
        format,
        identity,
        buildId: release.id,
        bookmark: "checkpoint",
        createdAt: "2026-12-23T00:00:00.000Z",
        counts: { site_user: 1 },
        objects: 0,
        bytes: 0,
        checksums: {
          "build.pakshi": digest("build.pakshi"),
          "database.sqlite": digest("database.sqlite"),
        },
      }),
    );
    writeFileSync(join(archive, "manifest.sha256"), digest("manifest.json"));
  }
  writeManifest(1);
  const restored = await restoreBackup({ archive, directory: join(temp.path, "inspection") });
  assert.deepEqual(restored.counts, { site_user: 1 });
  writeManifest(2);
  await assert.rejects(
    restoreBackup({ archive, directory: join(temp.path, "incomplete") }),
    /incomplete/,
  );
});

await test("a failed R2 read of archived media leaves no partial backup", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "incomplete-"));
  await assert.rejects(
    backup(join(temp.path, "archive"), dump, `media/${archived}/large`),
    /Missing R2/,
  );
  assert.deepEqual(readdirSync(temp.path), []);
});

await test("the export cannot attach databases, inject triggers or include credentials", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "restricted-"));
  for (const extra of [
    `ATTACH DATABASE '${join(temp.path, "outside.db")}' AS other;`,
    "CREATE TABLE guests(id TEXT PRIMARY KEY);",
    "CREATE TABLE records_6162(id TEXT PRIMARY KEY);",
    "CREATE TRIGGER erase AFTER INSERT ON forms_inbox BEGIN DELETE FROM forms_submissions; END;",
  ]) {
    await assert.rejects(backup(join(temp.path, "archive"), dump + extra), /unsupported SQL/);
    assert.deepEqual(readdirSync(temp.path), []);
  }
});

await test("a missing application table or broken reference prevents publication", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "broken-"));
  const archive = join(temp.path, "archive");
  await assert.rejects(backup(archive, dump.replace(/^.*site_factor.*$/gmu, "")), /incomplete/);
  await assert.rejects(backup(archive, dump.split("CREATE TABLE content_media")[0]), /incomplete/);
  await assert.rejects(backup(archive, dump.replace("('r',0,0)", "('missing',0,0)")), /incomplete/);
  assert.deepEqual(readdirSync(temp.path), []);
});

await test("the rehearsal refuses existing destinations, symlinks and changed object bytes", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "damaged-"));
  const archive = join(temp.path, "archive");
  const directory = join(temp.path, "inspection");
  await backup(archive);
  mkdirSync(directory);
  await assert.rejects(restoreBackup({ archive, directory }), /new directory/);
  const fresh = join(temp.path, "other");
  const object = join(archive, "media", archived, "original");
  unlinkSync(object);
  symlinkSync(join(archive, "media", active, "original"), object);
  await assert.rejects(restoreBackup({ archive, directory: fresh }), /ordinary archive file/);
  unlinkSync(object);
  writeFileSync(object, "other");
  await assert.rejects(restoreBackup({ archive, directory: fresh }), /object checksums/);
  assert.equal(existsSync(fresh), false);
});

await test("manifest corruption invalidates the environment identity", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "manifest-"));
  const archive = join(temp.path, "archive");
  const directory = join(temp.path, "inspection");
  await backup(archive);
  const path = join(archive, "manifest.json");
  chmodSync(path, 0o600);
  writeFileSync(path, readFileSync(path, "utf8").replace("walks-db", "other-db"));
  await assert.rejects(restoreBackup({ archive, directory }), /manifest checksum/);
  assert.equal(existsSync(directory), false);
});

await test("recovery cannot write inside the archive through another path", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "nested-"));
  const archive = join(temp.path, "archive");
  await backup(archive);
  const alias = join(temp.path, "alias");
  symlinkSync(archive, alias);
  await assert.rejects(
    restoreBackup({ archive, directory: join(alias, "nested", "copy") }),
    /outside the archive/,
  );
  assert.equal(existsSync(join(archive, "nested")), false);
});

const contentRelease = sealBuild({
  ...build,
  config: {
    content: {
      id: "content",
      locales: ["en", "fr"],
      defaultLocale: "en",
      collections: {
        walks: { publishing: true, fields: { title: { type: "text", localized: true } } },
      },
    },
  },
});
const previousContent = `CREATE TABLE content_environment(singleton INTEGER PRIMARY KEY,id TEXT) STRICT;
    INSERT INTO content_environment VALUES(1, 'environment');
    CREATE TABLE content_entries(id TEXT PRIMARY KEY,collection TEXT,shared TEXT,version TEXT,updated_at INTEGER) STRICT;
    INSERT INTO content_entries VALUES('1','walks','{}','v1',123);
    CREATE TABLE content_translations(id TEXT,locale TEXT,data TEXT,PRIMARY KEY(id,locale)) STRICT;
    INSERT INTO content_translations VALUES('1','fr','{"title":"Plage"}');
    CREATE TABLE content_revisions(revision TEXT PRIMARY KEY,id TEXT,locale TEXT,action TEXT,actor TEXT,data TEXT,created_at INTEGER) STRICT;
    INSERT INTO content_revisions VALUES('v1','1','fr','publish','editor','{"title":"Plage"}',67);
    CREATE TABLE content_schedule(id TEXT,locale TEXT,revision TEXT,due INTEGER,PRIMARY KEY(id,locale)) STRICT;
    INSERT INTO content_schedule VALUES('1','fr','v1',200);
    CREATE TABLE content_links(collection TEXT,id TEXT,locale TEXT,field TEXT,position INTEGER,target TEXT) STRICT;
    CREATE TABLE content_live_77616c6b73(id TEXT,locale TEXT,revision TEXT,data TEXT,withdrawn INTEGER,f_7469746c65 TEXT) STRICT;
    INSERT INTO content_live_77616c6b73 VALUES('1','fr','v1','{"title":"Plage"}',0,'Plage');`;
const contentMetadata = `${collectionFields}
    INSERT INTO collection_fields VALUES('content_live_77616c6b73','title','{"required":false,"localized":true,"unique":false,"type":"text"}',0);`;

await test("an installation without field definitions still produces a restorable format 3 archive", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "legacy-content-"));
  using installed = new DatabaseSync(":memory:");
  installed.exec(previousContent);
  const previous = join(temp.path, "previous");
  const legacy = await createBackup({
    directory: previous,
    identity,
    build: contentRelease,
    source: databaseSource(installed, previousContent),
  });
  assert.partialDeepStrictEqual(JSON.parse(readFileSync(join(previous, "manifest.json"), "utf8")), {
    format: 3,
  });
  assert.deepEqual(
    await restoreBackup({ archive: previous, directory: join(temp.path, "legacy") }),
    legacy,
  );
});

await test("an export cannot omit installed collection metadata", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "partial-content-"));
  using installed = new DatabaseSync(":memory:");
  installed.exec(previousContent + contentMetadata);
  await assert.rejects(
    createBackup({
      directory: join(temp.path, "archive"),
      identity,
      build: contentRelease,
      source: databaseSource(installed, previousContent),
    }),
    /incomplete/,
  );
});

await test("a Content archive retains the pinned transformation and its draft checkpoint", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "content-backfill-"));
  using installed = new DatabaseSync(":memory:");
  const sql =
    previousContent +
    contentMetadata +
    `
    CREATE TABLE migration_backfills (
      id TEXT PRIMARY KEY, revision TEXT NOT NULL, definition TEXT NOT NULL, cursor TEXT NOT NULL
    ) STRICT;
    INSERT INTO migration_backfills VALUES
      ('walk-leaders','december','["walks","guide","leader","leaders","name","en"]','1');`;
  installed.exec(sql);
  const archive = join(temp.path, "archive");
  const directory = join(temp.path, "inspection");
  const report = await createBackup({
    directory: archive,
    identity,
    build: contentRelease,
    source: databaseSource(installed, sql),
  });
  assert.equal(report.counts.migration_backfills, 1);
  assert.deepEqual(await restoreBackup({ archive, directory }), report);
  using copy = new DatabaseSync(join(directory, "database.sqlite"), { readOnly: true });
  const job = copy.prepare("SELECT * FROM migration_backfills WHERE id='walk-leaders'").get();
  assert.deepEqual(
    { ...job },
    {
      id: "walk-leaders",
      revision: "december",
      definition: '["walks","guide","leader","leaders","name","en"]',
      cursor: "1",
    },
  );
});

await test("a restored release binds renamed Content fields to the saved projections and leaves schedules inert", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "content-"));
  const archive = join(temp.path, "archive");
  const directory = join(temp.path, "inspection");
  const source: BackupSource = {
    databaseId: identity.databaseId,
    async exportDatabase(tables) {
      assert.ok(tables.includes("collection_fields"));
      assert.ok(tables.includes("content_live_77616c6b73"));
      assert.ok(!tables.includes("content_previews"));
      return { bookmark: "bookmark", sql: stream(previousContent + contentMetadata) };
    },
    async readObject() {
      throw new Error("No media configured");
    },
  };
  await assert.rejects(
    createBackup({
      directory: archive,
      identity,
      build: contentRelease,
      source: { ...source, databaseId: "other" },
    }),
    /database differ/,
  );
  const { content } = contentRelease.config;
  assert.ok(content);
  const selected = sealBuild({
    ...contentRelease,
    config: {
      content: {
        ...content,
        collections: {
          walks: {
            publishing: true,
            fields: { headline: { type: "text", key: "title", localized: true } },
          },
        },
      },
    },
  });
  await createBackup({ directory: archive, identity, build: selected, source });
  await restoreBackup({ archive, directory });
  const restored = decodeBuild(readFileSync(join(directory, "build.pakshi")));
  assert.equal(restored.config.content?.collections.walks?.fields.headline?.key, "title");
  using db = new DatabaseSync(join(directory, "database.sqlite"), { readOnly: true });
  assert.equal(
    db.prepare("SELECT f_7469746c65 FROM content_live_77616c6b73 WHERE locale='fr'").get()
      ?.f_7469746c65,
    "Plage",
  );
  assert.equal(db.prepare("SELECT revision FROM evidence_content_schedule").get()?.revision, "v1");
  assert.equal(
    db.prepare("SELECT 1 FROM sqlite_schema WHERE name='content_schedule'").get(),
    undefined,
  );
});

await test("a truncated D1 stream or invalid media identity leaves nothing to restore", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "truncated-"));
  const directory = join(temp.path, "archive");
  await assert.rejects(backup(directory, dump.trimEnd().slice(0, -1)), /unsupported SQL/);
  await assert.rejects(backup(directory, dump.replaceAll(archived, "../../private")), /UUID/i);
  await assert.rejects(backup(directory, dump.replace("200,100,5", "200,100,8")), /incomplete/);
  assert.deepEqual(readdirSync(temp.path), []);
});

await test("the rehearsal rejects database corruption before opening a copy", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "corrupt-"));
  const archive = join(temp.path, "archive");
  const directory = join(temp.path, "inspection");
  await backup(archive);
  const path = join(archive, "database.sqlite");
  chmodSync(path, 0o600);
  writeFileSync(path, "damaged");
  await assert.rejects(restoreBackup({ archive, directory }), /database checksum/);
  assert.equal(existsSync(directory), false);
});

const claimed = "8846f6d1-e739-4e42-850b-f7f06c4489fc";
const receipt = "a924abd2-983b-4d87-b5be-4494e31ef2da";
const registration = sealBuild({
  ...build,
  config: {
    forms: {
      id: "forms",
      definitions: {
        registration: { controls: ["file"], required: {}, initialQuestions: [] },
      },
    },
  },
});

function registrationBackup(directory: string, bytes: string) {
  const source: BackupSource = {
    async exportDatabase(tables) {
      assert.ok(tables.includes("forms_uploads"));
      const sql = stream(`
        CREATE TABLE forms_revisions(form TEXT,revision INTEGER,questions TEXT,PRIMARY KEY(form,revision)) STRICT;
        INSERT INTO forms_revisions VALUES('registration',1,'[{"id":"document","control":"file","label":"Document","accept":["application/pdf"],"maxBytes":1024}]');
        CREATE TABLE forms_drafts(form TEXT PRIMARY KEY,version INTEGER,questions TEXT) STRICT;
        CREATE TABLE forms_submissions(receipt TEXT PRIMARY KEY,form TEXT,revision INTEGER,owner TEXT,answers TEXT) STRICT;
        INSERT INTO forms_submissions VALUES('${receipt}','registration',1,'owner','{"document":"${claimed}"}');
        CREATE TABLE forms_inbox(receipt TEXT PRIMARY KEY REFERENCES forms_submissions(receipt),read INTEGER,archived INTEGER) STRICT;
        INSERT INTO forms_inbox VALUES('${receipt}',0,0);
        ${retention}
        CREATE TABLE forms_uploads(id TEXT PRIMARY KEY,form TEXT,revision INTEGER,question TEXT,owner TEXT,
          filename TEXT,type TEXT,size INTEGER,expires_at INTEGER,status TEXT,receipt TEXT REFERENCES forms_submissions(receipt),
          UNIQUE(receipt, question),FOREIGN KEY(form, revision) REFERENCES forms_revisions(form, revision),
          CHECK(receipt IS NULL OR status='ready')) STRICT;
        CREATE INDEX forms_pending_uploads ON forms_uploads(expires_at,owner,size) WHERE receipt IS NULL;
        INSERT INTO forms_uploads VALUES('${claimed}','registration',1,'document','owner','proof.pdf','application/pdf',5,1,'ready','${receipt}');
        INSERT INTO forms_uploads VALUES('${active}','registration',1,'document','other','unclaimed.pdf','application/pdf',5,2,'ready',NULL);
        INSERT INTO forms_uploads VALUES('${archived}','registration',1,'document','other','pending.pdf','application/pdf',5,3,'writing',NULL);
      `);
      return { bookmark: "registration-checkpoint", sql };
    },
    async readObject(key) {
      assert.equal(key, `forms/${claimed}`);
      return stream(bytes);
    },
  };
  return createBackup({ directory, identity, build: registration, source });
}

await test("only claimed attachments and their rows survive backup and restore", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "attachments-"));
  const archive = join(temp.path, "archive");
  const directory = join(temp.path, "inspection");
  const report = await registrationBackup(archive, "%PDF-");
  assert.equal(report.counts.forms_uploads, 1);
  assert.equal(report.objects, 1);
  assert.equal(report.bytes, 5);
  assert.deepEqual(await restoreBackup({ archive, directory }), report);
  assert.deepEqual(readdirSync(join(directory, "forms")), [claimed]);
  assert.equal(readFileSync(join(directory, "forms", claimed), "utf8"), "%PDF-");
  using db = new DatabaseSync(join(directory, "database.sqlite"), { readOnly: true });
  assert.equal(
    db.prepare("SELECT receipt FROM forms_uploads WHERE id=?").get(claimed)?.receipt,
    receipt,
  );
});

await test("attachment size mismatches and same-size corruption leave no partial recovery", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "damaged-attachments-"));
  const archive = join(temp.path, "archive");
  const directory = join(temp.path, "inspection");
  await assert.rejects(registrationBackup(archive, "%PDF"), /incomplete/);
  await assert.rejects(registrationBackup(archive, "%PDF-1"), /exceeds/);
  assert.deepEqual(readdirSync(temp.path), []);
  await registrationBackup(archive, "%PDF-");
  const file = join(archive, "forms", claimed);
  chmodSync(file, 0o600);
  writeFileSync(file, "other");
  await assert.rejects(restoreBackup({ archive, directory }), /object checksums/);
  assert.equal(existsSync(directory), false);
});

await test("a backup includes the active module's public data tables only", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "module-backup-"));
  const archive = join(root.path, "archive");
  const directory = join(root.path, "restored");
  const moduleBuild = sealBuild({
    ...build,
    config: {
      extensions: [{ id: "extension", name: "places", version: "1.0.0", options: {} }],
    },
  });
  const table = "ext_706c61636573_seats";
  await createBackup({
    directory: archive,
    build: moduleBuild,
    identity,
    source: {
      async moduleTables() {
        return [table, "ext_6f6c64_orders", "staff_member", "ext_706c61636573_unsafe-name"];
      },
      async exportDatabase(tables) {
        assert.deepEqual(tables, [table]);
        return {
          bookmark: "seats",
          sql: stream(`CREATE TABLE ${table}(
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              reference TEXT NOT NULL CHECK (length(trim(reference))>0 AND lower(reference) LIKE 'booking-%'),
              created_at TEXT DEFAULT (datetime('now')), timestamp TEXT DEFAULT CURRENT_TIMESTAMP
            ) STRICT;
            INSERT INTO ${table} VALUES (17, 'booking-17', '2026-01-01 12:00:00', '2026-01-01 12:00:00');`),
        };
      },
      async readObject() {
        throw new Error("Unexpected object");
      },
    },
  });
  const restored = await restoreBackup({ archive, directory });
  assert.deepEqual(restored.counts, { [table]: 1 });
});

await test("a rollback backup retains publications from collections absent in the current build", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "previous-calendar-"));
  using installed = new DatabaseSync(":memory:");
  const archive = join(root.path, "archive");
  const directory = join(root.path, "restored");
  const sql =
    previousContent +
    contentMetadata +
    `
    CREATE TABLE collection_revisions(id TEXT PRIMARY KEY,definition TEXT) STRICT;
    INSERT INTO collection_revisions VALUES('earlier','{}');
    CREATE TABLE collection_release(version TEXT PRIMARY KEY, deployment INTEGER, revision TEXT, status TEXT) STRICT;
    INSERT INTO collection_release VALUES ('old-calendar',3,'earlier','active');
    INSERT INTO collection_fields VALUES('content_live_62617973','name','{"type":"text"}',0);
    CREATE TABLE content_live_62617973(id TEXT, data TEXT) STRICT;
    INSERT INTO content_live_62617973 VALUES ('1','{"name":"Stand two"}');`;
  installed.exec(sql);
  installed.exec("CREATE TABLE staff_sessions(token TEXT)");
  const report = await createBackup({
    directory: archive,
    build: contentRelease,
    identity,
    source: databaseSource(installed, sql),
  });
  assert.equal(report.counts.content_live_62617973, 1);
  await restoreBackup({ archive, directory });
  using db = new DatabaseSync(join(directory, "database.sqlite"), { readOnly: true });
  assert.equal(
    db.prepare("SELECT data FROM content_live_62617973").get()?.data,
    '{"name":"Stand two"}',
  );
  assert.equal(db.prepare("SELECT revision FROM collection_release").get()?.revision, "earlier");
});
