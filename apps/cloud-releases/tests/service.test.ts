import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { createAccounts } from "@repo/cloud-client";
import { maxBuild } from "@repo/cloud-contract";
import { forms, media, seal, seats } from "@repo/cloudflare-account";
import { createBackup, restoreBackup } from "@repo/recovery-kit";
import { encodeBuild } from "@repo/release-format";
import * as Schema from "effect/Schema";

import { releaseServer, type Project } from "../container/service.ts";

const parse = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const unused = () => Promise.reject(new Error("These tests only deploy."));

async function service(
  context: TestContext,
  release: Project["release"],
  source?: Awaited<ReturnType<Project["operations"]["source"]>>,
  inspect: Project["operations"]["inspect"] = unused,
) {
  const releases = releaseServer({
    project: "walks",
    internalName: "cloud-1a2b3c-walks",
    release,
    destroy: unused,
    operations: {
      inspect,
      addresses: unused,
      attach: unused,
      main: unused,
      detach: unused,
      mode: async () => "simulated",
      source: async () => source ?? unused(),
    },
  });
  const { server } = releases;
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => void server.close());
  const address = server.address();
  assert.ok(address instanceof Object);
  const url = `http://127.0.0.1:${address.port}/`;
  const header = { command: "deploy", simulated: false, settings: {} };
  const send = (build: Uint8Array, signal?: AbortSignal) =>
    fetch(url + "deployments", {
      method: "POST",
      body: Buffer.concat([Buffer.from(JSON.stringify(header) + "\n"), build]),
      ...(signal && { signal }),
    });
  return {
    url,
    send,
    lines: async (build: Uint8Array) =>
      (await (await send(build)).text())
        .trim()
        .split("\n")
        .map((line) => parse(line)),
    close: () => releases.close(),
    state: async () => parse(await (await fetch(url)).text()),
  };
}

const staff = "https://cloud.example/projects/walks/staff/";
const page = (name: string) => encodeBuild(seal(name, { modules: [media] }));

const files = new Map([["forms/a photo & more?.png", "photo"]]);
const dump = `CREATE TABLE forms_submissions(id TEXT PRIMARY KEY) STRICT;
INSERT INTO forms_submissions VALUES('enquiry-1');`;

await test("a backup needs no turn, and what a customer restores is what the project had", async (context) => {
  const folder = mkdtempDisposableSync(join(tmpdir(), "cloud-backup-"));
  context.after(() => folder.remove());
  const { promise: finished, resolve: finish } = Promise.withResolvers<void>();
  const { send, url, state } = await service(
    context,
    async () => {
      await finished;
      return { deployment: 2, staff };
    },
    {
      databaseId: "walks-data",
      moduleTables: async () => ["forms_submissions", "auth_private_session"],
      staff: async () => [],
      exportDatabase: async (tables) => {
        assert.deepEqual(tables, ["forms_submissions"]);
        return { bookmark: "bookmark-1", sql: new Blob([dump]).stream() };
      },
      listFiles: async () => [...files].map(([key, body]) => ({ key, size: body.length })),
      readFile: async (key) => new Blob([files.get(key) ?? assert.fail(key)]).stream(),
    },
  );
  const deployment = send(page("next"));
  while (!JSON.stringify(await state()).includes('"deploy"')) await sleep(5);
  // The control Worker checks who asks and passes the rest of the path on.
  const client = createAccounts("https://cloud.example", "credential", (request) =>
    fetch(
      new Request(request.url.replace("https://cloud.example/cloud/projects/walks/", url), request),
    ),
  );
  const archive = join(folder.path, "archive");
  const report = await createBackup({
    directory: archive,
    identity: { host: "managed", project: "walks", deployment: 1 },
    build: seal("live", { modules: [forms()] }),
    mode: await client.backup("walks").mode(),
    // The control Worker answers this part itself.
    source: { ...client.backup("walks"), staff: async () => [] },
  });
  finish();
  await (await deployment).text();
  const directory = join(folder.path, "restored");
  assert.deepEqual(await restoreBackup({ archive, directory }), report);
  assert.partialDeepStrictEqual(report, {
    bookmark: "bookmark-1",
    files: { forms: 1 },
    missing: [],
  });
  using db = new DatabaseSync(join(directory, "database.sqlite"), { readOnly: true });
  assert.equal(db.prepare("SELECT id FROM forms_submissions").get()?.id, "enquiry-1");
});

