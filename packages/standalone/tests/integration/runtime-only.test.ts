import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";

import { deploy } from "@repo/standalone";

import { cloudflareAccount } from "./cloudflare.ts";
import { account, bundle, email, forms, seal } from "./host.ts";

/** Reads PAKSHI_LOCKER_KEY and an older key, and tries a key that the operator gives. */
function writeLocker(runtimeOnlySettings = true) {
  writeFileSync(
    "locker.ts",
    `import { defineModule, Environment, InvalidRelease, operation, Secrets } from "@pakshi/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
export default defineModule({
  name: "locker",
  options: Schema.Struct({}),
  runtimeOnlySettings: ${runtimeOnlySettings},
  make: Effect.fnUntraced(function* () {
    const { mode } = yield* Environment;
    const { get, find } = yield* Secrets;
    const live = mode === "live";
    const key = live ? yield* get("KEY", Schema.NonEmptyString, "the key of the locker") : "test";
    const old = live ? yield* find("OLD_KEY", Schema.NonEmptyString, "the old key") : null;
    return {
      site: { read: operation(Schema.Null, Schema.Json, () => Effect.succeed([key, old])) },
      prepare: ({ given }) =>
        given?.includes("PAKSHI_LOCKER_KEY") && key === "bent"
          ? Effect.fail(new InvalidRelease({ message: "The locker does not open." }))
          : Effect.succeed(Effect.void),
    };
  }),
});`,
  );
}
const locker = { id: "locker", runtime: "./locker.ts", options: {} };
const lockers = (page: string) => seal(page, { modules: [locker] });

const ship = (settings: Record<string, string>, build = lockers("one")) =>
  deploy({ ...bundle, simulated: false, settings, build });

await test("a Runtime-only setting stays for deployments that do not give it, and a refused one is forgotten", async (context) => {
  const { publish, call } = await account(context);
  writeLocker();
  await assert.rejects(publish(lockers("one"), {}), /Set PAKSHI_LOCKER_KEY to the key/u);
  await publish(lockers("one"), { PAKSHI_LOCKER_KEY: "brass", PAKSHI_LOCKER_OLD_KEY: "iron" });
  await assert.rejects(
    publish(lockers("two"), { PAKSHI_LOCKER_KEY: "bent" }),
    /The locker does not open/u,
  );
  await assert.rejects(
    publish(lockers("two"), { PAKSHI_LOCKER_KEI: "steel" }),
    /does not read PAKSHI_LOCKER_KEI\. Check the spelling/u,
  );
  const { mock } = context.mock.method(console, "warn", () => {});
  await publish(lockers("two"), { PAKSHI_LOKER_KEY: "steel" });
  assert.deepEqual(
    mock.calls.map((call) => call.arguments),
    [["This release does not read PAKSHI_LOKER_KEY. Check the spelling."]],
  );
  assert.deepEqual(await call("locker/read"), ["brass", "iron"]);
  await publish(lockers("three"), { PAKSHI_LOCKER_KEY: "steel", PAKSHI_LOCKER_OLD_KEY: "" });
  assert.deepEqual(await call("locker/read"), ["steel", null]);
});

await test("a mistake in another module still stops a deployment that does not give the saved key", async (context) => {
  // This Runtime accepts every release, so only the check on this machine can refuse one.
  cloudflareAccount(context);
  writeLocker();
  await ship({ PAKSHI_LOCKER_KEY: "brass" });
  const modules = [locker, email, forms({ notify: "duty" })];
  await assert.rejects(ship({}, seal("two", { modules })), /Set PAKSHI_/u);
});

/** Stops a deployment after the new Runtime has passed its checks, just before it gets visitors. */
async function stopBeforeSwitch(
  account: ReturnType<typeof cloudflareAccount>,
  settings: Record<string, string>,
) {
  let changes = 0;
  // The first change only lets the checks reach the new Runtime.
  const settle = account.interrupt(({ method }, path) =>
    path === "/workers/scripts/walks-runtime/deployments" && method === "POST" && ++changes === 2
      ? new Response(null, { status: 403 })
      : undefined,
  );
  await assert.rejects(ship(settings));
  assert.equal(changes, 2);
  settle();
}

await test("an ID and its key stay together after a deployment that stopped before the switch", async (context) => {
  const account = cloudflareAccount(context);
  writeLocker();
  await ship({ PAKSHI_LOCKER_ID: "hall", PAKSHI_LOCKER_KEY: "brass" });
  await stopBeforeSwitch(account, { PAKSHI_LOCKER_ID: "attic", PAKSHI_LOCKER_KEY: "bent" });
  await ship({});
  const live = ["PAKSHI_LOCKER_ID", "PAKSHI_LOCKER_KEY"].map((name) =>
    account.liveBinding("walks-runtime", name),
  );
  assert.deepEqual(live, ["hall", "brass"]);
  const records = [...account.databases.values()].map(({ db }) => Buffer.from(db.serialize()));
  for (const value of ["brass", "bent"])
    assert.ok(!records.some((record) => record.includes(value)), "A key was written down.");
});

await test("an ordinary setting stays cleared after a deployment that stopped before the switch", async (context) => {
  const account = cloudflareAccount(context);
  writeLocker(false);
  await ship({ PAKSHI_LOCKER_KEY: "brass", PAKSHI_LOCKER_OLD_KEY: "iron" });
  assert.equal(account.liveBinding("walks-runtime", "PAKSHI_LOCKER_OLD_KEY"), "iron");
  await stopBeforeSwitch(account, { PAKSHI_LOCKER_OLD_KEY: "" });
  await ship({});
  assert.equal(account.liveBinding("walks-runtime", "PAKSHI_LOCKER_OLD_KEY"), undefined);
});
