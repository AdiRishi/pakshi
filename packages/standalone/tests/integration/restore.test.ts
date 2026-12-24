import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";

import { bundle, records, seal, target, vault, writeVault } from "@repo/cloudflare-account";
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
  await assert.rejects(restore(), /The site has data/u);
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
  await assert.rejects(restore(), /The site has data/u);
});

await test("a site whose database is gone keeps its settings through a restore", async (context) => {
  const site = await account(context);
  writeVault();
  const build = seal("calendar", { modules: [bookings, vault] });
  const first = await site.publish(build, { PAKSHI_VAULT_TOKEN: "key-one" });
  await book(site, "Ada");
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
});
