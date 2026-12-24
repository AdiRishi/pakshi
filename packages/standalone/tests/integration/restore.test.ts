import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";

import { bundle, records, seal, target, vault, writeVault } from "@repo/cloudflare-account";
import type { Storage } from "@repo/deploy";
import { sealBuild } from "@repo/release-format";
import { destroy, readStatus, restoreSite } from "@repo/standalone";
import * as Schema from "effect/Schema";

import { account, refuse } from "./host.ts";

const text = { type: "text" };
const bookings = records({ bookings: { fields: { guest: text, address: text, remark: text } } });
const readGuests = Schema.decodeUnknownSync(
  Schema.Struct({ items: Schema.Array(Schema.Struct({ guest: Schema.String })) }),
);
type Site = Awaited<ReturnType<typeof account>>;
const book = ({ operate }: Site, guest: string, more: Record<string, string> = {}) =>
  operate("data/bookings.create", { key: randomUUID(), values: { guest, ...more } });
const guests = async ({ operate }: Site) =>
  readGuests(await (await operate("data/bookings.list", {})).json()).items.map(
    ({ guest }) => guest,
  );

const readToken = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.String }));

/** Has the owner sign up and invite somebody who can only see to the bookings. */
async function hire({ staff, staffApi }: Site) {
  const send = (path: string, body: Schema.Json, cookie = "") =>
    fetch(staff + path, {
      method: "POST",
      headers: { origin: staff, cookie, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const accept = async (name: string, invited: Response) =>
    send("/invitations/accept", {
      ...readToken(await invited.json()),
      name,
      password: "a long enough password",
    });
  const headers = { "Content-Type": "application/json" };
  const body = JSON.stringify({ email: "ada@example.com" });
  const ada = await accept("Ada", await staffApi("/bootstrap", { method: "POST", headers, body }));
  const cookie = ada.headers.getSetCookie().map((value) => value.split(";")[0]);
  const invitation = { email: "tom@example.com", permissions: ["data.manage"] };
  const tom = await accept("Tom", await send("/invitations", invitation, cookie.join("; ")));
  assert.ok(tom.ok, await tom.text());
}

/** A service that the site's own job calls. It is out of order until `repair`. */
async function printer(context: TestContext) {
  let status = 500;
  let printed = 0;
  const server = createServer((_request, response) => {
    if (status === 200) printed++;
    response.writeHead(status).end();
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => server.close());
  return {
    // SAFETY: a server that listens on a port has an address with one.
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    repair: () => {
      status = 200;
    },
    printed: () => printed,
  };
}

await test("a backup becomes a live site again, and the work that waited runs", async (context) => {
  const site = await account(context);
  const { url, repair, printed } = await printer(context);
  const weekly = { name: "labels", cron: "0 9 * * MON", timeZone: "Europe/London" } as const;
  const page = seal("calendar", {
    modules: [bookings],
    site: { handlers: [], schedules: [weekly] },
  });
  const build = sealBuild({
    ...page,
    modules: page.modules.map(({ path, bytes }) => ({
      path,
      bytes: Buffer.from(
        Buffer.from(bytes)
          .toString()
          .replace(
            "return null;",
            `if (!(await fetch("${url}")).ok) throw new Error("No paper."); return null;`,
          ),
      ),
    })),
  });
  await site.publish(build);
  const long = "अदा, l'été \u{1f43e} ".repeat(2500);
  await book(site, long, { address: long, remark: long });
  await site.operate("jobs/run", { module: "site", name: "labels", id: randomUUID() });
  for (let tries = 0; tries < 50; tries++) {
    if ((await (await site.operate("jobs/list", {})).text()).includes("No paper.")) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await site.backUp("backup", build, "simulated");
  await book(site, "Grace");

  const restore = () =>
    restoreSite({ ...bundle, archive: "backup", simulated: false, settings: {} }, site.open);
  await assert.rejects(restore(), /walks has data/u);
  assert.deepEqual((await guests(site)).length, 2);

  await destroy(target, site.open);
  const accept = refuse(context, "/schema/confirm");
  await assert.rejects(restore(), /Refused/u);
  accept();
  repair();
  const { restored } = await restore();
  assert.equal(restored.jobs, 1);
  // A forgotten option must not make a test site send real email.
  assert.equal(restored.mode, "simulated");
  assert.deepEqual(await guests(site), [long]);
  // The Runtime looks for waiting work every minute. This asks for one of those checks now.
  assert.ok((await fetch(site.staff + "/cdn-cgi/handler/scheduled")).ok);
  for (let tries = 0; !printed() && tries < 100; tries++)
    await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(printed(), 1);
  await assert.rejects(restore(), /walks has data/u);
});

await test("a site whose database is gone keeps its settings through a restore", async (context) => {
  const site = await account(context);
  writeVault();
  const build = seal("calendar", { modules: [bookings, vault] });
  const first = await site.publish(build, { PAKSHI_VAULT_TOKEN: "key-one" });
  await book(site, "Ada");
  await hire(site);
  await site.backUp("backup", build, "production");
  site.loseData();
  // This is what somebody runs first, and it has to give them the ID.
  await assert.rejects(
    readStatus(target, site.open),
    new RegExp(`Undelete ${first.databaseId}`, "u"),
  );
  const restored = await restoreSite(
    { ...bundle, archive: "backup", simulated: false, settings: {} },
    site.open,
  );
  assert.notEqual(restored.databaseId, first.databaseId);
  assert.deepEqual(await guests(site), ["Ada"]);
  assert.equal(await site.call("vault/read"), "key-one");
  // Their accounts are gone, so somebody has to invite them again.
  const [ada, tom] = restored.restored.staff.toSorted((a, b) => (a.name < b.name ? -1 : 1));
  assert.partialDeepStrictEqual(ada, { name: "Ada", email: "ada@example.com", owner: true });
  assert.deepEqual(tom, {
    name: "Tom",
    email: "tom@example.com",
    owner: false,
    permissions: ["data.manage"],
  });
});

await test("only the same restore can go on with one that stopped before it loaded the records", async (context) => {
  const site = await account(context);
  const build = seal("calendar", { modules: [bookings] });
  await site.publish(build, {});
  await book(site, "Ada");
  await site.backUp("backup", build, "production");
  await destroy(target, site.open);
  const restore = (simulated: boolean, open = site.open) =>
    restoreSite({ ...bundle, archive: "backup", simulated, settings: {} }, open);
  const lost = async (at: typeof target) => {
    const host = await site.open(at);
    const importSql = async () => {
      throw new Error("Connection lost");
    };
    return { ...host, store: (storage: Storage) => ({ ...host.store(storage), importSql }) };
  };
  await assert.rejects(restore(true, lost), /Connection lost/u);
  const again = /Run the same pakshi restore again/u;
  await assert.rejects(site.publish(build, {}), again);
  await assert.rejects(readStatus(target, site.open), again);
  // The first try made it a test site, and it must not send real email now.
  const { restored } = await restore(false);
  assert.equal(restored.mode, "simulated");
  assert.deepEqual(await guests(site), ["Ada"]);
});
