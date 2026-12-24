import assert from "node:assert/strict";
import { once } from "node:events";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { projectService } from "@repo/cloud-releases";
import { bundle, email, forms, media, seal } from "@repo/cloudflare-account";
import { encodeBuild } from "@repo/release-format";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { installation, pakshiCloud } from "./cloud.ts";

const parse = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.JsonObject));

/** The release service of one project, as its container runs it. */
async function releaseService(context: TestContext, project: string, others: string[] = []) {
  const cloud = await pakshiCloud(context, [project, ...others]);
  const { url, operatorToken, projectKey, ...installation } = cloud.installed;
  const service = projectService(
    {
      PROJECT: project,
      CONTROL_URL: url,
      CLOUDFLARE_API_TOKEN: "token",
      OPERATOR_TOKEN: Redacted.value(operatorToken),
      PROJECT_KEY: Redacted.value(projectKey),
      INSTALLATION: JSON.stringify(installation),
    },
    bundle.runtimeSource,
  );
  service.server.listen(0, "127.0.0.1");
  await once(service.server, "listening");
  context.after(() => service.close());
  const address = service.server.address();
  assert(address instanceof Object);
  const { port } = address;
  /** Returns every line of an answer. */
  async function ask(path: string, init?: RequestInit) {
    const response = await fetch(`http://127.0.0.1:${port}/${path}`, init);
    return (await response.text())
      .split("\n")
      .filter(Boolean)
      .map((line) => parse(line));
  }
  return {
    ...cloud,
    ask,
    destroy: () =>
      ask("deletion", { method: "POST", body: JSON.stringify({ by: "operator", operator: true }) }),
    send: (command: Schema.JsonObject, build: Uint8Array = new Uint8Array()) =>
      ask("deployments", {
        method: "POST",
        body: Buffer.concat([Buffer.from(JSON.stringify(command) + "\n"), build]),
      }),
  };
}

await test("a customer deploys a build, deploys another and goes back, and keeps their settings", async (context) => {
  const { send, live, installed } = await releaseService(context, "walks");
  const [first, second] = ["calendar", "map"].map((page) => seal(page, { modules: [email] }));
  assert(first && second);
  const deploy = (build: typeof first, settings: Record<string, string>) =>
    send({ command: "deploy", simulated: false, settings }, encodeBuild(build));

  const refused = await deploy(first, {});
  assert.match(JSON.stringify(refused.at(-1)), /"error":"[^"]*PAKSHI_EMAIL_FROM/u);
  const lines = await deploy(first, { PAKSHI_EMAIL_FROM: "club@example.com" });
  assert.ok(lines.some((line) => line.progress === "Uploading the Runtime."));
  assert.partialDeepStrictEqual(lines.at(-1), {
    result: {
      project: "walks",
      buildId: first.id,
      site: "https://" + installed.address.replace("*", "walks") + "/",
      studio: installed.url + "/projects/walks/staff/studio/",
    },
  });
  await deploy(second, {});
  assert.equal((await live("walks")).build, second.id);
  await send({ command: "rollback", settings: {} });
  assert.equal((await live("walks")).build, first.id);
});

