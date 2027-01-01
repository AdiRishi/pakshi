import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

import { fromPakshi, workerCompatibility, workflowClass } from "@repo/definition/hosting";
import { builtWorker, runtimeWorker, startLocalRuntime } from "@repo/local";
import { Miniflare, Response as WorkerResponse } from "miniflare";
import { onTestFinished } from "vitest";

import { copySite, type OnCleanup, siteEnv } from "./dev-server";

const passOn = {
  mainModule: "index.js",
  modules: {
    "index.js": {
      type: "esm" as const,
      contents: "export default { fetch: (request, env) => env.NEXT.fetch(request) }",
    },
  },
};

/** An example with these files, built as for a deployment. */
export async function buildSite(
  files: Readonly<Record<string, string>>,
  example = "starter",
  onCleanup?: OnCleanup,
) {
  const site = await copySite(`examples/${example}`, `examples/${example}`, onCleanup);
  for (const [path, code] of Object.entries(files)) {
    await mkdir(dirname(join(site, path)), { recursive: true });
    await writeFile(join(site, path), code);
  }
  return buildFolder(site);
}

export async function buildFolder(site: string) {
  await promisify(execFile)(process.execPath, ["node_modules/vite/bin/vite.js", "build"], {
    cwd: site,
    env: siteEnv,
  });
  const output = join(site, ".cloudflare/output/v1");
  return { output, assets: join(output, "workers/default/assets") };
}

/** Runs a built site with its files and a Runtime until the test ends, as Cloudflare does. */
export async function openBuiltSite(
  {
    output,
    assets,
    now,
    secrets = {},
    worker,
    onCleanup = onTestFinished,
  }: Awaited<ReturnType<typeof buildSite>> & {
    readonly now?: Date;
    readonly secrets?: Readonly<Record<string, string>>;
    readonly worker?: string;
    readonly onCleanup?: OnCleanup;
  },
  /** Each question of the site's code to the Runtime waits for this. */
  letThrough?: (body: ArrayBuffer) => Promise<void>,
) {
  const next = (worker: string, props = {}) => ({
    env: { NEXT: { type: "worker" as const, worker, props } },
  });
  const miniflare = new Miniflare({
    cf: false,
    handleStructuredLogs: () => undefined,
    workers: [
      {
        config: {
          name: "front",
          ...workerCompatibility,
          manifest: passOn,
          assets: { directory: assets, hasUserWorker: true },
          ...next("site"),
        },
      },
      // Miniflare drops the props of a binding to a Worker that has files.
      {
        config: {
          name: "door",
          ...workerCompatibility,
          manifest: passOn,
          ...next("site", fromPakshi),
        },
      },
      {
        config: {
          name: "site",
          ...workerCompatibility,
          manifest: await builtWorker(output),
          env: {
            ...Object.fromEntries(
              Object.entries(secrets).map(([name, value]) => [
                name,
                { type: "text" as const, value },
              ]),
            ),
            // Only a deployed Worker has one, and it hides what broke.
            VERSION: { type: "json", value: { id: "v1" } },
            WORKFLOWS: {
              type: "workflow",
              name: "workflows",
              worker: "site",
              exportName: workflowClass,
            },
            PAKSHI: {
              type: "fetcher",
              handler: async (request) => {
                const { method, url, headers } = request;
                const body = await request.arrayBuffer();
                if (new URL(url).pathname === "/call") await letThrough?.(body);
                const answer = await runtime.ask(
                  new Request(url, {
                    method,
                    headers: [...headers],
                    ...(body.byteLength > 0 && { body }),
                  }),
                );
                return new WorkerResponse(answer.body && (await answer.arrayBuffer()), {
                  status: answer.status,
                  headers: [...answer.headers],
                });
              },
            },
          },
        },
      },
    ],
  });
  onCleanup(() => miniflare.dispose());
  const { origin: address } = await miniflare.ready;
  const door = await miniflare.getWorker("door");
  const askSite = async (path: string, init: { method?: string; body?: string } = {}) => {
    const answer = await door.fetch(new URL(path, address).href, init);
    return new Response(await answer.arrayBuffer(), { status: answer.status });
  };
  const runtime = await startLocalRuntime({
    worker: worker ?? (await runtimeWorker()),
    address,
    site: async (request) =>
      askSite(new URL(request.url).pathname, { method: "POST", body: await request.text() }),
  });
  onCleanup(() => runtime.stop());
  const definition = await (await askSite("/pakshi/definition")).json();
  await runtime.use(definition, { now });
  return { address, runtime, definition };
}
