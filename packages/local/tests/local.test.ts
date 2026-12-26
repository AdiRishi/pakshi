import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { type SiteDefinition, siteFormat } from "@repo/definition";
import { afterAll, expect, it } from "vitest";

import { startLocalRuntime } from "../src/index.ts";

const worker = await readFile(
  fileURLToPath(import.meta.resolve("@repo/runtime-bundle/local-worker.js")),
  "utf8",
);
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
  format: siteFormat,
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

it("says that the site comes in a moment, before it has one", async () => {
  const page = await runtime.ask(new Request("http://localhost:3000/pakshi/sign-in"));
  expect(page.status).toBe(503);
  expect(await page.text()).toContain("in a moment");
});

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
        pressedBy: null,
        actor: "business",
      }),
    }),
  );
  expect(await answer.json()).toEqual({
    refused: { _tag: "Refusal", code: "invalid", message: 'There is no call "nothing".' },
  });
});

it("answers a search without Cloudflare", async () => {
  await runtime.use({
    ...definition,
    collections: { articles: { made: "content", fields: { title: { kind: "text" } } } },
    search: { articles: ["title"] },
  });
  const answer = await runtime.ask(
    new Request("https://runtime/call", {
      method: "POST",
      body: JSON.stringify({
        call: "search.find",
        input: { words: "a garden", in: null, limit: 10, languages: null },
        visitor: null,
        extension: null,
        run: null,
        pressedBy: null,
        actor: "business",
      }),
    }),
  );
  expect(await answer.json()).toEqual({ ok: [] });
});

it("opens Studio without a password, and only for a browser that asked for it", async () => {
  await runtime.use(definition);
  const ask = async (cookie: string) => {
    const answer = await fetch(new URL("/staff/call", runtime.url), {
      method: "POST",
      headers: { Origin: new URL(runtime.url).origin, Cookie: cookie },
      body: JSON.stringify({ call: "staff.me", input: {} }),
    });
    return answer.json();
  };
  expect(await ask("")).toMatchObject({ refused: { code: "signed_out" } });
  const opened = await fetch(runtime.studio, { redirect: "manual" });
  const cookies = opened.headers.getSetCookie().map((cookie) => cookie.split(";")[0]);
  expect(await ask(cookies.join("; "))).toMatchObject({
    ok: { role: { id: "owner" } },
  });
});
