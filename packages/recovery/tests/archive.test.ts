import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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

import type { JsonObject } from "@repo/protocol";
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
  runtime: "@pakshi/forms-runtime",
  options: { definitions: { walk: { controls: ["text"], required: {}, initialQuestions: [] } } },
} as const;
const build = sealBuild({
  config: {
    auth: { id: "auth" },
    modules: [
      { id: "data", runtime: "@pakshi/data-runtime", options: { collections: {} } },
      forms,
      { id: "media", runtime: "@pakshi/media-runtime", options: {} },
    ],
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
const formTables = `CREATE TABLE forms_revisions(form TEXT,revision INTEGER,questions TEXT,PRIMARY KEY(form,revision)) STRICT;
INSERT INTO "forms_revisions" ("form","revision","questions") VALUES('walk',1,'[]');
CREATE TABLE forms_drafts(form TEXT PRIMARY KEY,version INTEGER,questions TEXT) STRICT;
INSERT INTO forms_drafts VALUES('walk',3,'[{"label":"It''s 5; \u00e9t\u00e9"}]');
CREATE TABLE forms_submissions(receipt TEXT PRIMARY KEY,form TEXT,revision INTEGER,idempotency_key TEXT,
  guest_id TEXT,answers TEXT,submitted_at INTEGER, FOREIGN KEY(form,revision) REFERENCES forms_revisions(form,revision)) STRICT;
INSERT INTO forms_submissions VALUES('r','walk',1,'k','guest-digest',replace('very;\\nnice','\\n',char(10)),1780000000000);
CREATE INDEX forms_recent ON forms_submissions(submitted_at DESC,receipt DESC);
CREATE TABLE forms_deliveries(receipt TEXT REFERENCES forms_submissions(receipt),channel TEXT,status TEXT,
  attempts INTEGER,error TEXT,failed_job TEXT,PRIMARY KEY(receipt,channel)) STRICT;
INSERT INTO forms_deliveries VALUES('r','notification','failed',11,'No reply','job-1');
CREATE TABLE forms_retention(form TEXT PRIMARY KEY, days INTEGER NOT NULL CHECK(days IN (30,90,365))) STRICT;
INSERT INTO forms_retention VALUES('walk',90);
CREATE TABLE forms_tombstones(receipt TEXT PRIMARY KEY,form TEXT NOT NULL,key_hash TEXT NOT NULL,
  guest_id TEXT NOT NULL,answers_mac TEXT NOT NULL,submitted_at INTEGER NOT NULL,UNIQUE(form,key_hash)) STRICT;
INSERT INTO forms_tombstones VALUES('erased','walk','key-hash','guest-digest','answers-mac',1770000000000);`;
const dump = `PRAGMA defer_foreign_keys=TRUE;
CREATE TABLE runtime_releases(id TEXT PRIMARY KEY,config TEXT NOT NULL) STRICT;
INSERT INTO runtime_releases VALUES('live','{}');
CREATE TABLE site_user (id TEXT PRIMARY KEY,email TEXT NOT NULL) STRICT;
INSERT INTO site_user VALUES ('visitor','camille@example.com');
CREATE TABLE site_two_factor (userId TEXT PRIMARY KEY REFERENCES site_user(id) ON DELETE CASCADE,state TEXT NOT NULL) STRICT;
INSERT INTO site_two_factor VALUES('visitor','encrypted-state');
CREATE TABLE data_bookings(
  id TEXT PRIMARY KEY,version TEXT NOT NULL,places INTEGER NOT NULL,confirmed_date TEXT) STRICT;
INSERT INTO data_bookings VALUES('walk-1','v1',3,'2027-01-03');
${formTables}
CREATE TABLE media_assets(id TEXT PRIMARY KEY,status TEXT,name TEXT,type TEXT,width INTEGER,height INTEGER,bytes INTEGER,
  variants TEXT,small_bytes INTEGER,created_at INTEGER,folder TEXT,alt TEXT,archived INTEGER,version TEXT) STRICT;
INSERT INTO media_assets VALUES('${active}','ready','a.png','image/png',200,100,5,
  '[{"size":"small","type":"image/png","width":100,"height":50}]',2,3,'','',0,'v');
INSERT INTO media_assets VALUES('${archived}','ready','b.png','image/png',200,100,5,
  '[{"size":"small","type":"image/png","width":100,"height":50},{"size":"large","type":"image/png","width":200,"height":100}]',2,2,'','',1,'v');
INSERT INTO media_assets VALUES('staged','staging','c.png','image/png',200,100,5,'[]',2,1,'','',0,'v');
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

/** A private bucket with these files. */
function bucket(files: Readonly<Record<string, string>> = {}) {
  return {
    listFiles: async (prefix = "") =>
      Object.entries(files)
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, body]) => ({ key, size: Buffer.byteLength(body) })),
    async readFile(key: string) {
      const body = files[key];
      return body === undefined ? null : stream(body);
    },
  } satisfies Partial<BackupSource>;
}

const applicationTables = [
  "site_user",
  "site_two_factor",
  "runtime_releases",
  "data_bookings",
  "forms_revisions",
  "forms_drafts",
  "forms_submissions",
  "forms_deliveries",
  "forms_retention",
  "forms_tombstones",
  "media_assets",
];

const images = {
  [`media/${active}/original`]: "photo",
  [`media/${active}/small`]: "sm",
  [`media/${archived}/original`]: "photo",
  [`media/${archived}/small`]: "sm",
  [`media/${archived}/large`]: "big",
};
/** Where an archive keeps one of the images above. */
const imagePath = (directory: string, id: string, size: string) =>
  join(directory, "media", encodeURIComponent(`${id}/${size}`));

function backup(directory: string, sql = dump, missing?: string) {
  const stored = bucket(images);
  const source: BackupSource = {
    ...stored,
    async readFile(key) {
      if (key === missing) throw new Error("Missing R2 object");
      return stored.readFile(key);
    },
    moduleTables: async () => [...applicationTables, "site_session", "staff_member"],
    async exportDatabase(tables) {
      assert.deepEqual(new Set(tables), new Set(applicationTables));
      return { bookmark: "d1-checkpoint", sql: stream(sql) };
    },
  };
  return createBackup({ directory, identity, build, source });
}

await test("rehearsal preserves the build, submission, draft, ready media and notification history", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "rehearsal-"));
  const archive = join(temp.path, "archive");
  const directory = join(temp.path, "inspection");
  const report = await backup(archive);
  assert.partialDeepStrictEqual(JSON.parse(readFileSync(join(archive, "manifest.json"), "utf8")), {
    format: 3,
  });
  assert.equal(report.bookmark, "d1-checkpoint");
  assert.deepEqual(report.identity, identity);
  assert.equal(report.objects, 5);
  assert.equal(report.bytes, 17);
  assert.equal(report.counts.media_assets, 3);
  assert.equal(report.counts.forms_retention, 1);
  assert.equal(report.counts.forms_tombstones, 1);
  assert.equal(report.counts.data_bookings, 1);
  assert.equal(report.counts.runtime_releases, 1);
  assert.deepEqual(await restoreBackup({ archive, directory }), report);
  const restored = decodeBuild(readFileSync(join(directory, "build.pakshi")));
  assert.equal(restored.id, build.id);
  assert.equal(readFileSync(imagePath(directory, active, "original"), "utf8"), "photo");
  assert.equal(readFileSync(imagePath(directory, archived, "large"), "utf8"), "big");
  const file = join(directory, "database.sqlite");
  assert.equal(statSync(archive).mode & 0o777, 0o700);
  assert.equal(statSync(file).mode & 0o777, 0o400);
  using db = new DatabaseSync(file, { readOnly: true });
  const booking = db.prepare("SELECT places, confirmed_date FROM data_bookings").get();
  assert.deepEqual({ ...booking }, { places: 3, confirmed_date: "2027-01-03" });
  assert.equal(db.prepare("SELECT days FROM forms_retention WHERE form='walk'").get()?.days, 90);
  assert.deepEqual(
    { ...db.prepare("SELECT * FROM forms_tombstones WHERE receipt='erased'").get() },
    {
      receipt: "erased",
      form: "walk",
      key_hash: "key-hash",
      guest_id: "guest-digest",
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
    db.prepare("SELECT state FROM site_two_factor WHERE userId='visitor'").get()?.state,
    "encrypted-state",
  );
  assert.equal(db.prepare("SELECT error FROM forms_deliveries").get()?.error, "No reply");
  assert.equal(
    db
      .prepare(
        "SELECT 1 FROM sqlite_schema WHERE name IN ('guests','staff_sessions','site_session','site_verification','test_auth_messages','site_account')",
      )
      .get(),
    undefined,
  );
});

const formsOnly = sealBuild({ ...build, config: { modules: [forms] } });

function databaseSource(db: DatabaseSync | undefined, exported: string) {
  const target = {
    accountId: "account",
    databaseId: identity.databaseId,
    token: "operator",
    filesBucketName: "walks-files",
  };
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
    if (new URL(request.url).pathname.endsWith("/walks-files/objects"))
      return Response.json({ success: true, result: [], result_info: { is_truncated: false } });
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

await test("a rollback keeps payments and customer records, and distinguishes empty modules from absent ones", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "customers-"));
  using db = new DatabaseSync(":memory:");
  const archive = join(temp.path, "archive");
  const directory = join(temp.path, "inspection");
  const exported =
    formTables +
    `
    CREATE TABLE customers_records(id TEXT PRIMARY KEY, user_id TEXT UNIQUE) STRICT;
    INSERT INTO customers_records VALUES('listener', 'visitor');
    CREATE TABLE payments_checkouts(checkout_id TEXT PRIMARY KEY, status TEXT NOT NULL,
      lease TEXT, lease_ends_at INTEGER) STRICT;
    INSERT INTO payments_checkouts VALUES('harbour-1', 'paid', NULL, NULL);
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
  assert.equal(report.counts.customers_records, 1);
  assert.equal(report.counts.subscription_periods, 0);
  assert.equal(report.counts.payments_checkouts, 1);
  assert.equal(report.counts.payments_refunds, undefined);
  assert.deepEqual(await restoreBackup({ archive, directory }), report);
});

await test("a missing gift ledger prevents publication of a partial store backup", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "partial-store-"));
  using db = new DatabaseSync(":memory:");
  const exported =
    formTables +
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

