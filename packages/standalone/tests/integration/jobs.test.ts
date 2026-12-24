import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";

import { simulatedWorker } from "@repo/runtime-assembly";
import { deploy, rollback } from "@repo/standalone";
import { Miniflare } from "miniflare";

import { cloud, local, publish, runtimeSource, save, target } from "./host.ts";

await test("publishing and rolling back the only schedule keeps the Runtime and its one timer", async (context) => {
  const { host } = cloud(context);
  const config = { auth: { id: "auth" } } as const;
  const initial = save("first", config);
  const code = await runtimeSource();
  const timers: (readonly string[])[] = [];
  host.configureWorker = async (_auth, { name, schedules }) => {
    if (name === "walks-runtime" && schedules) timers.push(schedules);
  };
  const first = await deploy({ ...publish(initial), runtimeSource: code }, host);
  assert.deepEqual(timers, [["* * * * *"]]);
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
      async pakshi({ handler, input }) {
        const guest = await this.env.PAKSHI.invoke({
          module: "guests", operation: "issue", input: { credential: null },
        });
        if (guest && input.manual) await this.env.REPORTS.put(handler, input.id);
        return null;
      }
    }`;
  const runtime = new Miniflare(
    local(installed, site, worker, { REPORTS: { type: "r2", name: "reports" } }),
  );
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
  async function call(operation: string, input: Record<string, string>) {
    const response = await host.fetch(staff + "/api/jobs/" + operation, {
      method: "POST",
      headers: { authorization },
      body: JSON.stringify(input),
    });
    return response.json();
  }
  const run = () => call("run", { module: "site", name: "groups", id: randomUUID() });
  const planned = save("report", {
    ...config,
    site: {
      handlers: [],
      schedules: [{ name: "groups", cron: "0 9 * * MON", timeZone: "Europe/London" }],
    },
  });
  const second = await deploy(publish(planned), host);
  assert.equal(second.runtimeVersion, first.runtimeVersion);
  assert.deepEqual(await run(), { started: true });
  const reports = await runtime.getR2Bucket("REPORTS", "site");
  let delivered = false;
  for (let retry = 0; retry < 100 && !delivered; retry++) {
    await setTimeout(50);
    delivered = (await reports.head("schedule:groups")) !== null;
  }
  assert.ok(delivered);
  assert.partialDeepStrictEqual(await call("list", {}), {
    failures: [],
    schedules: [{ module: "site", name: "groups", timeZone: "Europe/London" }],
  });
  const restored = await rollback(target, host);
  assert.equal(restored.runtimeVersion, first.runtimeVersion);
  assert.deepEqual(await run(), { started: false });
  await deploy(publish(planned), host);
  assert.deepEqual(await run(), { started: true });
  assert.deepEqual(timers, [["* * * * *"]]);
});
