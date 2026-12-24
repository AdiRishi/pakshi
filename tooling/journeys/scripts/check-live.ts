import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempDisposable, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";

import { installPreview } from "@repo/package-checks/preview";
import { cloudflareToken } from "@repo/provision";
import { cloudflare, type CloudflareAuth } from "@repo/publish-worker";
import * as Schema from "effect/Schema";

import { extendSite, prepareSite } from "./live-site.ts";

const { values } = parseArgs({
  options: {
    "account-id": { type: "string" },
    name: { type: "string" },
    domain: { type: "string", multiple: true, default: [] },
  },
});
const { "account-id": accountId, name, domain: hostnames } = values;
if (!accountId || !name || hostnames.length > 2)
  throw new Error(
    "Usage: pnpm check:live --account-id <id> --name <new site name> [--domain <unused hostname>] [--domain <another>]",
  );

const run = promisify(execFile);
const target = ["--account-id", accountId, "--name", name];
const readRelease = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      buildId: Schema.String,
      site: Schema.String,
      staff: Schema.String,
      headerFile: Schema.String,
    }),
  ),
);
const readAddresses = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ main: Schema.String, others: Schema.Array(Schema.String) }),
  ),
);

async function pakshi(cwd: string, args: readonly string[], env: Record<string, string> = {}) {
  const started = Date.now();
  const { stdout, stderr } = await run(
    join(cwd, "node_modules/.bin/pakshi"),
    [...args, ...target],
    {
      cwd,
      env: { ...process.env, ...env },
    },
  );
  console.log(
    `${args.slice(0, 2).join(" ")} finished in ${Math.round((Date.now() - started) / 1000)} s`,
  );
  // Shows which of Cloudflare's faults the CLI got past.
  if (stderr) console.log(stderr.trim());
  return stdout.trim().split("\n").at(-1) ?? "";
}

/** Cloudflare can serve the previous release to some requests for about 20 seconds. */
async function eventually<A>(check: () => Promise<A>, seconds = 20) {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await sleep(1000);
    }
  }
}

async function send(url: URL, input: Schema.Json, headers: Record<string, string> = {}) {
  const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(input) });
  const text = await response.text();
  assert.equal(response.status, 200, `${url.pathname}: ${text.slice(0, 200)}`);
  return Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(text);
}

/** Checks that visitors get this release, and returns what the rest of the check needs. */
async function open(output: string) {
  const release = readRelease(output);
  const [header = "", value = ""] = (await readFile(release.headerFile, "utf8")).split(": ");
  const staff = { [header]: value };
  let clean = 0;
  // Old answers come between new ones, so one clean round proves nothing.
  await eventually(async () => {
    const answers = await Promise.all(
      Array.from({ length: 20 }, async () => {
        const ready = await fetch(new URL("/api/ready", release.site));
        return ready.text();
      }),
    );
    clean = answers.every((answer) => answer.startsWith(release.buildId + ":")) ? clean + 1 : 0;
    assert.ok(clean >= 10);
  }, 180);
  const page = await fetch(release.site);
  assert.equal(page.status, 200);
  const [script] = /\/assets\/[\w./-]+\.js/u.exec(await page.text()) ?? [];
  assert.ok(script, "The page loads no script.");
  return {
    ...release,
    headers: staff,
    script: new URL(script, release.site),
    operate: (path: string, input: Schema.Json = null) =>
      send(new URL("/api/" + path, release.staff), input, staff),
    workflows: (path: string, input: Schema.Json) =>
      send(new URL("/workflows" + path, release.staff), input, staff),
    run: async (id: string) => {
      const response = await fetch(new URL("/workflows/" + id, release.staff), { headers: staff });
      return response.json();
    },
    call: (path: string, input: Schema.Json = null, headers: Record<string, string> = {}) =>
      send(new URL("/check/" + path, release.site), input, headers),
  };
}
type Site = Awaited<ReturnType<typeof open>>;

const readNotes = Schema.decodeUnknownSync(
  Schema.Struct({ items: Schema.Array(Schema.Struct({ manual: Schema.Boolean })) }),
);
const readFailures = Schema.decodeUnknownSync(
  Schema.Struct({
    failures: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        module: Schema.String,
        status: Schema.String,
        error: Schema.String,
      }),
    ),
  }),
);

async function startJob({ operate }: Site, name: string) {
  const id = randomUUID();
  assert.deepEqual(await operate("jobs/run", { module: "site", name, id }), { started: true });
  return id;
}

/** Checks that a job got as far as the site's own code, which refuses it. */
async function assertRetrying({ operate }: Site, job: string) {
  const { failures } = readFailures(await operate("jobs/list", {}));
  const { status, error } = failures.find(({ id }) => id === job) ?? {};
  assert.deepEqual([status, error], ["retrying", "The shelves are empty."]);
}

