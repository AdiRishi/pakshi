import type { WorkflowService } from "@repo/cloud-contract/limits";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { Usage } from "../../src/usage.ts";
import type { ProjectRun } from "../../src/workflows.ts";

const slots = async () => (await env.BUILDS.list({ prefix: "slots/" })).objects;
const create = (id: string) =>
  exports.Workflows({ props: { project: "walks" } }).createBatch({
    instances: [{ id, params: {} }],
  });

it("waits for room without failing a site's request when this minute is full", async () => {
  const usage = env.USAGE.getByName("walks");
  await runInDurableObject(usage, (_, state) =>
    state.storage.kv.put("workflows", { amount: 300, until: Date.now() + 60_000 }),
  );
  expect(await create("late")).toEqual({ errors: [] });
  expect(await slots()).toHaveLength(0);
  await runInDurableObject(usage, (_, state) =>
    state.storage.kv.put("workflows", { amount: 300, until: Date.now() - 1 }),
  );
  expect(await runDurableObjectAlarm(usage)).toBe(true);
  expect(await slots()).toHaveLength(1);
  expect(await create("late")).toEqual({ errors: [] });
  expect(await slots()).toHaveLength(1);
  await (await env.WORKFLOWS.get("walks_late")).terminate();
  expect(await runDurableObjectAlarm(usage)).toBe(true);
  expect(await slots()).toHaveLength(0);
  expect(await runDurableObjectAlarm(usage)).toBe(false);
});

it("keeps a single pending start through a meter outage and the site's retry", async () => {
  await env.BUILDS.put("walks/live/down", "1");
  await Promise.all([create("retry"), create("retry")]);
  expect(await slots()).toHaveLength(0);
  await env.BUILDS.delete("walks/live/down");
  const usage = env.USAGE.getByName("walks");
  await runDurableObjectAlarm(usage);
  expect(await slots()).toHaveLength(1);
  const instance = await env.WORKFLOWS.get("walks_retry");
  await instance.terminate();
  await runDurableObjectAlarm(usage);
  expect(await slots()).toHaveLength(0);
});

it("keeps an uncertain handoff charged until the provider identifies the run as finished", async () => {
  const usage = env.USAGE.getByName("walks");
  const open = new Set<string>();
  const attempts: string[] = [];
  const meter: WorkflowService = {
    async start({ token }) {
      if (open.size) return "full";
      open.add(token);
      return "start";
    },
    async end(token) {
      open.delete(token);
    },
  };
  let down = true;
  const provider = {
    async createBatch(batch: WorkflowBatchCreateOptions<ProjectRun>) {
      const { created } = await env.WORKFLOWS.createBatch(batch);
      attempts.push(...created.map(({ id }) => id));
      throw new Error("Lost provider acknowledgement");
    },
    async get(id: string) {
      if (down) throw new Error("No status yet");
      return env.WORKFLOWS.get(id);
    },
  };
  const start = (id: string) => ({ project: "walks", id, payload: {} });
  await runInDurableObject(usage, async (_, state) => {
    const object = new Usage(state, { ...env, WORKFLOW_USAGE: meter, WORKFLOWS: provider });
    await object.submit(start("first"));
    await object.submit(start("second"));
    await object.alarm();
    expect(attempts).toEqual(["walks_first"]);
    down = false;
    await object.alarm();
    expect(attempts).toEqual(["walks_first"]);
    await (await env.WORKFLOWS.get("walks_first")).terminate();
    await object.alarm();
    expect(attempts).toEqual(["walks_first", "walks_second"]);
  });
});

