import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import type { SiteDefinition } from "@repo/definition";
import { afterAll, expect, it } from "vitest";

import { startLocalRuntime } from "../src/index.ts";

const worker = await readFile(fileURLToPath(import.meta.resolve("@repo/runtime-worker")), "utf8");
const ran: string[] = [];
const runtime = await startLocalRuntime({
  worker,
  address: "http://localhost:3000",
  site: async (request) => {
    ran.push(await request.text());
    return Response.json({ ok: null });
  },
});
afterAll(() => runtime.stop());

const definition: SiteDefinition = {
  name: "A site",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: {
    events: [],
    jobs: [{ name: "daily", cron: "0 9 * * *" }],
    actions: [],
    reports: [],
    workflows: [],
  },
};

it("lets a site in this process answer the Runtime, and ask it", async () => {
  await runtime.use(definition);
  await runtime.settle();
  await runtime.advanceTo(new Date(Date.now() + 26 * 3_600_000));
  expect(ran.join()).toContain("job:daily");
  const answer = await runtime.ask(
    new Request("https://runtime/call", {
      method: "POST",
      body: JSON.stringify({
        call: "nothing",
        input: {},
        visitor: null,
        extension: null,
        run: null,
      }),
    }),
  );
  expect(await answer.json()).toEqual({
    refused: { _tag: "Refusal", code: "invalid", message: 'There is no call "nothing".' },
  });
});