/** Runs a job that works, one that is retried and one that is refused for good. */
async function checkJobs(site: Site) {
  const { operate } = site;
  const notes = async () => readNotes(await operate("data/notes.list", {})).items;
  const before = await notes();
  const [, broken] = await Promise.all([
    startJob(site, "take-note"),
    startJob(site, "count-stock"),
  ]);
  await operate("vault/book");
  // The schedule is due every minute, and Cloudflare can take 15 minutes to start a new timer.
  await eventually(async () => {
    const taken = (await notes()).slice(before.length);
    assert.ok(taken.some(({ manual }) => manual) && taken.some(({ manual }) => !manual));
    await assertRetrying(site, broken);
    const { failures } = readFailures(await operate("jobs/list", {}));
    const refused = failures.find(({ module }) => module === "vault");
    assert.deepEqual([refused?.status, refused?.error], ["failed", "The vault is closed."]);
  }, 1000);
}

const isReceipt = Schema.is(
  Schema.Struct({ status: Schema.Literal("accepted"), receipt: Schema.String }),
);
const readUpload = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }));
const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

/** Sends a file through the form, then more requests than one visitor may make. */
async function checkForm({ site, call }: Site) {
  const guest = Schema.decodeUnknownSync(Schema.String)(
    await call("guests/issue", { credential: null }),
  );
  const visitor = { "X-Guest": guest };
  const url = new URL("/check/forms/upload/contact", site);
  const details = { filename: "shelf.png", type: "image/png", size: pixel.length };
  url.searchParams.set("input", JSON.stringify({ revision: 1, question: "photo", ...details }));
  const uploaded = await fetch(url, {
    method: "POST",
    headers: { ...visitor, "Content-Type": "image/png" },
    body: pixel,
  });
  const { id: photo } = readUpload(await uploaded.json());
  const submit = (answers: Schema.JsonObject) =>
    call(
      "forms/submit",
      { form: "contact", input: { revision: 1, idempotencyKey: randomUUID(), answers } },
      visitor,
    );
  assert.ok(isReceipt(await submit({ message: "Is this in stock?", photo })));
  for (let sent = 0; ; sent++) {
    assert.ok(sent < 200, "The rate limit never stopped this visitor.");
    const answer = await submit({ message: "Again " + sent });
    if (!isReceipt(answer)) return assert.deepEqual(answer, { status: "limited" });
  }
}

const readStarted = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }));
const readPart = Schema.decodeUnknownSync(Schema.Struct({ tag: Schema.String }));
const readPhoto = Schema.decodeUnknownSync(
  Schema.Struct({
    file: Schema.Struct({
      id: Schema.String,
      variants: Schema.Array(Schema.Struct({ width: Schema.Int, height: Schema.Int })),
    }),
  }),
);
const readFields = Schema.decodeUnknownSync(
  Schema.Struct({
    collections: Schema.Struct({ services: Schema.Struct({ fieldsVersion: Schema.String }) }),
  }),
);
const readDraft = Schema.decodeUnknownSync(
  Schema.Struct({
    status: Schema.Literal("saved"),
    draft: Schema.Struct({ id: Schema.String, version: Schema.String }),
  }),
);
/** Two pixels side by side, with a tag that says to show one above the other. */
const tilted = Buffer.from(
  "/9j/4QAiRXhpZgAASUkqAAgAAAABABIBAwABAAAABgAAAAAAAAD/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAIBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
  "base64",
);

/** Shows a phone photo to visitors, then withdraws it. */
async function checkPhoto({ site, staff, operate, headers }: Site) {
  const details = { name: "shelf.jpg", type: "image/jpeg", alt: "A shelf", folder: "" };
  const { id } = readStarted(
    await operate("media/start", { ...details, bytes: tilted.length, private: false }),
  );
  const sent = await fetch(new URL(`/api/media/part?id=${id}&part=1`, staff), {
    method: "PUT",
    headers,
    body: tilted,
  });
  const { tag } = readPart(await sent.json());
  const { id: photo, variants } = readPhoto(
    await operate("media/finish", { id, parts: [tag] }),
  ).file;
  assert.deepEqual(variants, [{ width: 1, height: 2 }]);
  const load = (known: Record<string, string> = {}) =>
    fetch(new URL("/photo/" + photo, site), { headers: known });
  assert.equal((await load()).status, 404);

  const { fieldsVersion } = readFields(await operate("content/config")).collections.services;
  const shown = { collection: "services", fieldsVersion, locale: "en" };
  const change = async (operation: string, input: Record<string, Schema.Json>) =>
    readDraft(await operate("content/" + operation, { ...shown, ...input })).draft;
  const draft = await change("save", { data: { name: "Shelving", price: 90, photo } });
  const live = await change("publish", { id: draft.id, version: draft.version });
  const first = await load();
  assert.equal(first.status, 200);
  assert.equal((await load({ "If-None-Match": first.headers.get("ETag") ?? "" })).status, 304);
  await change("withdraw", { id: live.id, version: live.version });
  assert.equal((await load()).status, 404);
}