it("defers a restart and charges the next attempt after the limit reopens", async () => {
  await exports
    .Workflows({ props: { project: "walks" } })
    .createBatch({ instances: [{ id: "again", params: {} }] });
  await (await env.WORKFLOWS.get("walks_again")).terminate();
  const run = await exports.Workflows({ props: { project: "walks" } }).get("again");
  await env.BUILDS.put("walks/live/paused", "1");
  expect(await run.restart({}).catch(String)).toContain("restart");
  expect(await run.status()).toEqual({ status: "terminated" });
  expect(await slots()).toHaveLength(0);
  await env.BUILDS.delete("walks/live/paused");
  await runDurableObjectAlarm(env.USAGE.getByName("walks"));
  const [slot] = await slots();
  expect.assert(slot);
  expect(await (await env.BUILDS.get(slot.key))?.text()).toBe("walks/live/restart");
  expect(await run.status()).toMatchObject({ restarted: true });
});

it("keeps a rejected restart visible to Studio until another attempt succeeds", async () => {
  const usage = env.USAGE.getByName("walks");
  await runInDurableObject(usage, async (_, state) => {
    let status: InstanceStatus["status"] = "errored";
    let ready = false;
    const provider = {
      createBatch: (batch: WorkflowBatchCreateOptions<ProjectRun>) =>
        env.WORKFLOWS.createBatch(batch),
      async get() {
        return {
          async status() {
            return { status };
          },
          async restart() {
            if (!ready) throw new Error("Provider refused to restart");
            status = "running";
          },
        };
      },
    };
    const object = new Usage(state, { ...env, WORKFLOWS: provider });
    const restart = () => object.submit({ project: "walks", id: "again", restart: {} });
    await expect(restart()).rejects.toThrow("restart");
    await object.alarm();
    expect(await slots()).toHaveLength(0);
    ready = true;
    await restart();
    expect(status).toBe("running");
    expect(await slots()).toHaveLength(1);
  });
});

it("gives older starts the next available place even when new work arrives before every alarm", async () => {
  const usage = env.USAGE.getByName("walks");
  await runInDurableObject(usage, async (_, state) => {
    let left = 0;
    const meter: WorkflowService = {
      async start() {
        if (left === 0) return "wait";
        left--;
        return "start";
      },
      async end() {},
    };
    const started: string[] = [];
    const provider = {
      async createBatch(batch: WorkflowBatchCreateOptions<ProjectRun>) {
        const result = await env.WORKFLOWS.createBatch(batch);
        started.push(...result.created.map(({ id }) => id));
        return result;
      },
      get: (id: string) => env.WORKFLOWS.get(id),
    };
    const object = new Usage(state, { ...env, WORKFLOW_USAGE: meter, WORKFLOWS: provider });
    const submit = (id: string) => object.submit({ project: "walks", id, payload: {} });
    await submit("oldest");
    for (const id of ["one", "two", "three", "four"]) {
      left = 1;
      await submit(id);
      await object.alarm();
    }
    expect(started).toEqual(["walks_oldest", "walks_one", "walks_two", "walks_three"]);
  });
});

it("holds the place after a lost restart reply until the original ID confirms the run resumed", async () => {
  const usage = env.USAGE.getByName("walks");
  await runInDurableObject(usage, async (_, state) => {
    let status: InstanceStatus["status"] = "unknown";
    const object = new Usage(state, {
      ...env,
      WORKFLOWS: {
        createBatch: (batch) => env.WORKFLOWS.createBatch(batch),
        async get() {
          return {
            async status() {
              return { status };
            },
            async restart() {
              throw new Error("Lost restart acknowledgement");
            },
          };
        },
      },
    });
    const restart = () => object.submit({ project: "walks", id: "lost", restart: {} });
    await expect(restart()).rejects.toThrow("restart");
    const held = await slots();
    expect(held).toHaveLength(1);
    await object.alarm();
    await expect(restart()).rejects.toThrow("pending");
    status = "waiting";
    await object.alarm();
    expect(object.restarted("walks_lost")).toBe(true);
    expect((await slots()).map(({ key }) => key)).toEqual(held.map(({ key }) => key));
  });
});

it("uses both available places when two runs arrive together", async () => {
  await runInDurableObject(env.USAGE.getByName("walks"), async (usage) => {
    await Promise.all(
      ["north", "south"].map((id) => usage.submit({ project: "walks", id, payload: {} })),
    );
    expect(await slots()).toHaveLength(2);
  });
});
