import assert from "node:assert/strict";
import { readFileSync, rmSync, statSync } from "node:fs";
import { test, type TestContext } from "node:test";

import { workflowBundle, type ReleaseBuild } from "@repo/release-format";
import {
  addresses,
  attachHostname,
  deploy,
  destroy,
  detachHostname,
  readStandalone,
  readStatus,
  rollback,
} from "@repo/standalone";
import * as Schema from "effect/Schema";

import { cloudflareAccount } from "./cloudflare.ts";
import { bundle, records, seal, target, vault, writeVault } from "./host.ts";

/** A definition of 20 kB, which is four times what one variable can hold. */
const fields = Object.fromEntries(
  Array.from({ length: 70 }, (_, number) => [
    "question" + number,
    { type: "text", label: `Question ${number} on the page where guests book a guided walk` },
  ]),
);
const config = {
  modules: [records({ bookings: { fields }, enquiries: { fields }, reviews: { fields } })],
};
const publish = (name: string, build: ReleaseBuild["config"] = config) =>
  deploy({ ...bundle, simulated: true, settings: {}, build: seal(name, build) });
const page = async (path: string) => (await fetch("https://walks.team.workers.dev" + path)).text();
const refused = (text = "Refused by the test.") => new Response(text, { status: 400 });

const readAccess = Schema.decodeUnknownSync(
  Schema.Struct({ staff: Schema.String, headerFile: Schema.String, mode: Schema.String }),
);

async function deployed(context: TestContext) {
  const account = cloudflareAccount(context);
  await publish("calendar");
  return account;
}

const lost = () =>
  Response.json({ success: false, errors: [{ code: 10000, message: "Lost" }] }, { status: 403 });
const versions = "/workers/scripts/walks-runtime/deployments";
const pages = "/workers/scripts/walks";

await test("a deployment that stops leaves a working site, and the next one goes through", async (context) => {
  const account = cloudflareAccount(context);
  writeVault();
  const vaulted = { modules: [vault] };
  const attempt = (name: string) =>
    deploy({
      ...bundle,
      simulated: false,
      settings: { PAKSHI_VAULT_TOKEN: "key-" + name },
      build: seal(name, vaulted),
    });
  const builds = new Map<string, string>();
  const live = async () => ({
    page: builds.get((await page("/api/ready")).split(":")[0] ?? ""),
    key: account.liveBinding("walks-runtime", "PAKSHI_VAULT_TOKEN"),
  });
  await attempt("first");
  builds.set(seal("first", vaulted).id, "first");
  let expected = await live();
  assert.deepEqual(expected, { page: "first", key: "key-first" });

  let posts = 0;
  const stops = [
    {
      step: "asking which release is live",
      answers: (_: Request, path: string) => path === pages + "/settings",
      error: /which release visitors have, so nothing was changed/u,
    },
    {
      step: "preparing the release",
      answers: ({ url }: Request) => url.endsWith("/schema/prepare"),
      answer: () => refused("Account north has an open payment."),
      error: /Account north has an open payment/u,
    },
    {
      step: "giving the new Runtime its traffic",
      // The first request adds the version without traffic.
      answers: ({ method }: Request, path: string) =>
        path === versions && method === "POST" && ++posts === 2,
      error: /10000/u,
    },
    {
      step: "replacing the pages",
      answers: ({ method }: Request, path: string) => path === pages && method === "PUT",
      error: /Lost/u,
      changes: ["key"],
    },
    {
      step: "hearing that the pages were replaced",
      loses: (path: string, method: string) => path === pages && method === "PUT",
      error: /The new release is live/u,
      changes: ["key", "page"],
    },
  ];
  for (const {
    step,
    answers = () => false,
    answer = lost,
    loses = () => false,
    error,
    changes = [],
  } of stops)
    await context.test(step, async () => {
      const name = step.replaceAll(" ", "-");
      builds.set(seal(name, vaulted).id, name);
      const settle = account.interrupt((request, path) =>
        answers(request, path) ? answer() : undefined,
      );
      account.loseAnswers(loses, 403);
      await assert.rejects(attempt(name), error);
      settle();
      account.loseAnswers(() => false);
      expected = {
        page: changes.includes("page") ? name : expected.page,
        key: changes.includes("key") ? "key-" + name : expected.key,
      };
      assert.deepEqual(await live(), expected);
    });
  builds.set(seal("last", vaulted).id, "last");
  await attempt("last");
  assert.deepEqual(await live(), { page: "last", key: "key-last" });
});