const readStatus = Schema.decodeUnknownSync(Schema.Struct({ status: Schema.String }));
const readRun = Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }));

async function startReview({ workflows }: Site) {
  return readRun(await workflows("", { name: "review", key: randomUUID(), input: {} })).id;
}

async function finishReview({ workflows, run }: Site, id: string, token: string) {
  await workflows(`/${id}/signals`, { type: "approval", payload: true });
  await eventually(
    async () => assert.partialDeepStrictEqual(await run(id), { status: "complete", output: token }),
    60,
  );
}

/** Stops the CLI when it sends one request to the Runtime. */
async function stopAt(directory: string, path: string, how: "kill" | "refuse") {
  const file = join(directory, randomUUID() + ".mjs");
  const stop =
    how === "kill"
      ? 'process.kill(process.pid, "SIGKILL")'
      : 'Promise.resolve(new Response("Connection lost", { status: 400 }))';
  await writeFile(
    file,
    `const send = globalThis.fetch;
globalThis.fetch = (input, init) =>
  new URL(input instanceof Request ? input.url : input).pathname === "${path}"
    ? ${stop}
    : send(input, init);
`,
  );
  return { NODE_OPTIONS: "--import=" + pathToFileURL(file).href };
}

const readQueues = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      queue_id: Schema.String,
      queue_name: Schema.String,
      consumers: Schema.Array(
        Schema.Struct({ consumer_id: Schema.String, settings: Schema.JsonObject }),
      ),
    }),
  ),
);

/** The site's two queues, which must each have the Runtime as their consumer. */
async function jobQueues(auth: CloudflareAuth) {
  const queues = readQueues(await cloudflare(auth, "/queues")).filter(({ queue_name: queue }) =>
    [`${name}-jobs`, `${name}-jobs-dead`].includes(queue),
  );
  assert.deepEqual(
    queues.map(({ consumers }) => consumers.length),
    [1, 1],
  );
  return queues;
}

/** Deletes the Runtime as someone could in the dashboard. */
async function deleteRuntime(auth: CloudflareAuth) {
  for (const { queue_id: queue, queue_name: label, consumers } of await jobQueues(auth))
    for (const { consumer_id: consumer, settings } of consumers) {
      console.log(label, JSON.stringify(settings));
      await cloudflare(auth, `/queues/${queue}/consumers/${consumer}`, { method: "DELETE" });
    }
  await cloudflare(auth, `/workers/scripts/${name}-runtime?force=true`, { method: "DELETE" });
}

await using directory = await mkdtempDisposable(join(tmpdir(), "pakshi-live-"));
const create = await installPreview(directory.path);
const [first, second] = [join(directory.path, "first"), join(directory.path, "second")];
for (const site of [first, second]) {
  await create(site);
  await prepareSite(site);
}
execFileSync(
  "pnpm",
  ["add", "@pakshi/forms", "@pakshi/media", "--prefer-offline", "--loglevel=error"],
  {
    cwd: second,
    stdio: "inherit",
  },
);
await extendSite(second);
await Promise.all([first, second].map((cwd) => run("pnpm", ["build"], { cwd })));

// Everything below ends with deleting the site, so it must not be anyone's.
await assert.rejects(pakshi(first, ["inspect"]), /No deployed site named/u);

