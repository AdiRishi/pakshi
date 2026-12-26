import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { fromPakshi, workerCompatibility } from "@repo/definition/hosting";
import type { HandleMessage } from "@repo/definition/wire";
import { builtWorker } from "@repo/local";
import { Miniflare, Response as WorkerResponse } from "miniflare";
import { expect, it, onTestFinished } from "vitest";

import { copySite, siteEnv } from "./dev-server";

const route = (path: string, options: string, more = "") => `
import { createFileRoute } from "@tanstack/react-router";
${more}
export const Route = createFileRoute("${path}")({ ${options} });
`;
/** What breaks, in each place where the code of a site can stand. */
const files = {
  "src/actions.ts": `
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { site } from "./site";

export const findSeats = createServerFn().handler((): string => {
  throw new Error("The list of seats is empty.");
});
export const findMine = createServerFn().handler(async () => {
  const [one, other] = [site.data.home.get(), site.data.home.get()];
  // Both have their answer by now, and the function goes on with the first.
  await new Promise((done) => setTimeout(done, 50));
  return [await one, await other].length;
});
export const book = createServerFn({ method: "POST" })
  .validator((form: FormData) => z.object({ day: z.enum(["sat", "sun"]) }).parse(Object.fromEntries(form)))
  .handler(() => {
    throw new TypeError("No day has this name.");
  });
`,
  "src/routes/function.tsx": route(
    "/function",
    "loader: () => findSeats(), component: () => null",
    `import { findSeats } from "../actions";`,
  ),
  "src/routes/course.tsx": route(
    "/course",
    `loader: (): string => { throw new Error("The loader has no course."); }, component: () => null`,
  ),
  "src/routes/mine.tsx": route(
    "/mine",
    "loader: () => findMine(), component: () => null",
    `import { findMine } from "../actions";`,
  ),
  "src/routes/render.tsx": route(
    "/render",
    `validateSearch: (search) => ({ q: String(search.q) }), component: Page`,
    `function Page() { return JSON.parse(Route.useSearch().q).name; }`,
  ),
  "src/routes/api.tsx": route(
    "/api",
    `server: { handlers: { GET: () => { throw new Error("The route is broken."); }, PUT: async ({ request }) => { throw await request.text(); } } }`,
  ),
  "src/routes/forgotten.tsx": route(
    "/forgotten",
    `loader: () => { void Promise.reject(new Error("Nobody waits for this.")); return 1; }, component: () => null`,
  ),
  "src/routes/book.tsx": route(
    "/book",
    "component: () => book.url",
    `import { book } from "../actions";`,
  ),
  "src/handlers/work.ts": `
import { site } from "../site";

site.job("tidy", { cron: "0 9 * * *", run: () => { throw new Error("The room is locked."); } });
`,
};

const signedOut = { _tag: "Refusal", code: "signed_out", message: "Nobody is signed in." };

interface Told {
  readonly logs: readonly { readonly level: string; readonly message: readonly object[] }[];
  readonly exceptions: readonly object[];
}

/** The starter with these files, built as for a deployment, and all that Cloudflare gets to log. */
async function openBuiltSite() {
  const site = await copySite("examples/starter", "examples/starter");
  await mkdir(join(site, "src/handlers"));
  for (const [path, code] of Object.entries(files)) await writeFile(join(site, path), code);
  await promisify(execFile)(process.execPath, ["node_modules/vite/bin/vite.js", "build"], {
    cwd: site,
    env: siteEnv,
  });
  const told: Told[] = [];
  const tail = `export default {
    fetch: () => new Response(),
    tail: (events, env) => env.TEST.fetch("http://test", { method: "POST", body: JSON.stringify(events) }),
  };`;
  const miniflare = new Miniflare({
    cf: false,
    handleStructuredLogs: () => undefined,
    workers: [
      {
        config: {
          name: "site",
          ...workerCompatibility,
          manifest: await builtWorker(join(site, ".cloudflare/output/v1")),
          tailConsumers: [{ worker: "tail" }],
          env: {
            // Only a deployed Worker has one.
            VERSION: { type: "json", value: { id: "v1" } },
            PAKSHI: {
              type: "fetcher",
              handler: async (request) =>
                (await request.text()).includes("data.get")
                  ? WorkerResponse.json({ refused: signedOut })
                  : WorkerResponse.json({ ok: null }),
            },
          },
        },
      },
      {
        config: {
          name: "runtime",
          ...workerCompatibility,
          manifest: {
            mainModule: "index.js",
            modules: {
              "index.js": {
                type: "esm",
                contents: "export default { fetch: (request, env) => env.SITE.fetch(request) }",
              },
            },
          },
          env: { SITE: { type: "worker", worker: "site", props: fromPakshi } },
        },
      },
      {
        config: {
          name: "tail",
          ...workerCompatibility,
          manifest: {
            mainModule: "tail.js",
            modules: { "tail.js": { type: "esm", contents: tail } },
          },
          env: {
            TEST: {
              type: "fetcher",
              handler: async (request) => {
                // SAFETY: Cloudflare's own runtime wrote it.
                told.push(...((await request.json()) as Told[]));
                return new WorkerResponse();
              },
            },
          },
        },
      },
    ],
  });
  onTestFinished(() => miniflare.dispose());
  /** What the site wrote while it answered somebody, and the text of the answer. */
  return async (
    path: string,
    init: { method?: string; body?: string; headers?: object } = {},
    from: "site" | "runtime" = "site",
  ) => {
    const worker = await miniflare.getWorker(from);
    told.length = 0;
    const response = await worker.fetch(`https://site.example${path}`, {
      redirect: "manual",
      ...init,
      headers: { "Cf-Ray": "8f2c41-LHR", ...init.headers },
    });
    const text = await response.text();
    await expect.poll(() => told.length).toBe(1);
    const lines = told.flatMap(({ logs, exceptions }) => [
      ...logs.flatMap(({ message }) => message),
      ...exceptions,
    ]);
    return { text, lines, status: response.status };
  };
}