await test("a failed schema query cannot downgrade a Forms backup", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "failed-forms-"));
  const source = databaseSource(undefined, formTables);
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
  const journal = `CREATE TABLE runtime_migrations (
    module TEXT NOT NULL, number INTEGER NOT NULL, checksum TEXT NOT NULL, PRIMARY KEY(module,number)
  ) STRICT;
  INSERT INTO runtime_migrations VALUES ('forms',1,'${"a".repeat(64)}');`;
  const sql = formTables;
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
  assert.equal(report.counts.runtime_migrations, 1);
  assert.deepEqual(await restoreBackup({ archive, directory }), report);
  using copy = new DatabaseSync(join(directory, "database.sqlite"), { readOnly: true });
  assert.equal(
    copy.prepare("SELECT checksum FROM runtime_migrations WHERE module='forms' AND number=1").get()
      ?.checksum,
    "a".repeat(64),
  );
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
    "CREATE TABLE data_other(id TEXT PRIMARY KEY);",
    "CREATE TRIGGER erase AFTER INSERT ON forms_deliveries BEGIN DELETE FROM forms_submissions; END;",
  ]) {
    await assert.rejects(backup(join(temp.path, "archive"), dump + extra), /unsupported SQL/);
    assert.deepEqual(readdirSync(temp.path), []);
  }
});

