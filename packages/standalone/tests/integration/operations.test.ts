import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import {
  addresses,
  attachHostname,
  chooseMainHostname,
  destroy,
  detachHostname,
  pull,
  readStandalone,
  readStatus,
  resetStaffPassword,
  rollback,
} from "@repo/standalone";
import * as Schema from "effect/Schema";

import {
  account,
  address,
  answer,
  bundle,
  calendar,
  forms,
  interrupted,
  onEachHost,
  seal,
  target,
  vault,
  writeAddress,
  writeVault,
} from "./host.ts";

const readAccess = Schema.decodeUnknownSync(
  Schema.Struct({ staff: Schema.String, headerFile: Schema.String }),
);
const readStatement = Schema.decodeUnknownSync(
  Schema.Struct({ sql: Schema.String, params: Schema.Array(Schema.String) }),
);
const readToken = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.String }));
const content = calendar({
  walks: { publishing: true, fields: { title: { type: "text", localized: true } } },
});

await onEachHost(
  "a rollback deploys the earlier build and keeps changes made since",
  async (context, account) => {
    const { publish, page, operate, open } = await account(context);
    await assert.rejects(
      rollback({ ...bundle, settings: {} }, open),
      /No deployed site named walks/u,
    );
    const first = await publish(seal("calendar", { modules: [forms()] }));
    await assert.rejects(rollback({ ...bundle, settings: {} }, open), /earlier build/u);
    await publish(seal("map", { modules: [forms(), content] }));
    await operate("forms/setRetention", { form: "walk", days: 30, previous: null });
    await assert.rejects(
      rollback({ ...bundle, settings: {}, buildId: "f".repeat(64) }, open),
      /earlier build/u,
    );
    await assert.rejects(
      rollback({ ...bundle, settings: {} }, interrupted(open, "after the switch")),
      /Connection lost/u,
    );
    const restored = await rollback({ ...bundle, settings: {} }, open);
    assert.equal(restored.buildId, first.buildId);
    assert.equal(await page(), "calendar");
    assert.equal(await page("/assets/map-Xb6x2vDt.js"), 'console.log("map")');
    assert.equal(
      (await operate("content/list", { collection: "walks", locale: "en" })).status,
      404,
    );
    assert.deepEqual(await (await operate("forms/retention", { form: "walk" })).json(), {
      days: 30,
    });
  },
);

await onEachHost(
  "a rollback after an interrupted deployment returns to the last confirmed build",
  async (context, account) => {
    const { publish, page, open } = await account(context);
    await publish(seal("calendar", { modules: [forms()] }));
    await publish(seal("map", { modules: [forms()] }));
    await assert.rejects(
      publish(
        seal("list", { modules: [forms()] }),
        "simulated",
        interrupted(open, "after the switch"),
      ),
      /Connection lost/u,
    );
    await rollback({ ...bundle, settings: {} }, open);
    assert.equal(await page(), "map");
  },
);

await test("another developer gets the source that visitors see, also while a deployment is unfinished", async (context) => {
  const { publish, open } = await account(context);
  const live = await publish(seal("calendar", { modules: [forms()] }));
  const lost = (step: "before the switch" | "after the switch") =>
    assert.rejects(
      publish(seal("map", { modules: [forms()] }), "simulated", interrupted(open, step)),
      /Connection lost/u,
    );
  await lost("before the switch");
  mkdirSync("empty");
  assert.deepEqual(await pull({ ...target, folder: "empty" }, open), { buildId: live.buildId });
  assert.equal(readFileSync("empty/src/index.ts", "utf8"), "calendar");
  await assert.rejects(pull({ ...target, folder: "empty" }, open), /empty is not empty/u);
  await lost("after the switch");
  await pull({ ...target, folder: "work/walks" }, open);
  assert.equal(readFileSync("work/walks/src/index.ts", "utf8"), "map");
});

await test("a site keeps several hostnames and one main address through deployments", async (context) => {
  const { publish, open, site, operate } = await account(context);
  const change = (hostname: string) => ({ ...target, hostname });
  writeAddress();
  const build = seal("calendar", { modules: [address] });
  await publish(build);
  assert.deepEqual(await addresses(target, open), { main: site, others: [] });
  assert.throws(() => attachHostname(change("walks.workers.dev"), open), /custom domain/u);
  answer(context, ["walks.example", "www.walks.example"]);
  await attachHostname(change("Walks.Example"), open);
  const attached = await attachHostname(change("www.walks.example"), open);
  assert.deepEqual(attached, {
    main: "https://walks.example",
    others: ["https://www.walks.example", site],
  });
  assert.equal((await publish(seal("map", { modules: [address] }))).main, "https://walks.example");
  assert.equal(await (await operate("address/show")).json(), "https://walks.example");
  assert.equal((await rollback({ ...bundle, settings: {} }, open)).main, "https://walks.example");
  await assert.rejects(
    detachHostname(change("walks.example"), open),
    /main address.*choose: www\.walks\.example, localhost/su,
  );
  await chooseMainHostname(change("www.walks.example"), open);
  assert.deepEqual(await detachHostname(change("walks.example"), open), {
    main: "https://www.walks.example",
    others: [site],
  });
  await assert.rejects(chooseMainHostname(change("walks.example"), open), /Attach walks\.example/u);
});

