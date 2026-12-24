import assert from "node:assert/strict";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";

import {
  address,
  bundle,
  calendar,
  forms,
  seal,
  target,
  vault,
  writeAddress,
  writeVault,
} from "@repo/cloudflare-account";
import {
  addresses,
  attachHostname,
  chooseMainHostname,
  detachHostname,
  pull,
  readStatus,
  resetStaffPassword,
  rollback,
} from "@repo/standalone";
import * as Schema from "effect/Schema";

import { account, answer, interrupted } from "./host.ts";

const readToken = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.String }));
const content = calendar({
  walks: { publishing: true, fields: { title: { type: "text", localized: true } } },
});

await test("a rollback returns to the last confirmed build, and keeps changes made since", async (context) => {
  const { publish, page, operate, open } = await account(context);
  const back = (host = open, buildId?: string) =>
    rollback({ ...bundle, settings: {}, buildId }, host);
  const lost = interrupted(open, "after the switch");
  const first = await publish(seal("calendar", { modules: [forms()] }));
  await assert.rejects(back(), /earlier build/u);
  await publish(seal("map", { modules: [forms(), content] }));
  await operate("forms/setRetention", { form: "walk", days: 30, previous: null });
  await assert.rejects(back(open, "f".repeat(64)), /earlier build/u);
  await assert.rejects(back(lost), /Connection lost/u);
  assert.equal((await back()).buildId, first.buildId);
  assert.equal(await page(), "calendar");
  assert.equal(await page("/assets/map-Xb6x2vDt.js"), 'console.log("map")');
  assert.equal((await operate("content/config")).status, 404);
  assert.deepEqual(await (await operate("forms/retention", { form: "walk" })).json(), { days: 30 });

  const next = seal("list", { modules: [forms()] });
  await assert.rejects(publish(next, "simulated", lost), /Connection lost/u);
  assert.equal(await page(), "list");
  assert.equal((await back()).buildId, first.buildId);
});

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

await test("links use the main hostname, also after a deployment", async (context) => {
  const { publish, open, site, operate } = await account(context);
  const change = (hostname: string) => ({ ...target, hostname });
  const linked = async () => (await operate("address/show")).json();
  writeAddress();
  await publish(seal("calendar", { modules: [address] }));
  assert.throws(() => attachHostname(change("walks.workers.dev"), open), /custom domain/u);
  answer(context, site, ["walks.example", "www.walks.example"]);
  await attachHostname(change("Walks.Example"), open);
  await attachHostname(change("www.walks.example"), open);
  assert.equal((await publish(seal("map", { modules: [address] }))).main, "https://walks.example");
  assert.equal(await linked(), "https://walks.example");
  await chooseMainHostname(change("www.walks.example"), open);
  assert.deepEqual(await detachHostname(change("walks.example"), open), {
    main: "https://www.walks.example",
    others: [site],
  });
  await assert.rejects(chooseMainHostname(change("walks.example"), open), /Attach walks\.example/u);
});

await test("a hostname that still shows another site can't become the main one", async (context) => {
  const { publish, open, site } = await account(context);
  await publish(seal("calendar", { modules: [forms()] }));
  const hostname = "walks.example";
  await (await open(target)).hostnames.attach(hostname);
  const send = globalThis.fetch;
  context.mock.method(globalThis, "fetch", (async (input, init) =>
    new URL(input instanceof Request ? input.url : input).hostname === hostname
      ? new Response("<h1>Our old site</h1>")
      : send(input, init)) satisfies typeof fetch);
  await assert.rejects(
    chooseMainHostname({ ...target, hostname }, open),
    /does not show this site yet/u,
  );
  assert.deepEqual(await addresses(target, open), { main: site, others: ["https://" + hostname] });
});

await test("nothing asks for a new hostname before its name servers know it", async (context) => {
  const { publish, open, site } = await account(context);
  await publish(seal("calendar", { modules: [forms()] }));
  let known = false;
  const early: string[] = [];
  const send = globalThis.fetch;
  context.mock.method(globalThis, "fetch", (async (input, init) => {
    const { hostname } = new URL(input instanceof Request ? input.url : input);
    if (hostname !== "walks.example") return send(input, init);
    if (!known) early.push(hostname);
    return send(site + "/api/ready", init);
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

await test("a hostname that waits for its owner's DNS records shows them and changes nothing", async (context) => {
  const { publish, open, site } = await account(context);
  await publish(seal("calendar", { modules: [forms()] }));
  const hostname = "www.club.example";
  const records = [{ type: "CNAME", name: hostname, value: "walks.sites.example" }] as const;
  const waiting = async (at: typeof target) => {
    const host = await open(at);
    const attach = async () => ({ records, waiting: true });
    return { ...host, hostnames: { ...host.hostnames, attach } };
  };
  assert.deepEqual(await attachHostname({ ...target, hostname }, waiting), {
    main: site,
    others: [],
    pending: hostname,
    records,
  });
});

await test("status tells the operator what the live site needs", async (context) => {
  const { publish, open } = await account(context);
  writeVault();
  await publish(seal("calendar", { modules: [vault] }), { PAKSHI_VAULT_TOKEN: "key-expired" });
  assert.deepEqual(await readStatus(target, open), [
    { module: "vault", for: "operator", message: "Renew PAKSHI_VAULT_TOKEN." },
  ]);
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