await test("a missing application table or broken reference prevents publication", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "broken-"));
  const archive = join(temp.path, "archive");
  await assert.rejects(backup(archive, dump.replace(/^.*site_two_factor.*$/gmu, "")), /incomplete/);
  await assert.rejects(backup(archive, dump.split("CREATE TABLE media_assets")[0]), /incomplete/);
  await assert.rejects(
    backup(archive, dump.replace("('r','notification'", "('missing','notification'")),
    /incomplete/,
  );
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
  const object = imagePath(archive, archived, "original");
  unlinkSync(object);
  symlinkSync(imagePath(archive, active, "original"), object);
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

const calendar = (fields: Record<string, JsonObject>) =>
  sealBuild({
    ...build,
    config: {
      modules: [
        {
          id: "content",
          runtime: "@pakshi/content-runtime",
          options: {
            locales: ["en", "fr"],
            defaultLocale: "en",
            collections: { walks: { publishing: true, fields } },
          },
        },
      ],
    },
  });
const contentTables = `
  CREATE TABLE content_fields(collection TEXT,key TEXT,definition TEXT,PRIMARY KEY(collection,key)) STRICT;
  INSERT INTO content_fields VALUES('walks','title','{"type":"text","localized":true}');
  CREATE TABLE content_entries(id TEXT PRIMARY KEY,collection TEXT,shared TEXT,version TEXT UNIQUE,
    updated_at INTEGER,create_key TEXT,UNIQUE(collection,create_key)) STRICT;
  INSERT INTO content_entries VALUES('1','walks','{}','v1',123,NULL);
  CREATE TABLE content_revisions(id TEXT PRIMARY KEY,entry_id TEXT REFERENCES content_entries(id),
    locale TEXT,action TEXT,actor TEXT,data TEXT,created_at INTEGER) STRICT;
  INSERT INTO content_revisions VALUES('r1','1','fr','publish','editor','{"title":"Plage"}',67);
  CREATE TABLE content_schedules(entry_id TEXT REFERENCES content_entries(id),locale TEXT,
    revision_id TEXT REFERENCES content_revisions(id),due_at INTEGER,reviewed TEXT,
    PRIMARY KEY(entry_id,locale)) STRICT;
  INSERT INTO content_schedules VALUES('1','fr','r1',200,'["title"]');
  CREATE TABLE content_live_walks(_revision TEXT PRIMARY KEY REFERENCES content_revisions(id),
    _entry TEXT REFERENCES content_entries(id),_locale TEXT,_withdrawn INTEGER,title TEXT) STRICT;
  INSERT INTO content_live_walks VALUES('r1','1','fr',0,'Plage');`;