await test("a deployment gets past lost answers of the database, or says to run it again", async (context) => {
  const account = cloudflareAccount(context);
  const once = (happens: () => boolean) => {
    let left = 1;
    return () => happens() && left-- > 0;
  };
  // Alchemy asks again, and then finds a database that it doesn't recognise as its own.
  const created = once(() => account.names().includes("walks-data"));
  account.loseAnswers((path) => path === "/d1/database" && created());
  await assert.rejects(publish("calendar"), /Run the command again/u);

  const busy = once(() => true);
  account.interrupt((_request, path) =>
    path === "/d1/database" && busy()
      ? Response.json({ success: false, errors: [{ code: 7429 }] }, { status: 429 })
      : undefined,
  );
  const [record] = [...account.databases.values()].filter(({ name }) => name === "walks-deploy");
  const recorded = once(() => record?.db.prepare("SELECT 1 FROM releases").get() !== undefined);
  account.loseAnswers((path) => path.endsWith("/query") && recorded());
  const release = await publish("calendar");
  assert.ok((await page("/api/ready")).startsWith(release.buildId));
  assert.ok(!busy() && !recorded());
});

await test("pages are not replaced while they still reach the previous Runtime", async (context) => {
  const account = await deployed(context);
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const answer = await page("/api/ready");
  const settle = account.interrupt((request, path) => {
    if (path !== "walks.team.workers.dev" || !request.url.endsWith("/api/ready")) return undefined;
    context.mock.timers.tick(5000);
    return new Response(answer);
  });
  await assert.rejects(
    publish("map"),
    /still reaches the previous Runtime.*Run the command again/su,
  );
  settle();
  assert.equal(await page("/api/ready").then((text) => text.split(":")[0]), answer.split(":")[0]);
});

const review = workflowBundle(
  "review",
  Buffer.from(`import { WorkflowEntrypoint } from "cloudflare:workers";
export class SiteWorkflow extends WorkflowEntrypoint { async run() {} }`),
);

await test("a deployment repairs a Runtime that was deleted, with its queues and workflows", async (context) => {
  const account = cloudflareAccount(context);
  const build = seal("calendar", config, { workflows: [review] });
  const publishAgain = () => deploy({ ...bundle, simulated: true, settings: {}, build });
  /** How much traffic each new Runtime has while the release is checked. */
  const traffic: (number | undefined)[] = [];
  const watch = ({ url, headers }: Request) => {
    if (!url.endsWith("/schema/prepare")) return undefined;
    const split = account.scripts.get("walks-runtime")?.split;
    const version = headers.get("X-Pakshi-Version");
    traffic.push(split?.find(({ version_id }) => version_id === version)?.percentage);
    return undefined;
  };
  account.interrupt(watch);
  await publishAgain();
  // Alchemy asks for a missing Worker again after 1, 2, 4 and 8 seconds before it makes a new one.
  const wait = globalThis.setTimeout;
  context.mock.method(globalThis, "setTimeout", (run: () => void, delay = 0, ...rest: []) =>
    wait(run, [1000, 2000, 4000, 8000].includes(Math.round(delay)) ? 10 : delay, ...rest),
  );
  account.scripts.delete("walks-runtime");
  // Cloudflare drops the consumers of a Worker that is deleted.
  for (const queue of account.queues.values()) queue.consumers = [];
  assert.ok(account.deadLinks().some((name) => name.startsWith("walks-workflow")));
  // Cloudflare can refuse a queue although the site is up already. Then no job would ever run.
  const settle = account.interrupt((request, path) =>
    request.method === "POST" && path.endsWith("/consumers") ? lost() : watch(request),
  );
  await assert.rejects(publishAgain(), /Run the command again/u);
  // Neither the first Runtime nor its replacement was live before it had been checked.
  assert.deepEqual(traffic, [0, 0]);
  settle();
  await publishAgain();
  assert.deepEqual(account.deadLinks(), []);
  assert.deepEqual(
    [...account.queues.values()].map(({ consumers }) => consumers.length),
    [1, 1],
  );
});

await test("a release counts as live although a Worker it replaced could not be deleted", async (context) => {
  const account = cloudflareAccount(context);
  const workflows = () => [...account.scripts.keys()].filter((name) => name.includes("workflow"));
  const refuse = (answers: (request: Request) => boolean, answer = lost) =>
    account.interrupt((request) => (answers(request) ? answer() : undefined));
  const accept = refuse(({ url }) => url.endsWith("/schema/prepare"), refused);
  const first = { ...bundle, simulated: true, settings: {} } as const;
  await assert.rejects(
    deploy({ ...first, build: seal("calendar", config, { workflows: [review] }) }),
    /Refused/u,
  );
  accept();
  const kept = workflows();
  assert.equal(kept.length, 1);

  const allow = refuse(({ method }) => method === "DELETE");
  const release = await publish("map");
  assert.ok((await page("/api/ready")).startsWith(release.buildId));
  assert.equal(release.runtimeVersion, account.liveVersion("walks-runtime"));
  assert.deepEqual(workflows(), kept);
  // The other commands work on it, and don't ask to finish the deployment first.
  assert.equal((await addresses(target)).main, "https://walks.team.workers.dev");
  allow();
  await publish("list");
  assert.deepEqual(workflows(), []);
});

