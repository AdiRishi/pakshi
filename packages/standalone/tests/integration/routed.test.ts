import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";

import * as Schema from "effect/Schema";

import {
  account,
  calendar,
  expireLease,
  forms,
  instead,
  interrupted,
  media,
  outcome,
  records,
  seal,
  seats,
  vault,
  writeSeats,
  writeVault,
} from "./host.ts";
import { routedAccount } from "./routed.ts";

const routed = async (context: TestContext) => account(context, await routedAccount());
const readSaved = Schema.decodeUnknownSync(
  Schema.Struct({
    status: Schema.Literal("saved"),
    row: Schema.Struct({ id: Schema.String, version: Schema.String }),
  }),
);
const walks = { publishing: true, fields: { title: { type: "text", localized: true } } };
const content = calendar({ walks });

await test("a deployment can add a form, a language, a first collection and modules, and remove them again", async (context) => {
  const { publish, page, call, operate } = await routed(context);
  await publish(seal("calendar", { modules: [forms(), content] }));
  writeSeats();
  const release = await publish(
    seal("map", {
      modules: [
        calendar({ walks }, ["en", "fr"]),
        media,
        forms({ more: ["party"] }),
        records({ bookings: { fields: { guest: { type: "text" } } } }),
        seats(12),
      ],
    }),
  );
  assert.equal(release.deployment, 2);
  assert.equal(await page(), "map");
  // Someone can still have the old page open.
  assert.equal(await page("/assets/calendar-Xb6x2vDt.js"), 'console.log("calendar")');
  assert.partialDeepStrictEqual(await (await operate("content/config")).json(), {
    locales: ["en", "fr"],
  });
  assert.equal((await operate("forms/retention", { form: "party" })).status, 200);
  assert.equal(await call("seats/free"), 12);
  const added = await operate("data/bookings.create", { key: "first", values: { guest: "Ada" } });
  // A collection can go once it is empty.
  await operate("data/bookings.delete", readSaved(await added.json()).row);
  await publish(seal("calendar", { modules: [forms(), content] }));
  assert.equal(await page(), "calendar");
  assert.equal((await operate("seats/total")).status, 404);
});

await test("repeating the command finishes a deployment that lost its connection", async (context) => {
  const { publish, page, call, open } = await routed(context);
  writeVault();
  const build = (name: string) => seal(name, { modules: [vault] });
  const lose = (name: string, step: Parameters<typeof interrupted>[1], token: string) =>
    assert.rejects(
      publish(build(name), { PAKSHI_VAULT_TOKEN: token }, interrupted(open, step)),
      /Connection lost/u,
    );
  await lose("calendar", "before the switch", "key-one");
  await publish(build("calendar"), { PAKSHI_VAULT_TOKEN: "key-one" });
  await lose("map", "before the switch", "key-two");
  assert.equal(await page(), "calendar");
  assert.equal(await call("vault/read"), "key-one");
  await lose("map", "after the switch", "key-two");
  assert.equal(await page(), "map");
  await publish(build("map"), {});
  assert.equal(await page(), "map");
  assert.equal(await call("vault/read"), "key-two");
  // The live build was deployed again, so the one before it is still the previous release.
  assert.equal(await page("/assets/calendar-Xb6x2vDt.js"), 'console.log("calendar")');
});

await test("a deployment that was overtaken while it slept changes nothing", async (context) => {
  const { publish, page, call } = await routed(context);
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
  // The overtaken deployment saved neither its release nor its key.
  assert.equal((await publish(keep("charlie"), {})).deployment, 3);
  assert.equal(await call("vault/read"), "key-bravo");
});