await test("a restored release keeps renamed published values and leaves schedules inert", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "content-"));
  using installed = new DatabaseSync(":memory:");
  installed.exec(contentTables);
  const archive = join(temp.path, "archive");
  const directory = join(temp.path, "inspection");
  const renamed = calendar({ headline: { type: "text", key: "title", localized: true } });
  const source = databaseSource(installed, contentTables);
  await assert.rejects(
    createBackup({
      directory: archive,
      identity,
      build: renamed,
      source: { ...source, databaseId: "other" },
    }),
    /database differ/,
  );
  const report = await createBackup({ directory: archive, identity, build: renamed, source });
  assert.deepEqual(await restoreBackup({ archive, directory }), report);
  assert.equal(decodeBuild(readFileSync(join(directory, "build.pakshi"))).id, renamed.id);
  using db = new DatabaseSync(join(directory, "database.sqlite"), { readOnly: true });
  assert.equal(db.prepare("SELECT title FROM content_live_walks").get()?.title, "Plage");
  assert.equal(
    db.prepare("SELECT revision_id FROM evidence_content_schedules").get()?.revision_id,
    "r1",
  );
  assert.equal(
    db.prepare("SELECT 1 FROM sqlite_schema WHERE name='content_schedules'").get(),
    undefined,
  );
});

await test("a truncated D1 stream leaves nothing to restore", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "truncated-"));
  const directory = join(temp.path, "archive");
  await assert.rejects(backup(directory, dump.trimEnd().slice(0, -1)), /unsupported SQL/);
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
    modules: [forms],
  },
});

