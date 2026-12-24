import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { workflowBundle } from "@repo/release-format";
import { rollback } from "@repo/standalone";
import * as Schema from "effect/Schema";

import { account, bundle, interrupted, records, seal, seats, writeSeats } from "./host.ts";

const auth = { auth: { id: "auth" } } as const;

/** Repeats a check until background work has caught up. */
async function expectSoon(check: () => Promise<void>) {
  const deadline = Date.now() + 20_000;
  for (;;) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await sleep(200);
    }
  }
}

function booking(hours: number) {
  const bundle = workflowBundle(
    "booking",
    Buffer.from(`import { WorkflowEntrypoint } from "cloudflare:workers";
    export class SiteWorkflow extends WorkflowEntrypoint {
      async run({ payload }, step) {
        const input = await this.env.RUNTIME.workflowInput(payload);
        await step.waitForEvent("Approve", { type: "approval", timeout: "7 days" });
        return { booking: input, hours: ${hours} };
      }
    }`),
  );
  return {
    build: seal(`terms-${hours}`, auth, { workflows: [bundle] }),
    revision: bundle.revision,
  };
}

const readRun = Schema.decodeUnknownSync(
  Schema.Struct({
    id: Schema.String,
    revision: Schema.String,
    status: Schema.String,
    output: Schema.optionalKey(Schema.Json),
  }),
);
const readCatalogue = Schema.decodeUnknownSync(
  Schema.Struct({ bindings: Schema.Array(Schema.Struct({ revision: Schema.String })) }),
);

await test("an open workflow run finishes on its original code after a release and a rollback", async (context) => {
  const { publish, open, staffApi } = await account(context);
  const start = async (key: string) => {
    const body = JSON.stringify({ name: "booking", key, input: key });
    return readRun(await (await staffApi("/workflows", { method: "POST", body })).json());
  };
  const installed = async () => {
    const catalogue = await (await staffApi("/workflow-catalogue")).json();
    return new Set(readCatalogue(catalogue).bindings.map(({ revision }) => revision));
  };
  async function approve(id: string) {
    await staffApi(`/workflows/${id}/signals`, {
      method: "POST",
      body: JSON.stringify({ type: "approval", payload: true }),
    });
    for (let attempt = 0; attempt < 100; attempt++) {
      const run = readRun(await (await staffApi("/workflows/" + id)).json());
      if (run.status === "complete") return run.output;
      await sleep(100);
    }
    throw new Error("The workflow run did not finish.");
  }

  const [long, short] = [booking(48), booking(24)];
  await publish(long.build);
  const early = await start("early");
  await assert.rejects(
    publish(short.build, "simulated", interrupted(open, "before the switch")),
    /Connection lost/u,
  );
  assert.equal((await start("before the switch")).revision, long.revision);
  await publish(short.build);
  const later = await start("later");
  assert.equal(later.revision, short.revision);
  assert.deepEqual(await approve(early.id), { booking: "early", hours: 48 });
  await rollback({ ...bundle, settings: {} }, open);
  assert.equal((await start("last")).revision, long.revision);
  assert.deepEqual(await approve(later.id), { booking: "later", hours: 24 });
  // The live release could still start the newer revision during the rollback.
  await publish(seal("home", auth));
  await publish(seal("news", auth));
  assert.deepEqual(await installed(), new Set([long.revision]));
});

await test("an open workflow run can still call a module that later releases removed", async (context) => {
  const { publish, staffApi } = await account(context);
  const pricing = workflowBundle(
    "pricing",
    Buffer.from(`import { WorkflowEntrypoint } from "cloudflare:workers";
    export class SiteWorkflow extends WorkflowEntrypoint {
      async run({ payload }, step) {
        await step.waitForEvent("Approve", { type: "approval", timeout: "7 days" });
        const call = { module: "seats", operation: "free", input: null };
        return this.env.RUNTIME.workflowInvoke(payload, call);
      }
    }`),
  );
  writeSeats();
  await publish(seal("seated", { ...auth, modules: [seats(8)] }, { workflows: [pricing] }));
  const body = JSON.stringify({ name: "pricing", key: "one", input: null });
  const { id } = readRun(await (await staffApi("/workflows", { method: "POST", body })).json());
  rmSync("seats.ts");
  await publish(seal("standing", auth));
  await publish(seal("news", auth));
  await staffApi(`/workflows/${id}/signals`, {
    method: "POST",
    body: JSON.stringify({ type: "approval", payload: true }),
  });
  await expectSoon(async () => {
    const run = readRun(await (await staffApi("/workflows/" + id)).json());
    assert.partialDeepStrictEqual(run, { status: "complete", output: 8 });
  });
});

await test("a schedule runs its release's handler and stops after a rollback", async (context) => {
  const { publish, open, operate } = await account(context);
  const weekly = { cron: "0 9 * * MON", timeZone: "Europe/London" } as const;
  const planned = seal("report", {
    ...auth,
    modules: [
      records({
        reports: { fields: { handler: { type: "text" }, manual: { type: "boolean" } } },
      }),
    ],
    site: {
      handlers: [],
      schedules: [
        { name: "groups", ...weekly },
        { name: "broken", ...weekly },
      ],
    },
  });
  const start = async (name: string) =>
    (await operate("jobs/run", { module: "site", name, id: randomUUID() })).json();
  await publish(seal("first", auth));
  await publish(planned);
  assert.deepEqual(await start("groups"), { started: true });
  assert.deepEqual(await start("broken"), { started: true });
  await expectSoon(async () => {
    const reports = await (await operate("data/reports.list", {})).json();
    assert.partialDeepStrictEqual(reports, {
      items: [{ handler: "schedule:groups", manual: true }],
    });
    assert.partialDeepStrictEqual(await (await operate("jobs/list", {})).json(), {
      schedules: [{ name: "groups", timeZone: "Europe/London" }, { name: "broken" }],
      failures: [{ name: "schedule:broken", status: "retrying", error: "The printer is off." }],
    });
  });
  await rollback({ ...bundle, settings: {} }, open);
  assert.deepEqual(await start("groups"), { started: false });
  assert.partialDeepStrictEqual(await (await operate("jobs/list", {})).json(), { schedules: [] });
  await publish(planned);
  assert.deepEqual(await start("groups"), { started: true });
});

await test("visitors stay signed in across deployments", async (context) => {
  const { publish, site, call, staffApi } = await account(context);
  await publish(seal("members", auth));
  const send = (path: string, body: Schema.Json) =>
    fetch(site + "/__pakshi/auth/" + path, {
      method: "POST",
      headers: { origin: site, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const email = "camille@example.com";
  const requested = await send("email-otp/send-verification-otp", { email, type: "sign-in" });
  assert.equal(requested.status, 200);
  const { messages } = Schema.decodeUnknownSync(
    Schema.Struct({ messages: Schema.Array(Schema.Struct({ text: Schema.String })) }),
  )(await (await staffApi("/test-auth-inbox")).json());
  const [otp] = /\b\d{6}\b/u.exec(messages[0]?.text ?? "") ?? [];
  assert.ok(otp);
  const verified = await send("sign-in/email-otp", { email, otp });
  assert.equal(verified.status, 200, await verified.text());
  const cookie = verified.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const visitor = () => call("auth/currentUser", { cookie });
  const before = await visitor();
  assert.partialDeepStrictEqual(before, { email });
  await publish(seal("directory", auth));
  assert.deepEqual(await visitor(), before);
});
