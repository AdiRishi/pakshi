import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { runForProject } from "../../src/workflows.ts";
import { fakeNamespace } from "../namespace.ts";

const DIRECTORY = env.DIRECTORY;

/** Runs a workflow of a project, and does something at each sleep. */
async function run(project: string, whileAsleep: (sleeps: number) => Promise<void>) {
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
  await runForProject({ ...env, SITES: fakeNamespace({}) }, event, step, async () => {
    ran += 1;
  });
  return { ran, sleeps };
}

it("waits while a site is offline, and goes on when it comes back", async () => {
  const comesBack = async (sleeps: number) => {
    if (sleeps === 3) await DIRECTORY.put("project:walks", "1");
  };
  expect(await run("walks", comesBack)).toEqual({ ran: 1, sleeps: 3 });
});

it("ends without running anything once the project is deleted", async () => {
  const isDeleted = () => DIRECTORY.put("gone:songs", "1");
  expect(await run("songs", isDeleted)).toEqual({ ran: 0, sleeps: 1 });
});