await test("a deployment shows its steps and its result, and a second one waits for it", async (context) => {
  const order: string[] = [];
  const { promise: opened, resolve: open } = Promise.withResolvers<void>();
  const { lines } = await service(context, async (change, report) => {
    const name = "build" in change ? change.build.id : "rollback";
    order.push("start " + name);
    report("Uploading cloud-1a2b3c-walks.");
    await opened;
    order.push("end " + name);
    return { deployment: order.length / 2, staff };
  });
  const first = lines(page("first"));
  while (!order.length) await sleep(5);
  const second = lines(page("second"));
  setTimeout(() => open(), 100);
  assert.deepEqual(await first, [
    { progress: "Uploading walks." },
    { result: { deployment: 1, staff } },
  ]);
  assert.deepEqual(await second, [
    { progress: "Another deployment of walks is running. Waiting for it." },
    { progress: "Uploading walks." },
    { result: { deployment: 2, staff } },
  ]);
  const [one, two] = ["first", "second"].map((name) => seal(name, { modules: [media] }).id);
  assert.deepEqual(order, [`start ${one}`, `end ${one}`, `start ${two}`, `end ${two}`]);
});

await test("a command that hangs keeps the container awake no longer than its customer", async (context) => {
  const { url, state } = await service(
    context,
    () => assert.fail("Nobody deploys."),
    undefined,
    () => new Promise<never>(() => {}),
  );
  const customer = new AbortController();
  const { signal } = customer;
  await fetch(url + "inspection", { signal });
  assert.deepEqual(await state(), { busy: true, deployment: null, deletion: null });
  customer.abort();
  while (JSON.stringify(await state()).includes("true")) await sleep(5);
});

await test("a deployment goes on when the customer's connection is lost, and says how it ended", async (context) => {
  const { promise: opened, resolve: open } = Promise.withResolvers<void>();
  const { send, state } = await service(context, async (_change, report) => {
    report("Uploading the Runtime.");
    await opened;
    throw new Error("Set PAKSHI_FORMS_DUTY_EMAIL to an email address.");
  });
  assert.deepEqual(await state(), { busy: false, deployment: null, deletion: null });
  const customer = new AbortController();
  await send(page("first"), customer.signal);
  customer.abort();
  assert.partialDeepStrictEqual(await state(), {
    busy: true,
    deployment: { step: "Uploading the Runtime.", endedAt: null },
  });
  open();
  await sleep(50);
  assert.partialDeepStrictEqual(await state(), {
    busy: false,
    deployment: {
      command: "deploy",
      error: "Set PAKSHI_FORMS_DUTY_EMAIL to an email address.",
    },
  });
});

await test("a shutdown waits until a deployment has told its result, and starts no other", async (context) => {
  const { promise: opened, resolve: open } = Promise.withResolvers<void>();
  const { lines, state, close } = await service(context, async (_change, report) => {
    report("Uploading the Runtime.");
    await opened;
    return { deployment: 1, staff };
  });
  const running = lines(page("first"));
  while (!JSON.stringify(await state()).includes("Uploading")) await sleep(5);
  let stopped = false;
  const stop = close().then(() => (stopped = true));
  assert.match(JSON.stringify(await lines(page("second"))), /Run the command again/u);
  open();
  assert.deepEqual((await running).at(-1), { result: { deployment: 1, staff } });
  await sleep(300);
  assert.equal(stopped, false);
  assert.partialDeepStrictEqual(await state(), { busy: false, deployment: { error: null } });
  await stop;
});

await test("an upload that is too large, damaged or not only Pakshi's never starts a deployment", async (context) => {
  const { lines } = await service(context, async () => assert.fail("It started."));
  const damaged = Buffer.from(page("first"));
  damaged[damaged.length - 1] = 0;
  for (const [build, refusal] of [
    [encodeBuild(seal("first", { modules: [seats(8)] })), /only runs Pakshi's own modules/u],
    [damaged, /Invalid checksum/u],
    [Buffer.alloc(maxBuild + 2 * 1024 * 1024), /larger than 64 MiB/u],
  ] as const)
    assert.match(JSON.stringify(await lines(build)), refusal);
});

await test("a failure that the shared code did not word shows the customer nothing of the host", async (context) => {
  const log = context.mock.method(console, "error", () => {});
  const { lines } = await service(context, async () => {
    const missing = new Error("ENOENT: no such file, open '/srv/app/secret'");
    throw Object.assign(missing, { code: "ENOENT" });
  });
  const answer = JSON.stringify(await lines(page("first")));
  assert.match(answer, /The release service failed/u);
  assert.doesNotMatch(answer, /srv|ENOENT/u);
  const [id, error] = log.mock.calls[0]?.arguments ?? [];
  assert.ok(answer.includes(String(id)));
  assert.match(String(error), /secret/u);
});