await test("nothing asks for a new hostname before its name servers know it", async (context) => {
  const { publish, open } = await account(context);
  await publish(seal("calendar", { modules: [forms()] }));
  let known = false;
  const early: string[] = [];
  const send = globalThis.fetch;
  context.mock.method(globalThis, "fetch", (async (input, init) => {
    const { hostname } = new URL(input instanceof Request ? input.url : input);
    if (hostname !== "walks.example") return send(input, init);
    if (!known) early.push(hostname);
    return new Response("ready");
  }) satisfies typeof fetch);
  let asked = 0;
  const slow = async (site: typeof target) => {
    const host = await open(site);
    const published = async () => (known = ++asked === 3);
    return { ...host, hostnames: { ...host.hostnames, published } };
  };
  const { main } = await attachHostname({ ...target, hostname: "walks.example" }, slow);
  assert.equal(main, "https://walks.example");
  assert.deepEqual(early, []);
});

await test("status tells the operator what the live site needs", async (context) => {
  const { publish, open } = await account(context);
  writeVault();
  const build = seal("calendar", { modules: [vault] });
  await publish(build, { PAKSHI_VAULT_TOKEN: "key-one" });
  assert.deepEqual(await readStatus(target, open), []);
  await publish(build, { PAKSHI_VAULT_TOKEN: "key-expired" });
  assert.deepEqual(await readStatus(target, open), [
    { module: "vault", for: "operator", message: "Renew PAKSHI_VAULT_TOKEN." },
  ]);
});

await test("inspect lets a new checkout use the staff API", async (context) => {
  const { publish, open } = await account(context);
  const { databaseId } = await publish(seal("calendar", { modules: [forms()] }));
  {
    // A database on this machine has no ID that Cloudflare would accept.
    using record = new DatabaseSync("deploy.sqlite");
    record
      .prepare(
        "UPDATE alchemy SET body = replace(body, ?, ?) WHERE key LIKE '%__stack_output__.json'",
      )
      .run(databaseId, randomUUID());
  }
  rmSync(".pakshi/deployments", { recursive: true });
  const host = await open(target);
  const send = globalThis.fetch;
  // The report reads the site's database through Cloudflare's API.
  context.mock.method(globalThis, "fetch", (async (input, init) => {
    const { hostname } = new URL(input instanceof Request ? input.url : input);
    if (hostname !== "api.cloudflare.com") return send(input, init);
    const { sql, params } = readStatement(await new Request(input, init).json());
    const results = await host.query("walks-data")(sql, ...params);
    return Response.json({ success: true, result: [{ success: true, results }] });
  }) satisfies typeof fetch);
  const { staff, headerFile } = readAccess(
    await readStandalone(target, { action: "inspect" }, open),
  );
  assert.equal(statSync(headerFile).mode & 0o777, 0o600);
  const [name = "", value = ""] = readFileSync(headerFile, "utf8").split(": ");
  const modules = new URL("modules", staff);
  assert.equal((await fetch(modules)).status, 401);
  assert.equal((await fetch(modules, { headers: { [name]: value } })).status, 200);
});

await test("a password reset saves a private link for a staff member", async (context) => {
  const { publish, open, staff, staffApi } = await account(context);
  await publish(seal("calendar", { modules: [forms()] }));
  const member = { ...target, email: "ada@example.com" };
  await assert.rejects(resetStaffPassword(member, open), /current Studio member/u);
  const invited = await staffApi("/bootstrap", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: member.email }),
  });
  const { token } = readToken(await invited.json());
  const accepted = await fetch(staff + "/invitations/accept", {
    method: "POST",
    headers: { origin: staff, "Content-Type": "application/json" },
    body: JSON.stringify({ token, name: "Ada", password: "a long enough password" }),
  });
  assert.ok(accepted.ok, await accepted.text());
  const { resetFile } = await resetStaffPassword(member, open);
  assert.equal(statSync(resetFile).mode & 0o777, 0o600);
  const link = new URL(readFileSync(resetFile, "utf8").trim());
  assert.equal(link.origin + link.pathname, staff + "/studio/");
  assert.match(link.hash, /^#reset=.+/u);
});

await test("destroying a site deletes its data and forgets the name", async (context) => {
  const { publish, open, site, operate } = await account(context);
  await publish(seal("calendar", { modules: [forms()] }));
  await operate("forms/setRetention", { form: "walk", days: 30, previous: null });
  await destroy(target, open);
  await assert.rejects(fetch(site));
  await assert.rejects(destroy(target, open), /No deployed site named walks/u);
  const again = await publish(seal("calendar", { modules: [forms()] }));
  assert.equal(again.deployment, 1);
  assert.deepEqual(await (await operate("forms/retention", { form: "walk" })).json(), {
    days: null,
  });
});
