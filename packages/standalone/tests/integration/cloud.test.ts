import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { workflowBundle, type ReleaseBuild } from "@repo/release-format";
import { attachHostname, deploy, destroy, detachHostname } from "@repo/standalone";

import { cloudflareAccount } from "./cloudflare.ts";
import { bundle, expireLease, instead, records, seal, target } from "./host.ts";

const config = { modules: [records({ bookings: { fields: { guest: { type: "text" } } } })] };
const publish = (name: string, build: ReleaseBuild["config"] = config) =>
  deploy({ ...bundle, mode: "simulated", settings: {}, build: seal(name, build) });
const page = async (path: string) => (await fetch("https://walks.team.workers.dev" + path)).text();
const refused = (text = "Refused by the test.") => new Response(text, { status: 400 });

async function deployed(context: TestContext) {
  const account = cloudflareAccount(context);
  await publish("calendar");
  return account;
}

await test("a refused release leaves the live site on the Runtime it had", async (context) => {
  const account = await deployed(context);
  const before = account.liveVersion("walks-runtime");
  const accept = account.interrupt(({ url }) =>
    new URL(url).pathname === "/schema/prepare"
      ? refused("Account north has an open payment.")
      : undefined,
  );
  await assert.rejects(publish("map"), /Account north has an open payment/u);
  accept();
  assert.equal(account.liveVersion("walks-runtime"), before);
  assert.match(
    await page("/api/ready"),
    new RegExp(`${seal("calendar", config).id}:.*:${before}$`, "u"),
  );
  await publish("map");
  assert.notEqual(account.liveVersion("walks-runtime"), before);
});

await test("the next deployment continues after one that stopped behind the promotion", async (context) => {
  const account = await deployed(context);
  let promoted = false;
  const reconnect = account.interrupt((request, path) => {
    promoted ||= path === "/workers/scripts/walks-runtime/deployments" && request.method === "POST";
    return promoted && path === "/workers/scripts/walks" && request.method === "PUT"
      ? Response.json(
          { success: false, errors: [{ code: 10000, message: "Lost" }] },
          { status: 403 },
        )
      : undefined;
  });
  await assert.rejects(publish("map"));
  assert.ok((await page("/api/ready")).startsWith(seal("calendar", config).id));
  reconnect();
  const release = await publish("map");
  assert.ok((await page("/api/ready")).startsWith(release.buildId));
});

await test("a deployment survives passing database faults, also after a change was stored", async (context) => {
  const account = cloudflareAccount(context);
  let refused = 0;
  let lost = 0;
  account.interrupt((_request, path) =>
    path.startsWith("/d1/database") && ++refused % 40 === 1
      ? Response.json({ success: false, errors: [{ code: 7500 }] }, { status: 500 })
      : undefined,
  );
  account.loseAnswers((path) => path.startsWith("/d1/database") && ++lost % 25 === 1);
  const release = await publish("calendar");
  assert.ok((await page("/api/ready")).startsWith(release.buildId));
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

await test("a deployment repairs a Runtime that was deleted, with its queues and workflows", async (context) => {
  const account = cloudflareAccount(context);
  const review = workflowBundle(
    "review",
    Buffer.from(`import { WorkflowEntrypoint } from "cloudflare:workers";
export class SiteWorkflow extends WorkflowEntrypoint { async run() {} }`),
  );
  const build = seal("calendar", config, { workflows: [review] });
  const publishAgain = () => deploy({ ...bundle, mode: "simulated", settings: {}, build });
  await publishAgain();
  account.scripts.delete("walks-runtime");
  // Cloudflare drops the consumers of a Worker that is deleted.
  for (const queue of account.queues.values()) queue.consumers = [];
  assert.ok(account.deadLinks().some((name) => name.startsWith("walks-workflow")));
  await publishAgain();
  assert.deepEqual(account.deadLinks(), []);
  assert.deepEqual(
    [...account.queues.values()].map(({ consumers }) => consumers.length),
    [1, 1],
  );
});

await test("a deployment replaces a Runtime that no longer answers", async (context) => {
  const account = await deployed(context);
  const broken = account.liveVersion("walks-runtime");
  account.interrupt((request, path) =>
    path === "walks-runtime.team.workers.dev" &&
    !request.headers.get("Cloudflare-Workers-Version-Overrides")
      ? new Response("Broken", { status: 500 })
      : undefined,
  );
  await publish("map");
  assert.notEqual(account.liveVersion("walks-runtime"), broken);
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

await test("a deployment that slept too long does not bring its Runtime back", async (context) => {
  const account = await deployed(context);
  instead(context, "/schema/prepare", async (send) => {
    const answer = await send();
    for (const { name, db } of account.databases.values())
      if (name === "walks-deploy") db.exec(expireLease);
    await publish("bravo");
    return answer;
  });
  await assert.rejects(publish("alpha"), /Another deployment has replaced this one/u);
  const [, , version] = (await page("/api/ready")).split(":");
  assert.equal(account.liveVersion("walks-runtime"), version);
  assert.ok((await page("/api/ready")).startsWith(seal("bravo", config).id));
});

await test("a deployment guesses nothing if Cloudflare does not say what visitors have", async (context) => {
  const account = await deployed(context);
  const before = account.liveVersion("walks-runtime");
  const answer = account.interrupt((_request, path) =>
    path === "/workers/scripts/walks/settings"
      ? Response.json({ success: false, errors: [{ code: 10013 }] }, { status: 500 })
      : undefined,
  );
  await assert.rejects(publish("map"), /which release visitors have, so nothing was changed/u);
  answer();
  assert.equal(account.liveVersion("walks-runtime"), before);
  await publish("map");
});

await test("a site whose upload went through is live, even if the answer was lost", async (context) => {
  const account = await deployed(context);
  account.loseAnswers((path, method) => method === "PUT" && path === "/workers/scripts/walks", 403);
  await assert.rejects(publish("map"), /The new release is live/u);
  account.loseAnswers(() => false);
  assert.ok((await page("/api/ready")).startsWith(seal("map", config).id));
  for (const { name, db } of account.databases.values())
    if (name === "walks-deploy")
      assert.deepEqual(
        db
          .prepare("SELECT status FROM releases")
          .all()
          .map(({ status }) => status),
        ["live", "live"],
      );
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
      await destroy(target);
      assert.deepEqual(account.names(), before);
    });
  }
});

await test("deleting a site removes everything it created", async (context) => {
  const report = context.mock.method(console, "error");
  const account = await deployed(context);
  account.attach("walks.example", "walks");
  await destroy(target);
  assert.deepEqual(account.names(), []);
  assert.deepEqual(account.domains, []);
  // It asks a database that it has just deleted nothing more.
  assert.deepEqual(report.mock.calls, []);
});
