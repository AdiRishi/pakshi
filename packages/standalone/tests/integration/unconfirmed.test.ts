import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import {
  expireLease,
  forms,
  instead,
  onEachHost,
  outcome,
  records,
  refuse,
  seal,
  vault,
  writeVault,
} from "./host.ts";
import { buyer, selling } from "./shop.ts";

/** What the site's deployment record says about each deployment. */
function recorded() {
  using db = new DatabaseSync("deploy.sqlite");
  return db
    .prepare("SELECT deployment, status FROM releases ORDER BY deployment")
    .all()
    .map(({ deployment, status }) => [deployment, status]);
}

await onEachHost(
  "a refused deployment keeps the rules of an unconfirmed release that visitors use",
  async (context, account) => {
    const { publish, page, call } = await account(context);
    const seat = { type: "text" };
    const bookings = (type: string, unique: string[][]) =>
      records({ bookings: { fields: { seat: { type } }, unique } });
    const seats = seal("seats", { modules: [bookings("text", [["seat"]])] });
    await publish(seal("first", { modules: [records({ bookings: { fields: { seat } } })] }));
    const accept = refuse(context, "/schema/confirm");
    await assert.rejects(publish(seats), /Refused/u);
    accept();
    assert.equal(await page(), "seats");
    const book = async () => {
      const booking = { type: "create", collection: "bookings", id: randomUUID() };
      const answer = await call("data/commit", {}, [{ ...booking, values: { seat: "A1" } }]);
      return Schema.decodeUnknownSync(Schema.Struct({ status: Schema.String }))(answer).status;
    };
    assert.equal(await book(), "saved");
    assert.equal(await book(), "duplicate");
    await assert.rejects(
      publish(seal("broken", { modules: [bookings("number", [["seat"]])] })),
      /bookings\.seat/u,
    );
    assert.equal(await page(), "seats");
    assert.equal(await book(), "duplicate");
    assert.deepEqual(recorded(), [
      [1, "live"],
      [2, "live"],
    ]);
    await publish(seats);
  },
);

await onEachHost(
  "an old page in one location does not hide a release that visitors have",
  async (context, account) => {
    const { publish, page, call, operate } = await account(context);
    await publish(seal("first", { modules: [forms()] }));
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
    await assert.rejects(publish(seal("shop", selling(500))), /Studio and background jobs/u);
    mock.restore();
    assert.equal(await page(), "shop");
    const { checkoutId } = await (await buyer(call)).start("map");
    await assert.rejects(
      publish(seal("closed", { modules: [forms()] })),
      new RegExp(`Keep payments until its open work is finished: ${checkoutId}`, "u"),
    );
    assert.equal(await page(), "shop");
    assert.equal((await operate("payments/list", {})).status, 200);
  },
);

await onEachHost(
  "a release that takes long to reach everyone is live",
  async (context, account) => {
    const { publish, page, operate } = await account(context);
    await publish(seal("first", { modules: [forms()] }));
    const old = await page("/api/ready");
    context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const send = globalThis.fetch;
    let begun = false;
    const { mock } = context.mock.method(globalThis, "fetch", (async (input, init) => {
      const { pathname } = new URL(input instanceof Request ? input.url : input);
      begun ||= pathname === "/schema/begin";
      if (!begun || pathname !== "/api/ready") return send(input, init);
      context.mock.timers.tick(5000);
      return new Response(old);
    }) satisfies typeof fetch);
    const notes = records({ notes: { fields: { text: { type: "text" } } } });
    await assert.rejects(publish(seal("map", { modules: [notes] })), /The new release is live/u);
    mock.restore();
    assert.equal(await page(), "map");
    assert.equal((await operate("data/notes.list", {})).status, 200);
    assert.deepEqual(recorded(), [
      [1, "live"],
      [2, "live"],
    ]);
  },
);

await onEachHost(
  "a deployment that slept too long changes nothing of the one that replaced it",
  async (context, account) => {
    const { publish, page, call } = await account(context);
    writeVault();
    const keep = (name: string) => seal(name, { modules: [vault] });
    await publish(keep("calendar"), { PAKSHI_VAULT_TOKEN: "key-zero" });
    const bravo = instead(context, "/schema/prepare", async (send) => {
      const answer = await send();
      using db = new DatabaseSync("deploy.sqlite");
      db.exec(expireLease);
      await publish(seal("bravo", { modules: [vault, forms()] }), {
        PAKSHI_VAULT_TOKEN: "key-bravo",
      });
      return answer;
    });
    const alpha = await outcome(publish(keep("alpha"), { PAKSHI_VAULT_TOKEN: "key-alpha" }));
    await bravo();
    assert.match(alpha, /took over this site while this one was paused/u);
    assert.equal(await page(), "bravo");
    assert.deepEqual(recorded(), [
      [1, "live"],
      [2, "live"],
    ]);
    await publish(seal("charlie", { modules: [vault] }), {});
    assert.equal(await call("vault/read"), "key-bravo");
  },
);

await onEachHost(
  "a deployment that was replaced before it could confirm says so",
  async (context, account) => {
    const { publish, page } = await account(context);
    await publish(seal("calendar", { modules: [forms()] }));
    const bravo = instead(context, "/schema/confirm", async () => {
      using db = new DatabaseSync("deploy.sqlite");
      db.exec(expireLease);
      await publish(seal("bravo", { modules: [forms()] }));
      return new Response("Refused by the test.", { status: 409 });
    });
    const alpha = await outcome(publish(seal("alpha", { modules: [forms()] })));
    await bravo();
    assert.match(alpha, /Refused by the test.*took over this site while this one was paused/su);
    assert.equal(await page(), "bravo");
  },
);

await onEachHost(
  "the deployment after a restored record finds the live release again",
  async (context, account) => {
    const { publish, page, call } = await account(context);
    await publish(seal("one", { modules: [forms()] }));
    using db = new DatabaseSync("deploy.sqlite");
    const kept = db
      .prepare("SELECT key, version, body FROM alchemy WHERE key NOT LIKE '%lease%'")
      .all();
    await publish(seal("two", { modules: [forms()] }));
    await publish(seal("shop", selling(500)));
    db.exec("DELETE FROM releases WHERE deployment > 1; DELETE FROM alchemy");
    const restore = db.prepare("INSERT INTO alchemy VALUES (?, ?, ?)");
    for (const { key = null, version = null, body = null } of kept) restore.run(key, version, body);
    const { checkoutId } = await (await buyer(call)).start("map");
    await assert.rejects(
      publish(seal("four", { modules: [forms()] })),
      new RegExp(`Keep payments until its open work is finished: ${checkoutId}`, "u"),
    );
    assert.equal(await page(), "shop");
    assert.equal((await publish(seal("four", selling(400)))).deployment, 4);
    assert.equal(await page(), "four");
  },
);

await onEachHost(
  "a module's broken query stops the release that brings it",
  async (context, account) => {
    const { publish, page } = await account(context);
    await publish(seal("first", { modules: [forms()] }));
    writeFileSync(
      "loans.ts",
      `import { defineModule } from "@pakshi/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
export default defineModule({
  name: "loans",
  options: Schema.Struct({}),
  migrations: [["CREATE TABLE loans_open (id TEXT PRIMARY KEY) STRICT"]],
  unfinished: "SELECT id FROM loans_opened",
  make: () => Effect.succeed({}),
});`,
    );
    const loans = { id: "loans", runtime: "./loans.ts", options: {} };
    await assert.rejects(
      publish(seal("loans", { modules: [loans, forms()] })),
      /The unfinished query of loans does not work/u,
    );
    assert.equal(await page(), "first");
  },
);