const auth = { accountId, token: await cloudflareToken(accountId) };
const publish = ["deploy", "--prebuilt"];
const [kill, killLate, refuse] = [
  await stopAt(directory.path, "/schema/prepare", "kill"),
  await stopAt(directory.path, "/schema/confirm", "kill"),
  await stopAt(directory.path, "/schema/begin", "refuse"),
];
try {
  const plain = await open(await pakshi(first, publish));
  const early = await startJob(plain, "count-stock");
  // For most of a minute, some of the Runtime's calls can still reach the site's placeholder.
  await eventually(() => assertRetrying(plain, early), 120);
  console.log("The first deployment runs the site's own jobs.");
  await assert.rejects(pakshi(second, publish), /Set PAKSHI_VAULT_TOKEN/u);
  // Visitors get this release, but the CLI dies before it can write that down.
  await assert.rejects(pakshi(second, publish, { PAKSHI_VAULT_TOKEN: "key-one", ...killLate }));
  const book = async () =>
    readStatus(
      await plain.call("data/commit", [
        { type: "create", collection: "seats", id: randomUUID(), values: { seat: "A1" } },
      ]),
    ).status;
  await eventually(async () => assert.equal(await book(), "duplicate"), 60);
  const extended = await open(await pakshi(second, publish));
  assert.equal(await book(), "duplicate");
  console.log("The next deployment finished the one that was killed after the switch.");
  assert.notEqual(extended.headerFile, plain.headerFile);
  assert.equal((await fetch(plain.script)).status, 200);
  assert.equal(await extended.call("vault/read"), "key-one");
  const review = await startReview(extended);
  const pulled = join(directory.path, "pulled");
  await pakshi(first, ["pull", pulled]);
  await run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"], { cwd: pulled });
  await run("pnpm", ["build"], { cwd: pulled });
  const rebuilt = await readFile(join(pulled, ".pakshi/builds/current"), "utf8");
  assert.equal(rebuilt, extended.buildId);
  await checkForm(extended);
  await checkPhoto(extended);
  await checkJobs(extended);
  assert.partialDeepStrictEqual(JSON.parse(await pakshi(second, ["inspect"])), {
    mode: "production",
  });
  await assert.rejects(pakshi(second, [...publish, "--simulate-email"]), /sends real email/u);

  // The first checkout has none of the live release's modules, and the live site must keep them.
  await assert.rejects(pakshi(first, publish, kill));
  assert.equal(await extended.call("vault/read"), "key-one");
  await finishReview(extended, review, "key-one");
  console.log("The live site kept its Runtime when the deployment was killed.");
  // Only a rollback may hide the records that have come in since.
  await assert.rejects(pakshi(first, ["rollback"], refuse), /Connection lost/u);
  assert.equal(await extended.call("vault/read"), "key-one");
  // Only a release that reads the key can bring a new one.
  const rotated = { PAKSHI_VAULT_TOKEN: "key-two" };
  await assert.rejects(pakshi(second, publish, { ...rotated, ...refuse }), /Connection lost/u);
  await eventually(async () => assert.equal(await extended.call("vault/read"), "key-two"));
  await checkJobs(extended);

  await deleteRuntime(auth);
  await assert.rejects(cloudflare(auth, `/workers/scripts/${name}-runtime/settings`), /404/u);
  // Cloudflare can keep answering with a deleted Worker for a while.
  const deleted = Date.now();
  await eventually(() => assert.rejects(extended.call("vault/read")), 180);
  console.log(`The deleted Runtime answered for ${Math.round((Date.now() - deleted) / 1000)} s.`);
  // Nobody can read the key back, so it is gone with the Runtime.
  await assert.rejects(pakshi(second, publish), /Set PAKSHI_VAULT_TOKEN/u);
  await open(await pakshi(second, publish, rotated));
  await jobQueues(auth);
  assert.equal(await extended.call("vault/read"), "key-two");
  await checkJobs(extended);
  console.log("A deployment repaired the deleted Runtime.");
  const late = await startReview(extended);

  for (const hostname of hostnames) await pakshi(second, ["domain", "attach", hostname]);
  const restored = await open(await pakshi(first, ["rollback"]));
  assert.equal(restored.buildId, plain.buildId);
  assert.equal((await fetch(extended.script)).status, 200);
  await finishReview(restored, late, "key-two");
  for (const hostname of hostnames)
    await eventually(async () => {
      const ready = await fetch(`https://${hostname}/api/ready`);
      assert.ok((await ready.text()).startsWith(restored.buildId + ":"));
    }, 180);
  const [one, two] = hostnames;
  if (one) {
    const { main } = readAddresses(await pakshi(first, ["domain", "status"]));
    if (main !== `https://${one}`) await pakshi(first, ["domain", "main", one]);
  }
  if (one && two) {
    await assert.rejects(pakshi(first, ["domain", "detach", one]), /main address/u);
    await pakshi(first, ["domain", "main", two]);
    const left = readAddresses(await pakshi(first, ["domain", "detach", one]));
    assert.deepEqual([left.main, left.others.length], [`https://${two}`, 1]);
  }

  const returned = await open(await pakshi(first, ["rollback"]));
  assert.equal(returned.buildId, extended.buildId);
  if (two) assert.equal(await returned.operate("vault/address"), `https://${two}`);
  await checkJobs(returned);
  const report = await pakshi(first, ["backup", join(directory.path, "backup")]);
  assert.partialDeepStrictEqual(JSON.parse(report), {
    files: { forms: 1, media: 2 },
    missing: [],
  });
} catch (error) {
  console.error(error);
  throw error;
} finally {
  await pakshi(first, ["destroy", "--confirm", name]);
}
await assert.rejects(pakshi(first, ["inspect"]), /No deployed site named/u);
console.log("The live deployment check passed.");