await test("deployments keep every hostname, and detaching one leaves the others", async (context) => {
  const account = await deployed(context);
  await attachHostname({ ...target, hostname: "walks.example" });
  account.attach("www.walks.example", "walks");
  const { main, otherAddresses } = await publish("map");
  assert.equal(main, "https://walks.example");
  assert.deepEqual(otherAddresses, ["https://www.walks.example", "https://walks.team.workers.dev"]);
  account.attach("tickets.walks.example", "tickets");
  await assert.rejects(
    attachHostname({ ...target, hostname: "tickets.walks.example" }),
    /Worker tickets already uses/u,
  );
  await assert.rejects(detachHostname({ ...target, hostname: "walks.example" }), /main address/u);
  await detachHostname({ ...target, hostname: "www.walks.example" });
  assert.deepEqual(
    account.domains.map(({ hostname }) => hostname),
    ["walks.example", "tickets.walks.example"],
  );
});

await test("a refused deployment never puts the placeholder over a site that visitors reached", async (context) => {
  const account = cloudflareAccount(context);
  const accept = account.interrupt((request, path) =>
    path === "walks-runtime.team.workers.dev" && request.url.endsWith("/schema/confirm")
      ? refused()
      : undefined,
  );
  await assert.rejects(publish("calendar"), /Refused/u);
  accept();
  account.interrupt((_request, path) =>
    path === "walks-runtime.team.workers.dev" ? refused() : undefined,
  );
  await assert.rejects(publish("map"), /Refused/u);
  assert.equal(await page("/"), "page");
});

await test("a deployment and a deletion refuse a database that is not Pakshi's", async (context) => {
  const account = cloudflareAccount(context);
  const uuid = account.createDatabase("walks-deploy");
  const db = account.databases.get(uuid)?.db;
  // Nothing says whose an empty one is, so only a deployment may take it.
  await assert.rejects(destroy(target), /walks-deploy does not belong to Pakshi/u);
  db?.exec("CREATE TABLE invoices (id TEXT) STRICT; CREATE TABLE releases (id TEXT) STRICT");
  await assert.rejects(publish("calendar"), /walks-deploy does not belong to Pakshi/u);
  await assert.rejects(destroy(target), /walks-deploy does not belong to Pakshi/u);
  assert.deepEqual(account.names(), ["walks-deploy"]);
});

await test("a name that is taken stops the first deployment, and deleting the attempt leaves nothing", async (context) => {
  for (const taken of ["bucket", "Worker"]) {
    await context.test(taken, async (inner) => {
      const account = cloudflareAccount(inner);
      if (taken === "bucket") account.buckets.set("walks-files", new Map());
      else
        account.scripts.set("walks-runtime", {
          id: "someone-else",
          links: [],
          versions: new Map([["one", { bindings: [], tags: [] }]]),
          split: [{ version_id: "one", percentage: 100 }],
        });
      const before = account.names();
      await assert.rejects(publish("calendar"), (error) => {
        assert.match(String(error), /Choose another name/u);
        assert.doesNotMatch(String(error), /--adopt/u);
        return true;
      });
      await assert.rejects(readStatus(target), /Deploy it again, or delete what exists/u);
      await destroy(target);
      assert.deepEqual(account.names(), before);
    });
  }
});

await test("inspect gives a new checkout the staff credential", async (context) => {
  cloudflareAccount(context);
  const { headerFile } = await publish("calendar");
  const header = readFileSync(headerFile, "utf8");
  rmSync(headerFile);
  const access = readAccess(await readStandalone(target, { action: "inspect" }));
  assert.equal(access.staff, "https://walks-runtime.team.workers.dev/");
  assert.equal(readFileSync(access.headerFile, "utf8"), header);
  assert.equal(statSync(access.headerFile).mode & 0o777, 0o600);
});

await test("the first deployment decides whether a site is a test site", async (context) => {
  cloudflareAccount(context);
  const send = (page: string, simulated: boolean) =>
    deploy({ ...bundle, simulated, settings: {}, build: seal(page, config) });
  const mode = async () => readAccess(await readStandalone(target, { action: "inspect" })).mode;
  await send("calendar", true);
  await send("map", false);
  assert.equal(await mode(), "simulated");
  await rollback({ ...bundle, settings: {} });
  assert.equal(await mode(), "simulated");
  await destroy(target);
  await send("calendar", false);
  await assert.rejects(send("map", true), /a name of its own/u);
  assert.equal(await mode(), "production");
});

await test("deleting a site removes everything it created", async (context) => {
  const account = await deployed(context);
  const report = context.mock.method(console, "error");
  account.attach("walks.example", "walks");
  await destroy(target);
  assert.deepEqual(account.names(), []);
  assert.deepEqual(account.domains, []);
  // It asks a database that it has just deleted nothing more.
  assert.deepEqual(report.mock.calls, []);
});
