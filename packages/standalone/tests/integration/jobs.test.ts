import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { simulatedWorker } from "@repo/runtime-assembly";
import { deploy, rollback } from "@repo/standalone";
import { Miniflare } from "miniflare";

import { cloud, local, publish, runtimeSource, save, target } from "./host.ts";

await test("publishing and rolling back the only schedule keeps the Runtime, history and one timer", async (context) => {
  const { host } = cloud(context);
  const config = { auth: { id: "auth" } } as const;
  const initial = save("first", config);
  const code = await runtimeSource();
  let timers: readonly string[] | undefined;
  host.configureWorker = async (_auth, { name, schedules }) => {
    if (name === "walks-runtime") timers = schedules;
  };
  const first = await deploy({ ...publish(initial), runtimeSource: code }, host);
  assert.deepEqual(timers, []);
  const authorization = readFileSync(first.headerFile, "utf8").slice("Authorization: ".length);
  const site = new URL(first.site).origin;
  const staff = new URL(first.staff).origin;
  const installed = simulatedWorker(code, config, {
    runId: first.runId,
    token: authorization.slice("Bearer ".length),
    siteOrigin: site,
    siteAuthSecret: readFileSync(first.stateDirectory + "/site-auth.secret", "utf8"),
    staffSecret: randomUUID(),
    site: "site",
  });
  assert.ok(installed.env);
  installed.env.STAFF_PROJECT = { type: "text", value: first.name };
  installed.env.STAFF_ORIGIN = { type: "text", value: staff };
  const worker = `import { WorkerEntrypoint } from "cloudflare:workers";
    export default class Site extends WorkerEntrypoint {
      async job(input) {
        if (input.kind !== "schedule" || input.name !== "groups" || !input.manual ||
            await this.env.PAKSHI.authUser()) throw new Error("Wrong report");
      }
    }`;
  const runtime = new Miniflare(local(installed, site, worker));
  context.after(() => runtime.dispose());
  const send = host.fetch;
  host.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).origin !== staff) return send(input, init);
    const response = await runtime.dispatchFetch(request.url, {
      method: request.method,
      headers: Object.fromEntries(request.headers),
      body: request.body && (await request.text()),
    });
    return new Response(await response.text(), { status: response.status });
  };
  function trigger(key: string) {
    return host
      .fetch(staff + "/jobs/trigger", {
        method: "POST",
        headers: { authorization },
        body: JSON.stringify({ name: "groups", key }),
      })
      .then((response) => response.json());
  }
  const report = async () =>
    (await host.fetch(staff + "/jobs", { headers: { authorization } })).json();
  const planned = save("report", {
    ...config,
    callbacks: [
      {
        kind: "schedule",
        version: 1,
        name: "groups",
        cron: "0 9 * * MON",
        timezone: "Europe/London",
      },
    ],
  });
  const second = await deploy(publish(planned), host);
  assert.equal(second.runtimeVersion, first.runtimeVersion);
  assert.deepEqual(timers, ["* * * * *"]);
  assert.deepEqual(await trigger("manual"), { triggered: true });
  const history = await report();
  assert.partialDeepStrictEqual(history, {
    schedules: [{ name: "groups", timezone: "Europe/London" }],
    deliveries: [{ attempts: 1, status: "sent" }],
  });
  const restored = await rollback(target, host);
  assert.equal(restored.runtimeVersion, first.runtimeVersion);
  assert.deepEqual(timers, []);
  assert.deepEqual(await trigger("removed"), { triggered: false });
  assert.partialDeepStrictEqual(await report(), {
    schedules: [],
    deliveries: [{ status: "sent" }],
  });
  await deploy(publish(planned), host);
  assert.deepEqual(await trigger("manual"), { triggered: false });
  assert.deepEqual(timers, ["* * * * *"]);
});