function registrationBackup(directory: string, bytes: string, size = bytes.length) {
  const source: BackupSource = {
    listFiles: async () => [{ key: `forms/${claimed}`, size }],
    moduleTables: async () => ["forms_revisions", "forms_submissions", "forms_uploads"],
    async exportDatabase(tables) {
      assert.ok(tables.includes("forms_uploads"));
      const sql = stream(`
        CREATE TABLE forms_revisions(form TEXT,revision INTEGER,questions TEXT,PRIMARY KEY(form,revision)) STRICT;
        INSERT INTO forms_revisions VALUES('registration',1,'[{"id":"document","control":"file","label":"Document","accept":["application/pdf"],"maxBytes":1024}]');
        CREATE TABLE forms_submissions(receipt TEXT PRIMARY KEY,form TEXT,revision INTEGER,guest_id TEXT,answers TEXT) STRICT;
        INSERT INTO forms_submissions VALUES('${receipt}','registration',1,'owner','{"document":"${claimed}"}');
        CREATE TABLE forms_uploads(id TEXT PRIMARY KEY,form TEXT,revision INTEGER,question TEXT,guest_id TEXT,
          filename TEXT,type TEXT,size INTEGER,expires_at INTEGER,status TEXT,receipt TEXT REFERENCES forms_submissions(receipt),
          UNIQUE(receipt, question),FOREIGN KEY(form, revision) REFERENCES forms_revisions(form, revision),
          CHECK(receipt IS NULL OR status='ready')) STRICT;
        CREATE INDEX forms_pending_uploads ON forms_uploads(expires_at,guest_id,size) WHERE receipt IS NULL;
        INSERT INTO forms_uploads VALUES('${claimed}','registration',1,'document','owner','proof.pdf','application/pdf',5,1,'ready','${receipt}');
        INSERT INTO forms_uploads VALUES('${active}','registration',1,'document','other','unclaimed.pdf','application/pdf',5,2,'ready',NULL);
        INSERT INTO forms_uploads VALUES('${archived}','registration',1,'document','other','pending.pdf','application/pdf',5,3,'writing',NULL);
      `);
      return { bookmark: "registration-checkpoint", sql };
    },
    async readFile(key) {
      assert.equal(key, `forms/${claimed}`);
      return stream(bytes);
    },
  };
  return createBackup({ directory, identity, build: registration, source });
}

await test("an attachment and the row that names it survive backup and restore", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "attachments-"));
  const archive = join(temp.path, "archive");
  const directory = join(temp.path, "inspection");
  const report = await registrationBackup(archive, "%PDF-");
  assert.equal(report.counts.forms_uploads, 3);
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
  await assert.rejects(registrationBackup(archive, "%PDF", 5), /incomplete/);
  await assert.rejects(registrationBackup(archive, "%PDF-1", 5), /exceeds/);
  assert.deepEqual(readdirSync(temp.path), []);
  await registrationBackup(archive, "%PDF-");
  const file = join(archive, "forms", claimed);
  chmodSync(file, 0o600);
  writeFileSync(file, "other");
  await assert.rejects(restoreBackup({ archive, directory }), /object checksums/);
  assert.equal(existsSync(directory), false);
});

await test("a backup keeps the files of every module, whatever their keys", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "module-files-"));
  const archive = join(temp.path, "archive");
  const directory = join(temp.path, "inspection");
  const files = {
    "maps/harbour.svg": "<svg>harbour</svg>",
    "maps/tiles": "index",
    "maps/tiles/4/2.png": "tile",
    "maps/../../escape": "outside",
    "maps/..": "parent",
    "maps/": "root",
    "maps/été #1?.txt": "summer",
    "maps/empty": "",
    ["maps/" + "long".repeat(200)]: "deep",
  };
  const report = await createBackup({
    directory: archive,
    identity,
    build: sealBuild({
      ...build,
      config: { modules: [{ id: "maps", runtime: "@walks/maps", options: {} }] },
    }),
    source: {
      ...bucket(files),
      moduleTables: async () => ["maps_sheets"],
      exportDatabase: async () => ({
        bookmark: "maps",
        sql: stream("CREATE TABLE maps_sheets(id TEXT PRIMARY KEY) STRICT;"),
      }),
    },
  });
  assert.equal(report.objects, 9);
  assert.deepEqual(report.files, { maps: 9 });
  assert.deepEqual(report.missing, []);
  assert.equal(report.bytes, 54);
  assert.deepEqual(await restoreBackup({ archive, directory }), report);
  assert.deepEqual(readdirSync(temp.path).sort(), ["archive", "inspection"]);
  const restored = readdirSync(join(directory, "maps"));
  assert.deepEqual(
    restored.map((name) => readFileSync(join(directory, "maps", name), "utf8")).sort(),
    Object.values(files).sort(),
  );
  assert.equal(
    readFileSync(join(directory, "maps", encodeURIComponent("tiles/4/2.png")), "utf8"),
    "tile",
  );
});

