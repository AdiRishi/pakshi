import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { promisify } from "node:util";

import { fromPakshi, workerCompatibility } from "@repo/definition/hosting";
import { Miniflare, Response as WorkerResponse } from "miniflare";
import { aroundAll, describe, expect, it, onTestFinished } from "vitest";

import { copySite, type OnCleanup, siteEnv } from "./dev-server";
import { openTidewater } from "./tidewater";

it("accepts signed deliveries and uses the repaired handler after a reload", async () => {
  const { app, address, see, read, send } = await openTidewater();
  const save = (path: string, code: string) => writeFile(join(app, path), code);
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
  expect((await send("Again")).ok).toBe(true);
  await expect
    .poll(async () => (await read("/")).match(/<li>[^<]+<\/li>/gu)?.sort())
    .toEqual(["<li>Changed</li>", "<li>From the pier</li>"]);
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

async function buildApp(onCleanup: OnCleanup) {
  const app = await copySite("tooling/e2e/app", "tooling/e2e", onCleanup);
  const vite = [join(app, "node_modules/vite/bin/vite.js"), "build"];
  // However somebody calls the place where it is built, it isn't their own computer.
  const env = { ...siteEnv, NODE_ENV: "staging" };
  await promisify(execFile)(process.execPath, vite, { cwd: app, env });
  return builtModules(join(app, ".cloudflare/output/v1/workers/default/bundle"));
}

/** The app as it is online, beside a Runtime that does what the test says. */
async function openBuiltApp(
  modules: Awaited<ReturnType<typeof buildApp>>,
  answer: (request: Request) => Promise<Response>,
) {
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
            modules,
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
    return {
      status,
      text: await answered.text(),
      headers: Object.fromEntries(answered.headers),
      location: answered.headers.get("Location"),
    };
  };
  const openAsRuntime = async (path: string) =>
    (await runtime.fetch(`https://tidewater.example${path}`)).json();
  return { open, openAsRuntime };
}

describe("the built app", () => {
  let modules: Awaited<ReturnType<typeof buildApp>>;
  aroundAll(async (run) => {
    await using cleanup = new AsyncDisposableStack();
    modules = await buildApp((dispose) => cleanup.defer(dispose));
    await run();
  }, 60_000);

  const offline = async () => {
    throw new Error("The Runtime is down");
  };
  const online = async ({ url, headers }: Request) => {
    const says = { "Pakshi-Local": headers.get("Pakshi-Local") === null ? "" : "true" };
    return Response.json({ ok: url.endsWith("/call") ? "/blog/tides" : null }, { headers: says });
  };

  it("prevents caching, indexing and leaking an order link", async () => {
    const { open } = await openBuiltApp(modules, offline);
    const order = await open("/order?order=nothing");
    expect(order.text).toBe("There is no such order");
    expect(order.headers).toMatchObject({
      "cache-control": "no-store",
      "referrer-policy": "same-origin",
      "x-robots-tag": "noindex",
    });
  });

  it("keeps the app online when the Runtime is down", async () => {
    const { open, openAsRuntime } = await openBuiltApp(modules, offline);
    expect(await openAsRuntime("/pakshi/definition")).toMatchObject({ name: "Tidewater Studio" });
    expect(await open("/visits")).toMatchObject({ status: 200, text: "1" });
    expect((await open("/about")).text).toContain("<h1>Our studio</h1>");
    expect((await open("/greeting")).text).toBe("The app's own greeting");
    expect((await open("/blog/old-tides")).status).toBe(404);
  });

  it("lets only the Runtime read the definition", async () => {
    const { open, openAsRuntime } = await openBuiltApp(modules, online);
    expect(await openAsRuntime("/pakshi/definition")).toMatchObject({ name: "Tidewater Studio" });
    expect((await open("/pakshi/definition", { headers: { "Pakshi-Local": "true" } })).status).toBe(
      404,
    );
  });

  it("ignores action paths outside the server functions", async () => {
    const { open } = await openBuiltApp(modules, offline);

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
  });

  it("returns a missing page when the redirect lookup hangs", async () => {
    const { open } = await openBuiltApp(modules, () => new Promise(() => {}));
    const began = performance.now();
    expect((await open("/blog/old-tides")).status).toBe(404);
    expect(performance.now() - began).toBeLessThan(5_000);
  });

  it("redirects only when the Runtime knows the old address", async () => {
    const { open } = await openBuiltApp(modules, online);
    expect(await open("/blog/old-tides")).toMatchObject({
      status: 301,
      location: "https://tidewater.example/blog/tides",
    });
    expect((await open("/nothing")).status).toBe(404);
  });
});
