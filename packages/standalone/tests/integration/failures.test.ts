import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

import {
  bundle,
  forms,
  media,
  records,
  seal,
  seats,
  target,
  writeSeats,
} from "@repo/cloudflare-account";
import { resetStaffPassword, rollback } from "@repo/standalone";
import * as Schema from "effect/Schema";

import { account, refuse } from "./host.ts";

await test("the live release keeps the modules that a failed deployment removes", async (context) => {
  const { publish, open, page, call, operate } = await account(context);
  const bookings = { fields: { guest: { type: "text" } } };
  const weekly = { name: "weekly", cron: "0 9 * * MON", timeZone: "Europe/London" } as const;
  writeSeats();
  await publish(
    seal("calendar", {
      modules: [media, records({ bookings }), seats(8)],
      site: { handlers: [], schedules: [weekly] },
    }),
  );
  await operate("data/bookings.create", { key: "first", values: { guest: "Ada" } });
  // The next site no longer has the module's package.
  rmSync("seats.ts");
  const next = seal("map", { modules: [forms(), records({ bookings })] });
  const accept = refuse(context, "/schema/begin");
  await assert.rejects(publish(next), /Refused/u);
  accept();
  assert.equal(await page(), "calendar");
  assert.equal(await call("seats/free"), 8);
  assert.equal(await (await operate("seats/total")).json(), 8);
  assert.partialDeepStrictEqual(await (await operate("data/bookings.list", {})).json(), {
    items: [{ guest: "Ada" }],
  });
  const manual = { module: "site", name: "weekly", id: randomUUID() };
  assert.deepEqual(await (await operate("jobs/run", manual)).json(), { started: true });
  await assert.rejects(
    resetStaffPassword({ ...target, email: "ada@example.com" }, open),
    /current Studio member/u,
  );
});

await test("a new version of a module must accept the live release's settings", async (context) => {
  const { publish, call } = await account(context);
  writeSeats();
  await publish(seal("calendar", { modules: [seats(8)] }));
  writeSeats("rows");
  const next = seal("map", { modules: [{ ...seats(0), options: { rows: 3 } }] });
  await assert.rejects(
    publish(next),
    /The live release still has to run.*Invalid seats settings/su,
  );
  assert.equal(await call("seats/free"), 8);
});

await test("an older checkout cannot replace the module code that a rollback needs", async (context) => {
  const { publish, open, page, call } = await account(context);
  writeSeats("capacity", 2);
  await publish(seal("calendar", { modules: [seats(8)] }));
  await publish(seal("map", { modules: [seats(9)] }));
  writeSeats("capacity", 1);
  await assert.rejects(
    publish(seal("list", { modules: [seats(10)] })),
    /The installed module is newer/u,
  );
  rmSync("seats.ts");
  await rollback({ ...bundle, settings: {} }, open);
  assert.equal(await page(), "calendar");
  assert.equal(await call("seats/free"), 8);
});

await test("visitors keep an unconfirmed release, its modules and its rules when the next deployment fails", async (context) => {
  const { publish, page, call } = await account(context);
  const bookings = (type: string, unique: string[][]) =>
    records({ bookings: { fields: { seat: { type } }, unique } });
  writeSeats();
  await publish(seal("calendar", { modules: [bookings("text", [])] }));
  // One location still shows the previous page, so the command can't tell which release is live.
  const old = await page("/api/ready");
  const send = globalThis.fetch;
  let refused = false;
  const { mock } = context.mock.method(globalThis, "fetch", (async (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    refused ||= pathname === "/schema/confirm";
    if (pathname === "/schema/confirm")
      return new Response("Refused by the test.", { status: 409 });
    return refused && pathname === "/api/ready" ? new Response(old) : send(input, init);
  }) satisfies typeof fetch);
  await assert.rejects(
    publish(seal("map", { modules: [bookings("text", [["seat"]]), seats(8)] })),
    /Studio and background jobs/u,
  );
  mock.restore();
  const book = async () => {
    const booking = { type: "create", collection: "bookings", id: randomUUID() };
    const answer = await call("data/commit", {}, [{ ...booking, values: { seat: "A1" } }]);
    return Schema.decodeUnknownSync(Schema.Struct({ status: Schema.String }))(answer).status;
  };
  assert.equal(await book(), "saved");
  await assert.rejects(
    publish(seal("broken", { modules: [bookings("number", [["seat"]])] })),
    /bookings\.seat/u,
  );
  assert.equal(await page(), "map");
  assert.equal(await call("seats/free"), 8);
  assert.equal(await book(), "duplicate");
});

await test("the deployment after a restored record finds the live release again", async (context) => {
  const { publish, page } = await account(context);
  await publish(seal("one", { modules: [forms()] }));
  using db = new DatabaseSync("deploy.sqlite");
  const kept = db
    .prepare("SELECT key, version, body FROM alchemy WHERE key NOT LIKE '%lease%'")
    .all();
  await publish(seal("two", { modules: [forms()] }));
  db.exec("DELETE FROM releases WHERE deployment > 1; DELETE FROM alchemy");
  const restore = db.prepare("INSERT INTO alchemy VALUES (?, ?, ?)");
  for (const { key = null, version = null, body = null } of kept) restore.run(key, version, body);
  assert.equal((await publish(seal("three", { modules: [forms()] }))).deployment, 3);
  assert.equal(await page(), "three");
  assert.equal(await page("/assets/two-Xb6x2vDt.js"), 'console.log("two")');
});