const request = "8f2c41";
const level = "error";

it("writes one line for each error of a site's own code, and nothing that a visitor wrote", async () => {
  const open = await openBuiltSite();
  const done = { what: "Request", request };
  const failuresOf = async (...asked: Parameters<typeof open>) => (await open(...asked)).lines;

  expect(await failuresOf("/function")).toMatchObject([
    { level, request, handler: "function:findSeats", message: "The list of seats is empty." },
    { ...done, status: 500 },
  ]);
  expect(await failuresOf("/course")).toMatchObject([
    { level, request, route: "/course", message: "The loader has no course." },
    { ...done, status: 500 },
  ]);
  expect(await failuresOf("/api")).toMatchObject([
    { level, request, error: "Error", message: "The route is broken." },
    { ...done, status: 500 },
  ]);

  // The same function fails again for the next visitor, and a promise without `await` counts too.
  expect(await failuresOf("/function")).toMatchObject([
    { level, handler: "function:findSeats" },
    done,
  ]);
  const forgotten = await failuresOf("/forgotten");
  expect(forgotten.find((line) => "error" in line)).toMatchObject({
    level,
    request,
    message: "Nobody waits for this.",
  });

  // Both calls lead to the sign-in, and nobody waits for the second one.
  const mine = await open("/mine");
  expect(mine.status).toBe(303);
  for (const line of mine.lines)
    expect(line).toMatchObject({ ...done, level: "info", status: 303 });

  // What sees something that a visitor wrote has no message.
  const asha = "asha@home.example";
  const text = await failuresOf("/api", { method: "PUT", body: asha });
  expect(text).toMatchObject([{ level, request, error: "A text was thrown" }, done]);
  const unknown = await failuresOf(`/_serverFn/${asha}`, {
    method: "POST",
    body: "{}",
    headers: { "Sec-Fetch-Site": "same-origin" },
  });
  expect(unknown).toEqual([expect.objectContaining({ ...done, level: "info", status: 404 })]);
  const render = await failuresOf(`/render?q=${asha}`);
  expect(render).toMatchObject([{ level, request, error: "SyntaxError" }, done]);
  const page = await open("/book");
  const book = /\/_serverFn\/\w+/u.exec(page.text)?.[0] ?? "";
  const send = (day: string) =>
    failuresOf(book, {
      method: "POST",
      body: new URLSearchParams({ day }).toString(),
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Sec-Fetch-Site": "same-origin",
      },
    });
  const wrong = await send(asha);
  expect(wrong).toMatchObject([{ level, handler: "function:book", error: "ZodError" }, done]);
  expect(JSON.stringify([text, unknown, render, wrong])).not.toContain("asha");
  expect(await send("sat")).toMatchObject([
    { level, handler: "function:book", message: "No day has this name." },
    done,
  ]);

  const job: HandleMessage = { handler: "job:tidy", input: {}, run: "1", pressedBy: null };
  const handled = await failuresOf(
    "/pakshi/handle",
    { method: "POST", body: JSON.stringify(job) },
    "runtime",
  );
  expect(handled).toMatchObject([
    { level, request, handler: "job:tidy", message: "The room is locked." },
    done,
  ]);
}, 90_000);
