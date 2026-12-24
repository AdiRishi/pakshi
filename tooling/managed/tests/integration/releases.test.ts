import assert from "node:assert/strict";
import { test } from "node:test";

import {
  expireLease,
  locker,
  outcome,
  seal,
  vault,
  writeLocker,
  writeVault,
} from "@repo/cloudflare-account";

import { installation, pakshiCloud } from "./cloud.ts";

const config = { modules: [vault] };
const change = (page: string) => ({
  build: seal(page, config),
  simulated: false,
  settings: { PAKSHI_VAULT_TOKEN: "key-" + page },
});
const id = (page: string) => seal(page, config).id;
const refused = () => new Response("Refused by the test.", { status: 400 });

await test("each project gets its own release, and only the Workers that visitors reach stay", async (context) => {
  const { deploy, live, uploaded, account } = await pakshiCloud(context, ["walks", "rides"]);
  writeVault();
  await deploy("rides", change("horses"));
  const rides = await live("rides");
  await deploy("walks", change("calendar"));
  const before = await live("walks");
  await deploy("walks", change("map"));
  const after = await live("walks");
  assert.deepEqual([before.build, after.build], [id("calendar"), id("map")]);
  assert.deepEqual([before.key, after.key], ["key-calendar", "key-map"]);
  assert.notEqual(before.runtime, after.runtime);
  const workers = uploaded("walks");
  assert.equal(workers.length, 2);
  assert.ok(workers.includes(after.runtime));
  assert.deepEqual(await live("rides"), rides);
  assert.equal(uploaded("rides").length, 2);
  assert.deepEqual(account.liveBinding(rides.runtime, "MODE"), "production");
  // A site that fills its queue must not hold up another site's jobs.
  assert.deepEqual([...account.queues.values()].map(({ name }) => name).toSorted(), [
    `${installation}-rides-jobs`,
    `${installation}-rides-jobs-dead`,
    `${installation}-walks-jobs`,
    `${installation}-walks-jobs-dead`,
  ]);
});

await test("a deployment that stops leaves a working site, and the next one goes through", async (context) => {
  const cloud = await pakshiCloud(context, ["walks"]);
  const { deploy, live, uploaded, account } = cloud;
  writeVault();
  await deploy("walks", change("first"));
  const first = await live("walks");
  const upload = () =>
    account.interrupt((request, path) =>
      request.method === "PUT" && path.includes("/scripts/walks-site-") ? refused() : undefined,
    );
  const answer = (part: string) =>
    cloud.interrupt(async (path, send) => (path.endsWith(part) ? refused() : send()));

  // Two refused releases in a row must not push out the pair that visitors still reach.
  for (const [step, stop] of [
    ["preparing the release", () => answer("/schema/prepare")],
    ["uploading the site", upload],
    ["switching", () => answer("/route")],
  ] as const) {
    const resume = stop();
    await assert.rejects(deploy("walks", change("second")), step);
    resume();
    assert.deepEqual(await live("walks"), first, step);
    assert.ok(uploaded("walks").includes(first.runtime), step);
  }

  const resume = answer("/schema/confirm");
  await assert.rejects(deploy("walks", change("second")));
  resume();
  assert.equal((await live("walks")).build, id("second"));

  // The switch goes through, but its answer is lost.
  let lost = 0;
  cloud.interrupt(async (path, send) => {
    const sent = await send();
    if (path.endsWith("/route") && sent.ok && !lost++) throw new Error("Connection lost");
    return sent;
  });
  const { deployment } = await deploy("walks", change("third"));
  assert.equal(lost > 0, true);
  const third = await live("walks");
  assert.deepEqual([third.build, third.key], [id("third"), "key-third"]);
  assert.equal((await cloud.control.current("walks")).route?.deployment, deployment);
  assert.equal(uploaded("walks").length, 2);
});

await test("a deployment that lost its place while it waited to switch never gets visitors", async (context) => {
  const cloud = await pakshiCloud(context, ["walks"]);
  const { deploy, live, account } = cloud;
  writeVault();
  await deploy("walks", change("calendar"));
  const before = await live("walks");
  let slept = false;
  cloud.interrupt(async (path, send) => {
    if (slept || !path.endsWith("/route")) return send();
    slept = true;
    cloud.record("walks").exec(expireLease);
    const resume = account.interrupt((request, path) =>
      request.method === "PUT" && path.includes("/scripts/walks-site-") ? refused() : undefined,
    );
    await assert.rejects(deploy("walks", change("bravo")));
    resume();
    return new Response("The new site does not answer yet.", { status: 503 });
  });
  assert.match(
    await outcome(deploy("walks", change("alpha"))),
    /took over this site while this one was paused/u,
  );
  assert.deepEqual(await live("walks"), before);
});

await test("a Runtime-only key stays with the live Runtime, and a refused one is forgotten", async (context) => {
  const cloud = await pakshiCloud(context, ["walks"]);
  const { deploy, live, account, record } = cloud;
  writeLocker();
  const ship = (page: string, settings: Record<string, string>) =>
    deploy("walks", { build: seal(page, { modules: [locker] }), simulated: false, settings });
  const key = async () => account.liveBinding((await live("walks")).runtime, "PAKSHI_LOCKER_KEY");
  await ship("one", { PAKSHI_LOCKER_KEY: "brass-key" });
  const resume = cloud.interrupt(async (path, send) =>
    path.endsWith("/route") ? refused() : send(),
  );
  await assert.rejects(ship("two", { PAKSHI_LOCKER_KEY: "bent-key" }));
  resume();
  await ship("three", {});
  assert.equal(await key(), "brass-key");
  await ship("four", { PAKSHI_LOCKER_KEY: "steel-key" });
  assert.equal(await key(), "steel-key");
  const saved = Buffer.from(record("walks").serialize());
  for (const value of ["brass-key", "bent-key", "steel-key"])
    assert.ok(!saved.includes(value), value);
});

await test("the deployment record keeps no secret in plain text", async (context) => {
  const { deploy, live, record } = await pakshiCloud(context, ["walks"]);
  writeVault();
  await deploy("walks", change("calendar"));
  const saved = record("walks")
    .prepare("SELECT body AS text FROM alchemy UNION ALL SELECT value FROM settings")
    .all();
  assert.ok(saved.length > 2);
  assert.doesNotMatch(JSON.stringify(saved), /key-calendar/u);
  // The next deployment can read it, although nobody gives the key again.
  await deploy("walks", { ...change("map"), settings: {} });
  assert.equal((await live("walks")).key, "key-calendar");
});
