import { createExecutionContext, createMessageBatch, getQueueResult } from "cloudflare:test";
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

it("lets each message of the shared queue succeed or fail alone", async () => {
  const job = { id: "1", name: "email.send", payload: {} };
  const messages = [
    { project: "broken", job },
    { project: "quiet", job },
    { project: "busy", job },
    { project: "deleted", job },
    { project: "broken", job: null },
    { project: "quiet", job: null },
  ].map((body, index) => ({ id: String(index), timestamp: new Date(), attempts: 2, body }));
  const batch = createMessageBatch<ProjectMessage>("jobs", messages);
  await deliverAll(batch, { RUNTIMES });

  const { explicitAcks, retryMessages } = await getQueueResult(batch, createExecutionContext());
  expect(explicitAcks.toSorted()).toEqual(["1", "3", "4", "5"]);
  expect(retryMessages).toEqual([{ msgId: "0" }, { msgId: "2" }]);
  expect(RUNTIMES.asked).toContainEqual({ project: "quiet", door: "platform", path: "/clock" });
});
