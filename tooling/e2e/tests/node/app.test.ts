import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { promisify } from "node:util";

import { fromPakshi, workerCompatibility } from "@repo/definition/hosting";
import { Miniflare, Response as WorkerResponse } from "miniflare";
import { expect, it, onTestFinished } from "vitest";

import { copySite, siteEnv, startDev, workerName } from "./dev-server";

it("adds Pakshi to an app that has a counter, a queue and a nightly job of its own", async () => {
  const app = await copySite("tooling/e2e/app", "tooling/e2e");
  const name = workerName(app, "tidewater");
  for (const file of ["pakshi.json", "wrangler.jsonc"]) {
    const path = join(app, file);
    const config = await readFile(path, "utf8");
    await writeFile(path, config.replaceAll('"tidewater', `"${name}`));
  }
  const { address, see } = await startDev(app);
  const read = async (path: string) => (await fetch(address + path)).text();
  const save = (path: string, code: string) => writeFile(join(app, path), code);
  const send = (text: string) =>
    fetch(`${address}/pakshi/forms/enquiries`, {
      method: "POST",
      headers: { Accept: "application/json" },
      // Pakshi takes a form that is sent at once for a program.
      body: new URLSearchParams({ text, "pakshi.waited": "9000" }),
    });

  expect(await read("/visits")).toBe("1");
  expect(await read("/robots.txt")).toBe("User-agent: *");
  expect(await read("/about")).toContain("<h1>Our studio</h1>");
  await fetch(`${address}/letters`, { method: "POST", body: "Dear studio" });
  await expect.poll(() => read("/")).toContain("<li>Dear studio</li>");
  await read("/cdn-cgi/handler/scheduled");
  expect(await read("/last-night")).toBe("1 letters");
  expect((await fetch(`${address}/pakshi/definition`)).status).toBe(404);

  // The Runtime asks for the handler, and has to get through the server for development.
  await send("From the form");
  await expect.poll(() => read("/")).toContain("<li>From the form</li>");

  const text = JSON.stringify({ text: "From the pier" });
  const signed = createHmac("sha256", "a secret of the test").update(text).digest("hex");
  const deliver = async (signature: string) => {
    const headers = { "X-GitHub-Delivery": "1", "X-Hub-Signature-256": `sha256=${signature}` };
    const init = { method: "POST", headers, body: text };
    return (await fetch(`${address}/pakshi/hooks/pier`, init)).status;
  };
  expect(await deliver("0".repeat(64))).toBe(400);
  expect(await deliver(signed)).toBe(204);
  await expect.poll(() => read("/")).toContain("<li>From the pier</li>");

  // The address of an order opens it, so nobody else may get to know it.
  const order = await fetch(`${address}/order?link=nothing`);
  expect(await order.text()).toBe("There is no such order");
  expect(Object.fromEntries(order.headers)).toMatchObject({
    "cache-control": "no-store",
    "referrer-policy": "same-origin",
    "x-robots-tag": "noindex",
  });

  // The file runs again as a whole, so its handler isn't there twice.
  const handlers = await readFile(join(app, "src/handlers/letters.ts"), "utf8");
  await save("src/handlers/letters.ts", handlers.replace("site.on(", "site.off("));
  await see("site.off is not a function");
  await save("src/handlers/letters.ts", handlers.replace("record.text", '"Changed"'));
  await expect.poll(async () => (await fetch(`${address}/about`)).status).toBe(200);
  await save("src/handlers/more.ts", 'import { site } from "../site";\n\nvoid site;\n');
  await expect
    .poll(() => readFile(join(app, "src/pakshi.gen.ts"), "utf8"))
    .toContain('import "./handlers/more";');
  await send("Again");
  await expect.poll(() => read("/")).toContain("<li>Changed</li>");
}, 120_000);

/** The modules that Cloudflare's plugin has built for the Worker of the app. */
async function builtModules(folder: string) {
  const files = await readdir(folder, { recursive: true, withFileTypes: true });
  const modules = files
    .filter((file) => file.isFile() && file.name.endsWith(".js"))
    .map(async ({ parentPath, name }) => {
      const path = join(parentPath, name);
      const contents = await readFile(path, "utf8");
      return [relative(folder, path), { type: "esm" as const, contents }] as const;
    });
  return Object.fromEntries(await Promise.all(modules));
}

