import { nights } from "@repo/definition/hosting";
import { introspectWorkflow, introspectWorkflowInstance } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { runForProject } from "../../src/workflows.ts";
import { fakeNamespace } from "../namespace.ts";
import { openWalks } from "../walks.ts";

const directory = env.DIRECTORY;

async function runReminder(sleep: () => Promise<void>, send: () => Promise<"offline" | void>) {
  const project = "walks";
  await runForProject(
    { ...env, SITES: fakeNamespace({}), PREVIEWS: fakeNamespace({}) },
    {
      payload: { project, id: "1", payload: {} },
      instanceId: "walks_1",
      workflowName: "workflows",
      timestamp: new Date(),
    },
    { sleep },
    send,
  );
}

it("holds a reminder while the site is offline and delivers it once when it returns", async () => {
  const reminders: string[] = [];
  let waits = 0;
  await runReminder(
    async () => {
      waits += 1;
      if (waits === 3) await directory.put("online:walks", "1");
    },
    async () => {
      expect(await directory.get("online:walks")).toBe("1");
      reminders.push("Asha");
    },
  );
  expect(reminders).toEqual(["Asha"]);
});

it("resumes a reminder when the site was already offline but the directory was stale", async () => {
  await directory.put("online:walks", "1");
  let offline = true;
  const reminders: string[] = [];
  await runReminder(
    async () => {
      offline = false;
    },
    async () => {
      if (offline) return "offline";
      reminders.push("Asha");
    },
  );
  expect(reminders).toEqual(["Asha"]);
});

it("ends a waiting reminder without delivering it when the project is deleted", async () => {
  await runReminder(
    async () => {
      expect(await directory.get("gone:walks")).toBeNull();
      await directory.put("gone:walks", "1");
    },
    async () => {
      throw new Error("Sent a reminder for a deleted project");
    },
  );
  expect(await directory.get("gone:walks")).toBe("1");
});

it("refuses a restart once the project has used its 300 starts this minute", async () => {
  const workflows = exports.Workflows({ props: { project: "walks" } });
  await workflows.createBatch({ instances: [{ id: "1", params: {} }] });
  const run = await workflows.get("1");
  const usage = env.USAGE.getByName("walks");
  expect(await usage.take("workflows", 299, { most: 300, seconds: 60 })).toBeNull();
  expect(await run.restart({}).catch(String)).toContain("300");
});

const review = "p--0123456789abcdef0123456789abcdef";
const expiry = (project: string) => `previews/${project}/until`;
const workflowsFor = (project: string) =>
  exports.Workflows({ props: { project, previewOf: "school" } });

const lessonId = "f".repeat(64);

async function finishLesson(reviewState: "open" | "withdrawn") {
  const instance = `${review}_${lessonId}`;
  await env.BUILDS.put(expiry(review), String(Date.now() + 60_000));
  const workflows = workflowsFor(review);
  await using lesson = await introspectWorkflowInstance(env.WORKFLOWS, instance);
  await workflows.createBatch({ instances: [{ id: lessonId, params: {} }] });
  await lesson.waitForStepResult({ name: "Reserve the lesson" });
  expect(await (await env.BUILDS.get(`try-${review}/booked`))?.text()).toBe(lessonId);

  if (reviewState === "withdrawn") await env.BUILDS.delete(expiry(review));
  const run = await env.WORKFLOWS.get(instance);
  await run.sendEvent({ type: "class", payload: {} });
  await lesson.waitForStatus("complete");
  return env.BUILDS.get(`try-${review}/reminder`);
}

it("sends the lesson reminder when the review is still open", async () => {
  const reminder = await finishLesson("open");
  expect(await reminder?.text()).toBe(lessonId);
});

it("cancels the pending reminder and refuses new lessons after withdrawal", async () => {
  expect(await finishLesson("withdrawn")).toBeNull();
  const workflows = workflowsFor(review);
  expect(
    await workflows.createBatch({ instances: [{ id: "new", params: {} }] }).catch(String),
  ).toContain("ended");
});

it("shares the workflow allowance across a school's previews and keeps production independent", async () => {
  const other = "p--123456789abcdef0123456789abcdef0";
  for (const project of [review, other])
    await env.BUILDS.put(expiry(project), String(Date.now() + 60_000));
  await env.USAGE.getByName("previews:school").take("workflows", 299, { most: 300, seconds: 60 });
  const instances = [{ id: "same", params: {} }];
  expect(await workflowsFor(review).createBatch({ instances })).toEqual({ errors: [] });
  expect(await workflowsFor(other).createBatch({ instances }).catch(String)).toContain("300");
  const live = exports.Workflows({ props: { project: "school" } });
  expect(await live.createBatch({ instances })).toEqual({ errors: [] });
});

it("includes a visitor's booking in the nightly backup even after a burst", async () => {
  let full = false;
  const walks = await openWalks({ limit: async () => ({ success: !full }) });
  const booking = await walks.book(new FormData());
  full = true;
  expect((await walks.ask("/me")).status).toBe(429);
  await using backups = await introspectWorkflow(env.BACKUPS);
  await exports.Backups({ props: { project: "walks" } }).create();
  const [backup] = await backups.get();
  if (!backup) throw new Error("No nightly backup started");
  await backup.waitForStatus("complete");
  const { objects } = await env.FILES.list({ prefix: nights });
  const records = objects.find((file) => file.key.endsWith("/records/0"));
  if (!records) throw new Error("No records in nightly backup");
  const text = await (await env.FILES.get(records.key))?.text();
  expect(text).toContain("Asha");
  expect(text).toContain(booking);
});
