import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import type { ProjectReleases } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      PROJECTS: DurableObjectNamespace<ProjectReleases>;
    }
  }
}

interface SimulatedState {
  running: boolean;
  deletion: "running" | "done" | null;
}

/** A project's container. It answers as the release service does, and loses the first deletion. */
function simulatedContainer() {
  const received: string[] = [];
  let lost = false;
  const state: SimulatedState = { running: false, deletion: null };
  const service = Object.assign(state, {
    received,
    images: { ReleaseService: "image" },
    start: () => void (state.running = true),
    destroy: async () => void (state.running = false),
    monitor: () => new Promise<void>(() => {}),
    setInactivityTimeout: async () => {},
    getTcpPort: () => ({
      async fetch(_url: string, init?: RequestInit) {
        if (init?.method !== "POST")
          return Response.json({ busy: false, deployment: null, deletion: state.deletion });
        if (!lost) {
          lost = true;
          throw new Error("Connection lost");
        }
        received.push(await new Response(init.body).text());
        state.deletion = "running";
        return new Response('{"progress":"Taking the site offline."}\n');
      },
    }),
  });
  return service;
}

it("sends a deletion again that never arrived, and forgets it once nothing is left", async () => {
  const project = env.PROJECTS.getByName("walks");
  const container = simulatedContainer();
  await runInDurableObject(project, async (instance, state) => {
    Object.defineProperty(state, "container", { value: container });
    const request = new Request("https://cloud.example/walks/deletion", {
      method: "POST",
      body: JSON.stringify({ by: "lee" }),
    });
    await expect(instance.fetch(request)).rejects.toThrow("Connection lost");
  });
  expect(await runDurableObjectAlarm(project)).toBe(true);
  expect(container.received).toEqual([expect.stringContaining('"by":"lee"')]);

  // While it runs, nobody sends it again.
  await runDurableObjectAlarm(project);
  expect(container.received.length).toBe(1);
  container.deletion = "done";
  await runDurableObjectAlarm(project);
  expect(container.running).toBe(false);
  await runInDurableObject(project, async (_instance, state) => {
    expect([...(await state.storage.list()).keys()]).toEqual([]);
  });
  expect(await runDurableObjectAlarm(project)).toBe(false);
});