/** The app as it is online, beside a Runtime that does what the test says. */
async function openBuiltApp(answer: (request: Request) => Promise<Response>) {
  const app = await copySite("tooling/e2e/app", "tooling/e2e");
  const vite = [join(app, "node_modules/vite/bin/vite.js"), "build"];
  // However somebody calls the place where it is built, it isn't their own computer.
  const env = { ...siteEnv, NODE_ENV: "staging" };
  await promisify(execFile)(process.execPath, vite, { cwd: app, env });
  const miniflare = new Miniflare({
    cf: false,
    handleStructuredLogs: () => undefined,
    workers: [
      {
        config: {
          name: "app",
          ...workerCompatibility,
          manifest: {
            mainModule: "index.js",
            modules: await builtModules(join(app, "dist/server")),
          },
          exports: { Counter: { type: "durable-object", storage: "sqlite" } },
          env: {
            COUNTER: { type: "durable-object", worker: "app", exportName: "Counter" },
            PAKSHI: {
              type: "fetcher",
              async handler({ url, headers }) {
                const answered = await answer(new Request(url, { headers: [...headers] }));
                return new WorkerResponse(await answered.text(), {
                  status: answered.status,
                  headers: [...answered.headers],
                });
              },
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
          env: { SITE: { type: "worker", worker: "app", props: fromPakshi } },
        },
      },
    ],
  });
  onTestFinished(() => miniflare.dispose());
  await miniflare.ready;
  const runtime = await miniflare.getWorker("runtime");
  const open = async (path: string, { method = "GET", headers = {} } = {}) => {
    const answered = await miniflare.dispatchFetch(`https://tidewater.example${path}`, {
      method,
      headers,
      redirect: "manual",
    });
    const { status } = answered;
    return { status, text: await answered.text(), location: answered.headers.get("Location") };
  };
  const openAsRuntime = async (path: string) =>
    (await runtime.fetch(`https://tidewater.example${path}`)).json();
  return { open, openAsRuntime };
}

it("leaves an app online as it is while Pakshi is down, and lets only the Runtime in", async () => {
  let runtime: "is down" | "hangs" | "works" = "is down";
  const { open, openAsRuntime } = await openBuiltApp(async ({ url, headers }) => {
    if (runtime === "is down") throw new Error("The Runtime is down");
    if (runtime === "hangs") await new Promise(() => {});
    // One that says yes to everything, which the Runtime online doesn't.
    const says = { "Pakshi-Local": headers.get("Pakshi-Local") === null ? "" : "true" };
    return Response.json({ ok: url.endsWith("/call") ? "/blog/tides" : null }, { headers: says });
  });

  expect(await open("/visits")).toMatchObject({ status: 200, text: "1" });
  expect((await open("/about")).text).toContain("<h1>Our studio</h1>");
  expect((await open("/greeting")).text).toBe("The app's own greeting");
  expect((await open("/blog/old-tides")).status).toBe(404);
  expect(await openAsRuntime("/pakshi/definition")).toMatchObject({ name: "Tidewater Studio" });

  // Whatever stands before the Worker, such as Cloudflare Access, sees the path of the address.
  for (const other of [
    "/visits",
    "/_serverFn/../visits",
    "/_serverFn/%2e%2e/visits",
    "//evil.example/_serverFn/",
  ]) {
    const path = `/greeting?pakshi-action=${encodeURIComponent(other)}`;
    expect((await open(path, { method: "POST" })).text).toBe("The app's own greeting");
  }

  runtime = "hangs";
  const began = Date.now();
  expect((await open("/blog/old-tides")).status).toBe(404);
  expect(Date.now() - began).toBeLessThan(5_000);

  runtime = "works";
  expect(await open("/blog/old-tides")).toMatchObject({
    status: 301,
    location: "https://tidewater.example/blog/tides",
  });
  expect((await open("/nothing")).status).toBe(404);
  expect((await open("/pakshi/definition", { headers: { "Pakshi-Local": "true" } })).status).toBe(
    404,
  );
}, 60_000);
