import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";

import { deploy } from "@repo/standalone";

import { cloudflareAccount } from "./cloudflare.ts";
import { bundle, instead, outcome, records, seal, target } from "./host.ts";

const config = { modules: [records({ bookings: { fields: { guest: { type: "text" } } } })] };
const publish = (name: string) =>
  deploy({ ...bundle, mode: "simulated", settings: {}, build: seal(name, config) });
const ready = async () => (await fetch("https://walks.team.workers.dev/api/ready")).text();
const api = `/client/v4/accounts/${target.accountId}`;
const timeout = 120_000;

/** Moves the clock while "alpha" sleeps. It keeps running, because the HTTP client waits by it. */
function sleeper(context: TestContext) {
  const now = Date.now;
  let ahead = 0;
  let asleep = 0;
  context.mock.method(Date, "now", () => now() + ahead);
  return {
    /** Lets the next deployment find that the lease of "alpha" ran out two minutes ago. */
    outlast() {
      asleep = now();
      instead(context, `${api}/d1/database`, (send) => {
        ahead = 180_000;
        return send();
      });
    },
    /** Wakes "alpha" on a computer whose clock did not count the sleep. */
    forget() {
      ahead = asleep - now();
    },
  };
}

for (const { clock, after } of [
  { clock: "counted the time", after: "/schema/begin" },
  { clock: "stood still", after: "/schema/prepare" },
])
  await test(
    `a deployment that slept changes nothing of the one that replaced it, if its clock ${clock}`,
    { timeout },
    async (context) => {
      const account = cloudflareAccount(context);
      await publish("calendar");
      const sleep = sleeper(context);
      let version: string | undefined;
      const slept = instead(context, after, async (send) => {
        const answer = await send();
        sleep.outlast();
        version = (await publish("bravo")).runtimeVersion;
        if (clock === "stood still") sleep.forget();
        return answer;
      });
      const alpha = await outcome(publish("alpha"));
      await slept();
      assert.match(alpha, /took over this site while this one was paused/u);
      assert.ok(version);
      assert.equal(account.liveVersion("walks-runtime"), version);
      assert.ok((await ready()).startsWith(seal("bravo", config).id));
    },
  );

await test(
  "a deployment that wakes up leaves the new Runtime of a running one alone",
  { timeout },
  async (context) => {
    const account = cloudflareAccount(context);
    await publish("calendar");
    const sleep = sleeper(context);
    const saved = `${api}/r2/buckets/walks-builds/objects/builds/${seal("alpha", config).id}`;
    let running: ReturnType<typeof publish> | undefined;
    const slept = instead(context, saved, async (send) => {
      const answer = await send();
      sleep.outlast();
      const { promise: waiting, resolve: wake } = Promise.withResolvers<void>();
      // "bravo" waits here, with its Runtime uploaded, until "alpha" has ended.
      instead(context, "/schema/prepare", async (prepare) => {
        wake();
        await alpha;
        return prepare();
      });
      running = publish("bravo");
      await Promise.race([waiting, running]);
      return answer;
    });
    const alpha = outcome(publish("alpha"));
    assert.match(await alpha, /took over this site while this one was paused/u);
    await slept();
    const bravo = await running;
    assert.equal(account.liveVersion("walks-runtime"), bravo?.runtimeVersion);
    assert.ok((await ready()).startsWith(seal("bravo", config).id));
  },
);