await test("a rollback that removes a module keeps its files, and names one that is lost", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "removed-module-"));
  const archive = join(temp.path, "archive");
  const directory = join(temp.path, "inspection");
  const files = bucket({
    "dog-kennel/stay-1": "%PDF-",
    "maps/harbour": "tide",
    "operator-notes.txt": "not ours",
  });
  const report = await createBackup({
    directory: archive,
    identity,
    build: sealBuild({
      ...build,
      config: { modules: [{ id: "maps", runtime: "@walks/maps", options: {} }] },
    }),
    source: {
      ...files,
      moduleTables: async () => ["dogkennel_stays", "runtime_files"],
      exportDatabase: async () => ({
        bookmark: "kennel",
        sql: stream(`
          CREATE TABLE dogkennel_stays(waiver TEXT) STRICT;
          INSERT INTO dogkennel_stays VALUES('stay-1');
          INSERT INTO dogkennel_stays VALUES('stay-2');
          CREATE TABLE runtime_files(module TEXT PRIMARY KEY,query TEXT NOT NULL) STRICT;
          INSERT INTO runtime_files VALUES('dog-kennel','SELECT waiver FROM dogkennel_stays');`),
      }),
    },
  });
  assert.deepEqual(report.files, { maps: 1, "dog-kennel": 1 });
  assert.deepEqual(report.missing, ["dog-kennel/stay-2"]);
  assert.deepEqual(await restoreBackup({ archive, directory }), report);
  assert.equal(readFileSync(join(directory, "dog-kennel", "stay-1"), "utf8"), "%PDF-");
});

const sheets = `
  CREATE TABLE maps_sheets(id TEXT PRIMARY KEY,file TEXT,printed INTEGER) STRICT;
  INSERT INTO maps_sheets VALUES('1','harbour',1);
  INSERT INTO maps_sheets VALUES('2','ridge',1);
  INSERT INTO maps_sheets VALUES('3','draft',0);
  CREATE TABLE runtime_files(module TEXT PRIMARY KEY,query TEXT NOT NULL) STRICT;
  INSERT INTO runtime_files VALUES('maps','SELECT file FROM maps_sheets WHERE printed = 1');`;

function backupMaps(directory: string, files: Pick<BackupSource, "listFiles" | "readFile">) {
  return createBackup({
    directory,
    identity,
    build: sealBuild({
      ...build,
      config: { modules: [{ id: "maps", runtime: "@walks/maps", options: {} }] },
    }),
    source: {
      ...files,
      moduleTables: async () => ["maps_sheets", "runtime_files"],
      exportDatabase: async () => ({ bookmark: "maps", sql: stream(sheets) }),
    },
  });
}

await test("a backup finishes without a lost file and names it, and so does the restore", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "lost-file-"));
  const archive = join(temp.path, "archive");
  const report = await backupMaps(archive, bucket({ "maps/harbour": "tide" }));
  assert.deepEqual(report.missing, ["maps/ridge"]);
  assert.deepEqual(report.files, { maps: 1 });
  assert.deepEqual(await restoreBackup({ archive, directory: join(temp.path, "copy") }), report);
});

await test("a file deleted during a backup is left out, and reported if a row still needs it", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "deleted-file-"));
  const live = bucket({
    "maps/harbour": "tide",
    "maps/draft": "sketch",
    "maps/ridge": "contours",
  });
  const deleted = new Set<string>();
  const report = await backupMaps(join(temp.path, "archive"), {
    listFiles: async (prefix) =>
      (await live.listFiles(prefix)).filter(({ key }) => !deleted.has(key)),
    async readFile(key) {
      deleted.add("maps/draft").add("maps/ridge");
      return deleted.has(key) ? null : live.readFile(key);
    },
  });
  assert.deepEqual(report.files, { maps: 1 });
  assert.equal(report.objects, 1);
  assert.deepEqual(report.missing, ["maps/ridge"]);
});

await test("a file that is still listed but cannot be read stops the backup", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "unreadable-file-"));
  const files = { ...bucket({ "maps/harbour": "tide" }), readFile: async () => null };
  await assert.rejects(backupMaps(join(temp.path, "archive"), files), /still lists maps\/harbour/);
  assert.deepEqual(readdirSync(temp.path), []);
});

