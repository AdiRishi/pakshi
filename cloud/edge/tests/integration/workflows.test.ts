import { nights } from "@repo/definition/hosting";
import { env, exports } from "cloudflare:workers";
import { expect, it, vi } from "vitest";

import { previewExpiry } from "../../src/names.ts";
import { runForProject } from "../../src/workflows.ts";
import { fakeNamespace } from "../namespace.ts";
import { live, openWalks } from "../walks.ts";

const DIRECTORY = env.DIRECTORY;

/** Runs a workflow of a project, and does something at each sleep. */
async function run(
  project: string,
  whileAsleep: (sleeps: number) => Promise<void>,
  answers: readonly "offline"[] = [],
) {
  let [sleeps, ran] = [0, 0];
  const step = {
    sleep: async () => {
      sleeps += 1;
      await whileAsleep(sleeps);
    },
  };
  const event = {
    payload: { project, id: "1", payload: {} },
    instanceId: `${project}_1`,
    workflowName: "workflows",
    timestamp: new Date(),
  };
  await runForProject(
    { ...env, SITES: fakeNamespace({}), PREVIEWS: fakeNamespace({}) },
    event,
    step,
    async () => {
      ran += 1;
      return answers[ran - 1];
    },
  );
  return { ran, sleeps };
}

it("waits while a site is offline, and goes on when it comes back", async () => {
  const comesBack = async (sleeps: number) => {
    if (sleeps === 3) await DIRECTORY.put("online:walks", "1");
  };
  expect(await run("walks", comesBack)).toEqual({ ran: 1, sleeps: 3 });
});

it("goes on with a run that woke up just as its site went offline", async () => {
  // For a minute, the directory still says that the site is online.
  await DIRECTORY.put("online:walks", "1");
  expect(await run("walks", async () => {}, ["offline"])).toEqual({ ran: 2, sleeps: 1 });
});

it("ends without running anything once the project is deleted", async () => {
  const isDeleted = () => DIRECTORY.put("gone:songs", "1");
  expect(await run("songs", isDeleted)).toEqual({ ran: 0, sleeps: 1 });
});

it("counts a run that a site starts again", async () => {
  const workflows = exports.Workflows({ props: { project: "walks" } });
  await workflows.createBatch({ instances: [{ id: "1", params: {} }] });
  const run = await workflows.get("1");
  expect(await run.status()).toEqual({ status: expect.any(String) });
  // The rest of the 300 for this minute.
  await env.USAGE.getByName("walks").take("workflows", 299, { most: 300, seconds: 60 });
  expect(await run.restart({}).catch(String)).toContain("has started its 300 runs for this minute");
});

it("backs up a project's bookings through the edge Workflow", async () => {
  const walks = await openWalks();
  await walks.open(live, "/book", { method: "POST", body: new FormData() });
  await exports.Backups({ props: { project: "walks" } }).create();
  await vi.waitFor(
    async () => {
      const { objects } = await env.FILES.list({ prefix: nights, delimiter: "/" });
      expect(objects).toHaveLength(1);
    },
    { timeout: 15000 },
  );
  const { objects } = await env.FILES.list({ prefix: nights });
  const records = objects.find((file) => file.key.endsWith("/records/0"));
  expect(await (await env.FILES.get(records?.key ?? ""))?.text()).toContain("Asha");
});

it("runs a lesson step in its preview and stops on withdrawal before the reminder", async () => {
  const project = "p--0123456789abcdef0123456789abcdef";
  const id = "f".repeat(64);
  const instance = `${project}_${id}`;
  await env.BUILDS.put(previewExpiry(project), String(Date.now() + 60_000));
  const workflows = exports.Workflows({ props: { project, previewOf: "school" } });

  await workflows.createBatch({ instances: [{ id, params: {} }] });
  const run = await env.WORKFLOWS.get(instance);
  await vi.waitFor(
    async () => expect(await (await env.BUILDS.get(`try-${project}/booked`))?.text()).toBe(id),
    { timeout: 2000 },
  );
  await env.BUILDS.delete(previewExpiry(project));
  await run.sendEvent({ type: "class", payload: {} });
  await vi.waitFor(async () => expect(await run.status()).toMatchObject({ status: "complete" }), {
    timeout: 2000,
  });
  expect(await env.BUILDS.get(`try-${project}/reminder`)).toBeNull();
  expect(
    await workflows.createBatch({ instances: [{ id: "new", params: {} }] }).catch(String),
  ).toContain("ended");
});

it("shares the workflow allowance across a school's previews and keeps production independent", async () => {
  const project = "p--123456789abcdef0123456789abcdef0";
  const preview = exports.Workflows({ props: { project, previewOf: "school" } });
  await env.BUILDS.put(previewExpiry(project), String(Date.now() + 60_000));
  await env.USAGE.getByName("previews:school").take("workflows", 300, { most: 300, seconds: 60 });
  const instances = [{ id: "same", params: {} }];
  expect(await preview.createBatch({ instances }).catch(String)).toContain("300 runs");
  const live = exports.Workflows({ props: { project: "school" } });
  expect(await live.createBatch({ instances })).toEqual({ errors: [] });
});
