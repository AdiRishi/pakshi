import assert from "node:assert/strict";
import { once } from "node:events";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { maxBuild } from "@repo/cloud-contract";
import { media, seal, seats } from "@repo/cloudflare-account";
import { encodeBuild } from "@repo/release-format";
import * as Schema from "effect/Schema";

import { releaseServer, type Project } from "../container/service.ts";

const parse = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

async function service(context: TestContext, release: Project["release"]) {
  const releases = releaseServer({
    project: "walks",
    internalName: "cloud-1a2b3c-walks",
    release,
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
    fetch(url, {
      method: "POST",
      body: Buffer.concat([Buffer.from(JSON.stringify(header) + "\n"), build]),
      ...(signal && { signal }),
    });
  return {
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

await test("a deployment goes on when the customer's connection is lost, and says how it ended", async (context) => {
  const { promise: opened, resolve: open } = Promise.withResolvers<void>();
  const { send, state } = await service(context, async (_change, report) => {
    report("Uploading the Runtime.");
    await opened;
    throw new Error("Set PAKSHI_FORMS_DUTY_EMAIL to an email address.");
  });
  assert.deepEqual(await state(), { busy: false, deployment: null });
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
