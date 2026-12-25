import { createExecutionContext, createMessageBatch, getQueueResult } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { deliverAll, type ProjectMessage } from "../../src/jobs.ts";
import { fakeNamespace } from "../namespace.ts";

const RUNTIMES = fakeNamespace({
  quiet: () => Response.json({ again: null }),
  busy: () => Response.json({ again: 40 }),
  broken: () => {
    throw new Error("The Runtime stopped.");
  },
});

/** Remembers what is sent again. */
function fakeQueue() {
  const sent: ProjectMessage[] = [];
  const send = async (body: ProjectMessage) => {
    sent.push(body);
    return { metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } };
  };
  return { sent, send };
}

it("lets each message of the shared queue succeed or fail alone", async () => {
  const job = { id: "1", name: "email.send", payload: {} };
  const messages = [
    { project: "broken", job },
    { project: "quiet", job },
    { project: "busy", job },
    { project: "deleted", job },
    { project: "not everywhere yet", job },
    { project: "broken", job: null },
    { project: "quiet", job: null },
  ].map((body, index) => ({ id: String(index), timestamp: new Date(), attempts: 2, body }));
  const batch = createMessageBatch<ProjectMessage>("jobs", messages);
  await env.DIRECTORY.put("gone:deleted", "1");
  await deliverAll(batch, { ...env, RUNTIMES, JOBS: fakeQueue() });

  const { explicitAcks, retryMessages } = await getQueueResult(batch, createExecutionContext());
  expect(explicitAcks.toSorted()).toEqual(["1", "3", "5", "6"]);
  expect(retryMessages).toEqual([{ msgId: "0" }, { msgId: "2" }, { msgId: "4" }]);
  expect(RUNTIMES.asked).toContainEqual({ project: "quiet", door: "platform", path: "/clock" });
});

it("never lets the slow jobs of one project hold all consumers, and loses none", async () => {
  const { promise: finished, resolve: finish } = Promise.withResolvers<void>();
  const slowly = fakeNamespace({
    slow: async () => {
      await finished;
      return Response.json({ again: null });
    },
    quiet: () => Response.json({ again: null }),
  });
  const batchOf = (project: string, count: number) =>
    createMessageBatch<ProjectMessage>(
      "jobs",
      Array.from({ length: count }, (_, id) => ({
        id: `${project} ${id}`,
        timestamp: new Date(),
        attempts: 1,
        body: { project, job: { id: String(id), name: "wait", payload: {} } },
      })),
    );
  const [slow, quiet] = [batchOf("slow", 60), batchOf("quiet", 1)];
  const JOBS = fakeQueue();
  const bindings = { ...env, RUNTIMES: slowly, JOBS };
  const delivered = deliverAll(slow, bindings);
  await deliverAll(quiet, bindings);
  await expect.poll(() => slowly.asked.length).toBe(51);
  finish();
  await delivered;
  const { explicitAcks, retryMessages } = await getQueueResult(slow, createExecutionContext());
  // Those that had no place come again as new ones, so waiting never uses up their attempts.
  expect([explicitAcks.length, retryMessages.length, JOBS.sent.length]).toEqual([60, 0, 10]);
  expect(JOBS.sent[0]).toMatchObject({ project: "slow", job: { name: "wait" } });
});

it("doesn't repeat the other messages if the count of one project fails", async () => {
  const failing = {
    getByName: (project: string) => {
      const usage = env.USAGE.getByName(project);
      const fails = async () => {
        throw new Error("The object is overloaded.");
      };
      return project === "slow" ? Object.assign(usage, { startJob: fails, endJob: fails }) : usage;
    },
  };
  const batch = createMessageBatch<ProjectMessage>(
    "jobs",
    ["slow", "quiet"].map((project) => ({
      id: project,
      timestamp: new Date(),
      attempts: 1,
      body: { project, job: { id: "1", name: "wait", payload: {} } },
    })),
  );
  await deliverAll(batch, { ...env, RUNTIMES, JOBS: fakeQueue(), USAGE: failing });
  const { explicitAcks, retryMessages } = await getQueueResult(batch, createExecutionContext());
  expect([explicitAcks, retryMessages]).toEqual([["quiet"], [{ msgId: "slow" }]]);
});