await test("a query saved with the database can only read it", async () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), "hostile-query-"));
  const outside = join(temp.path, "outside.db");
  const source = (query: string) => ({
    ...bucket(),
    moduleTables: async () => ["maps_sheets", "runtime_files"],
    exportDatabase: async () => ({
      bookmark: "maps",
      sql: stream(sheets.replace("SELECT file FROM maps_sheets WHERE printed = 1", query)),
    }),
    readObject: async () => stream(""),
  });
  for (const query of [`ATTACH DATABASE "${outside}" AS other`, "DELETE FROM maps_sheets"])
    await assert.rejects(
      createBackup({
        directory: join(temp.path, "archive"),
        identity,
        build: sealBuild({
          ...build,
          config: { modules: [{ id: "maps", runtime: "@walks/maps", options: {} }] },
        }),
        source: source(query),
      }),
      /not authorized/,
    );
  assert.deepEqual(readdirSync(temp.path), []);
});

await test("a command that reports lost files exits with its own code", async () => {
  const run = (missing: string[]) => {
    const report = JSON.stringify({ missing, files: { maps: 1 } });
    const code = `import { printReport } from "@repo/recovery-kit"; printReport(${report});`;
    return spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8" });
  };
  const complete = run([]);
  assert.equal(complete.status, 0);
  assert.equal(complete.stderr, "");
  const incomplete = run(["maps/ridge"]);
  assert.equal(incomplete.status, 2);
  assert.deepEqual(JSON.parse(incomplete.stdout).missing, ["maps/ridge"]);
  assert.match(incomplete.stderr, /maps\/ridge/);
});

await test("a backup includes every table that a module owns, also one the release has removed", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "module-backup-"));
  const archive = join(root.path, "archive");
  const directory = join(root.path, "restored");
  const moduleBuild = sealBuild({
    ...build,
    config: {
      modules: [{ id: "dog-kennel", runtime: "@walks/kennel", options: {} }],
    },
  });
  const table = "dogkennel_stays";
  const removed = "oldmodule_orders";
  await createBackup({
    directory: archive,
    build: moduleBuild,
    identity,
    source: {
      ...bucket(),
      async moduleTables() {
        return [table, removed, "staff_member", "sqlite_sequence", "dogkennel_unsafe-name"];
      },
      async exportDatabase(tables) {
        assert.deepEqual(tables, [table, removed]);
        return {
          bookmark: "seats",
          sql: stream(`CREATE TABLE ${removed}(reference TEXT) STRICT;
            CREATE TABLE ${table}(
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              reference TEXT NOT NULL CHECK (length(trim(reference))>0 AND lower(reference) LIKE 'booking-%'),
              created_at TEXT DEFAULT (datetime('now')), timestamp TEXT DEFAULT CURRENT_TIMESTAMP
            ) STRICT;
            INSERT INTO ${table} VALUES (17, 'booking-17', '2026-01-01 12:00:00', '2026-01-01 12:00:00');`),
        };
      },
    },
  });
  const restored = await restoreBackup({ archive, directory });
  assert.deepEqual(restored.counts, { [table]: 1, [removed]: 0 });
});

await test("a rollback backup retains publications from collections absent in the current build", async () => {
  using root = mkdtempDisposableSync(join(tmpdir(), "previous-calendar-"));
  using installed = new DatabaseSync(":memory:");
  const archive = join(root.path, "archive");
  const directory = join(root.path, "restored");
  const sql =
    contentTables +
    `
    CREATE TABLE runtime_releases(id TEXT PRIMARY KEY,config TEXT NOT NULL) STRICT;
    INSERT INTO runtime_releases VALUES('earlier','{}');
    CREATE TABLE content_live_bays(_revision TEXT PRIMARY KEY,name TEXT) STRICT;
    INSERT INTO content_live_bays VALUES ('r2','Stand two');`;
  installed.exec(sql);
  installed.exec("CREATE TABLE staff_sessions(token TEXT)");
  const report = await createBackup({
    directory: archive,
    build: calendar({ title: { type: "text", localized: true } }),
    identity,
    source: databaseSource(installed, sql),
  });
  assert.equal(report.counts.content_live_bays, 1);
  assert.deepEqual(await restoreBackup({ archive, directory }), report);
  using db = new DatabaseSync(join(directory, "database.sqlite"), { readOnly: true });
  assert.equal(db.prepare("SELECT name FROM content_live_bays").get()?.name, "Stand two");
});