await test("a customer learns what an unexpected failure left behind, and nothing about the host", async (context) => {
  context.mock.method(console, "error", () => {});
  const { send, live, account, ...cloud } = await releaseService(context, "walks");
  const deploy = async (page: string) => {
    const build = seal(page, { modules: [media] });
    const lines = await send(
      { command: "deploy", simulated: true, settings: {} },
      encodeBuild(build),
    );
    return { id: build.id, answer: JSON.stringify(lines.at(-1)) };
  };
  const fail = (code: number, message: string) =>
    account.interrupt((request, path) =>
      request.method === "PUT" && path.includes("/scripts/walks-runtime-")
        ? Response.json({ success: false, errors: [{ code, message }] }, { status: 400 })
        : undefined,
    );
  let resume = fail(10999, "Namespace runtimes of account 0123 is broken.");
  const hidden = await deploy("map");
  assert.match(hidden.answer, /"error":"The release service failed/u);
  assert.doesNotMatch(hidden.answer, /0123/u);
  resume();
  // This one is about the customer's own code.
  resume = fail(10021, "Uncaught TypeError: plan is not a function");
  assert.match((await deploy("map")).answer, /plan is not a function/u);
  resume();

  let refused = 0;
  resume = cloud.interrupt(async (path, answer) =>
    path.endsWith("/schema/confirm") && !refused++
      ? new Response("Refused.", { status: 400 })
      : answer(),
  );
  const switched = await deploy("map");
  resume();
  assert.match(switched.answer, /The new release is live/u);
  assert.equal((await live("walks")).build, switched.id);
});

await test("a customer inspects a live project, without the names that Cloud gives its resources", async (context) => {
  const { send, ask, installed } = await releaseService(context, "walks");
  assert.deepEqual(await ask("inspection"), [{ error: "Deploy the project first." }]);
  const build = seal("calendar", { modules: [forms()] });
  await send({ command: "deploy", simulated: true, settings: {} }, encodeBuild(build));
  const [report] = await ask("inspection");
  assert.partialDeepStrictEqual(report, {
    result: {
      identity: { host: "managed", project: "walks", deployment: 1 },
      buildId: build.id,
      pendingEmails: null,
      mode: "simulated",
      staff: installed.url + "/projects/walks/staff/",
    },
  });
  const main = "https://" + installed.address.replace("*", "walks");
  assert.deepEqual(await ask("domains"), [{ result: { main, others: [] } }]);
  const detach = JSON.stringify({ action: "detach", hostname: "www.club.example" });
  const [refused] = await ask("domains", { method: "POST", body: detach });
  assert.deepEqual(refused, { error: "www.club.example is not attached to this site." });
});

await test("a deletion that stops anywhere goes on, and leaves nothing of the project but its name", async (context) => {
  const service = await releaseService(context, "walks", ["walks-2"]);
  const { send, destroy, deploy, visit, account, control } = service;
  const build = seal("calendar", { modules: [media] });
  await deploy("walks-2", { build, simulated: true, settings: {} });
  const bucket = (name: string) => account.buckets.get(name) ?? assert.fail(name);
  const code = bucket("workflow-code");
  code.set(`workflows/${installation}-walks-2/plan.mjs`, new Uint8Array(1));
  const left = () => [...account.names(), ...bucket("releases").keys(), ...code.keys()];
  const others = left();
  await send({ command: "deploy", simulated: true, settings: {} }, encodeBuild(build));
  code.set(`workflows/${installation}-walks/plan.mjs`, new Uint8Array(1));
  bucket(installation + "-walks-files").set("media/photo.png", new Uint8Array(1));
  const run = "9b2f0c5e-6f0e-4d59-8a55-0d1f0c3b7a11";
  service.data("walks").exec(`CREATE TABLE workflow_runs (id TEXT, environment TEXT, status TEXT);
    INSERT INTO workflow_runs VALUES ('${run}', '${installation}-walks', 'waiting')`);
  // Its upload timed out, and arrived after the deployment had given up.
  const [late] = [...account.scripts].filter(([name]) => name.startsWith("walks-site-"));
  assert(late);
  account.scripts.set("walks-site-0123456789ab", late[1]);

  const failure = () => new Response("Stopped by the test.", { status: 400 });
  const calls = ["/projects/walks", "/domains", "/runs", "/deletion"];
  const ended: string[] = [];
  service.interrupt(async (path, answer, body) => {
    if (calls[0] !== undefined && path.endsWith(calls[0])) {
      calls.shift();
      return failure();
    }
    if (!path.endsWith("/runs")) return answer();
    ended.push(body);
    return new Response(null, { status: 204 });
  });
  const requests = [/^\/queues\//u, /-files$/u, /scripts$/u, /workflow-code\/objects$/u];
  account.interrupt(({ method }, path) => {
    const [next] = requests;
    if (!next?.test(path) || (method === "GET" && !/scripts$|objects$/u.test(path))) return;
    requests.shift();
    return failure();
  });
  let tries = 0;
  for (let last = {}; !("result" in last); tries++) {
    assert.ok(tries < 12);
    last = (await destroy()).at(-1) ?? {};
    // Only the first try stopped before it could take the site offline.
    assert.equal((await visit("walks", "/")).status, tries ? 404 : 200);
  }
  assert.deepEqual([calls, requests], [[], []]);
  assert.deepEqual(ended, [JSON.stringify([run])]);
  // The upload of a deployment that began before can end only now.
  const upload = { command: "deploy", simulated: true, settings: {} };
  assert.deepEqual(await send(upload, encodeBuild(build)), [{ error: "walks is being deleted." }]);
  assert.deepEqual(left(), others);
  assert.equal((await visit("walks-2", "/")).status, 200);
  await assert.rejects(control.current("walks"), /walks was deleted/u);
});

await test("a first deployment that is switching can't bring a deleted site back", async (context) => {
  const service = await releaseService(context, "walks");
  const { send, destroy, visit, account, control } = service;
  const answer = account.visit;
  let deletion: ReturnType<typeof destroy> | undefined;
  // The control Worker has let the switch in, and asks the new site whether it works.
  account.visit = async (name, request) => {
    if (!deletion && name.startsWith("walks-site-")) {
      deletion = destroy();
      while (await control.current("walks").catch(() => null)) await sleep(20);
    }
    return answer(name, request);
  };
  const seen: number[] = [];
  service.interrupt(async (path, send) => {
    if (path.endsWith("/domains")) seen.push((await visit("walks", "/")).status);
    return send();
  });
  const build = encodeBuild(seal("calendar", { modules: [media] }));
  await send({ command: "deploy", simulated: true, settings: {} }, build);
  assert.deepEqual((await deletion)?.at(-1), { result: { project: "walks" } });
  assert.deepEqual(seen, [404]);
});
